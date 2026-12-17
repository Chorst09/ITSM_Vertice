import type { Ticket } from '../types/itsm';

export type DashboardPeriod = 'today' | '7d' | '30d' | '90d';

export interface TrendPoint {
  label: string;
  /** Chamados abertos no intervalo. */
  opened: number;
  /** Chamados resolvidos no intervalo. */
  resolved: number;
  /** Chamados resolvidos no intervalo dentro do prazo de SLA de resolução. */
  slaTarget: number;
}

export interface HeatmapCell {
  day: string;
  hour: string;
  count: number;
}

interface Bucket {
  label: string;
  start: number;
  end: number;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function buildBuckets(period: DashboardPeriod, nowMs: number): Bucket[] {
  const today = startOfDay(nowMs);

  if (period === 'today') {
    // Faixas de 2 horas, das 08h às 20h, mais a madrugada agregada.
    const slots: Bucket[] = [{ label: '00-08h', start: today, end: today + 8 * HOUR_MS }];
    for (let h = 8; h < 20; h += 2) {
      slots.push({
        label: `${String(h).padStart(2, '0')}h`,
        start: today + h * HOUR_MS,
        end: today + (h + 2) * HOUR_MS,
      });
    }
    slots.push({ label: '20h+', start: today + 20 * HOUR_MS, end: today + DAY_MS });
    return slots;
  }

  if (period === '7d') {
    return Array.from({ length: 7 }, (_, i) => {
      const start = today - (6 - i) * DAY_MS;
      return {
        label: i === 6 ? 'Hoje' : WEEKDAY_SHORT[new Date(start).getDay()],
        start,
        end: start + DAY_MS,
      };
    });
  }

  if (period === '30d') {
    // 4 semanas fechadas + semana corrente (até agora), cobrindo 30 dias.
    const currentStart = today - 1 * DAY_MS;
    const buckets: Bucket[] = [];
    for (let w = 4; w >= 1; w--) {
      const end = currentStart - (w - 1) * 7 * DAY_MS;
      buckets.push({ label: `Sem ${5 - w}`, start: end - 7 * DAY_MS, end });
    }
    buckets.push({ label: 'Atual', start: currentStart, end: today + DAY_MS });
    return buckets;
  }

  // 90d: três meses de calendário (o atual inclusive).
  const now = new Date(nowMs);
  return [2, 1, 0].map((back) => {
    const startDate = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const endDate = new Date(now.getFullYear(), now.getMonth() - back + 1, 1);
    return {
      label: MONTH_SHORT[startDate.getMonth()],
      start: startDate.getTime(),
      end: endDate.getTime(),
    };
  });
}

function parseMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Série real de abertura/resolução de chamados por período, calculada a
 * partir dos próprios chamados (substitui os números fixos de demonstração).
 */
export function buildTicketTrend(
  tickets: Ticket[],
  period: DashboardPeriod,
  nowMs: number = Date.now()
): TrendPoint[] {
  const buckets = buildBuckets(period, nowMs);
  const points: TrendPoint[] = buckets.map((b) => ({
    label: b.label,
    opened: 0,
    resolved: 0,
    slaTarget: 0,
  }));

  const indexFor = (ms: number) => buckets.findIndex((b) => ms >= b.start && ms < b.end);

  for (const t of tickets) {
    if (t.mergedIntoTicketId) continue;
    const created = parseMs(t.createdAt);
    if (created !== null) {
      const idx = indexFor(created);
      if (idx >= 0) points[idx].opened += 1;
    }
    const resolved = parseMs(t.resolvedAt);
    if (resolved !== null) {
      const idx = indexFor(resolved);
      if (idx >= 0) {
        points[idx].resolved += 1;
        const due = parseMs(t.slaResolutionDueAt);
        if (due === null || resolved <= due) points[idx].slaTarget += 1;
      }
    }
  }

  return points;
}

const HEATMAP_DAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex'];
const HEATMAP_HOURS = ['08h', '10h', '12h', '14h', '16h', '18h'];

/**
 * Mapa de calor real: chamados abertos por dia útil e faixa de 2 horas.
 * Chamados fora do horário (antes das 08h ou a partir das 20h) e em fins de
 * semana não entram, como no layout original do gráfico.
 */
export function buildTicketHeatmap(tickets: Ticket[]): HeatmapCell[] {
  const counts = new Map<string, number>();
  for (const t of tickets) {
    if (t.mergedIntoTicketId) continue;
    const created = parseMs(t.createdAt);
    if (created === null) continue;
    const d = new Date(created);
    const dayIdx = d.getDay() - 1;
    const hourIdx = Math.floor((d.getHours() - 8) / 2);
    if (dayIdx < 0 || dayIdx > 4 || hourIdx < 0 || hourIdx >= HEATMAP_HOURS.length) continue;
    const key = `${HEATMAP_DAYS[dayIdx]}|${HEATMAP_HOURS[hourIdx]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return HEATMAP_DAYS.flatMap((day) =>
    HEATMAP_HOURS.map((hour) => ({ day, hour, count: counts.get(`${day}|${hour}`) ?? 0 }))
  );
}
