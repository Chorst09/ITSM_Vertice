import React, { useId, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import type { ClientCompany, PriorityLevel, Ticket, UserProfile } from '../../types/itsm';
import { evaluateTicketSla, type SlaStatusInfo } from '../../utils/itil';

export type TicketSlaBucket = 'on_track' | 'at_risk' | 'breached' | 'met';

export interface AnalyzedTicketSla {
  ticket: Ticket;
  sla: SlaStatusInfo;
  bucket: TicketSlaBucket;
  isClosed: boolean;
  consumedRatio: number; // 0..1.6+ for bar visualization
}

function useSafeSvgId(prefix: string): string {
  const raw = useId();
  return `${prefix}-${raw.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

export function analyzeTicketsSla(
  tickets: Ticket[],
  nowMs: number
): AnalyzedTicketSla[] {
  return tickets.map((ticket) => {
    const isClosed = ticket.status === 'resolved' || ticket.status === 'closed';
    const sla = evaluateTicketSla(
      ticket.createdAt,
      ticket.slaResolutionDueAt,
      ticket.resolvedAt,
      nowMs,
      {
        slaPausedAt: ticket.slaPausedAt,
        slaPausedSeconds: ticket.slaPausedSeconds,
        isPaused: ticket.status === 'waiting_user',
      }
    );

    let bucket: TicketSlaBucket;
    if (sla.state === 'breached') {
      bucket = 'breached';
    } else if (sla.state === 'at_risk') {
      bucket = 'at_risk';
    } else if (sla.state === 'met') {
      bucket = 'met';
    } else {
      bucket = 'on_track';
    }

    const startMs = new Date(ticket.createdAt).getTime();
    const dueMs =
      new Date(ticket.slaResolutionDueAt).getTime() +
      sla.pausedMinutes * 60_000;
    const totalMs = Math.max(dueMs - startMs, 60_000);
    const refMs =
      isClosed && ticket.resolvedAt
        ? new Date(ticket.resolvedAt).getTime()
        : nowMs;
    const rawRatio = Math.max(0, (refMs - startMs) / totalMs);
    const consumedRatio =
      bucket === 'breached'
        ? Math.min(1.4, Math.max(1.04, rawRatio))
        : Math.min(1, rawRatio);

    return {
      ticket,
      sla,
      bucket,
      isClosed,
      consumedRatio,
    };
  });
}

export const SLA_BUCKET_META: Record<
  TicketSlaBucket,
  {
    label: string;
    shortLabel: string;
    detail: string;
    color: string;
    gradientTo: string;
  }
> = {
  on_track: {
    label: 'No Prazo',
    shortLabel: 'No Prazo',
    detail: 'Dentro da janela contratada',
    color: '#73BF69',
    gradientTo: '#56A64B',
  },
  at_risk: {
    label: 'Perto de Vencer',
    shortLabel: 'A Vencer',
    detail: '≥ 75% do prazo ou ≤ 45 min',
    color: '#FF9830',
    gradientTo: '#FA6400',
  },
  breached: {
    label: 'SLA Estourado',
    shortLabel: 'Estourado',
    detail: 'Prazo de resolução expirado',
    color: '#F2495C',
    gradientTo: '#C4162A',
  },
  met: {
    label: 'Entregues no Prazo',
    shortLabel: 'Cumpridos',
    detail: 'Resolvidos antes do limite',
    color: '#5794F2',
    gradientTo: '#3274D9',
  },
};

/* -------------------------------------------------------------------------- */
/* 1. Colunas Verticais Luminosas: No Prazo × Perto de Vencer × SLA Estourado */
/* -------------------------------------------------------------------------- */
export function TicketSlaStatusColumnsChart({
  analyzed,
  includeResolved = false,
  selectedBucket,
  onSelectBucket,
}: {
  analyzed: AnalyzedTicketSla[];
  includeResolved?: boolean;
  selectedBucket?: TicketSlaBucket | null;
  onSelectBucket?: (bucket: TicketSlaBucket) => void;
}) {
  const uid = useSafeSvgId('tkt-sla-cols');
  const [hoveredBucket, setHoveredBucket] = useState<TicketSlaBucket | null>(null);

  const bucketsToShow: TicketSlaBucket[] = includeResolved
    ? ['on_track', 'at_risk', 'breached', 'met']
    : ['on_track', 'at_risk', 'breached'];

  const activePool = useMemo(
    () => (includeResolved ? analyzed : analyzed.filter((a) => !a.isClosed)),
    [analyzed, includeResolved]
  );

  const rows = useMemo(() => {
    const total = Math.max(activePool.length, 1);
    return bucketsToShow.map((bucket) => {
      const items = activePool.filter((a) => a.bucket === bucket);
      const count = items.length;
      const pct = activePool.length > 0 ? Math.round((count / total) * 100) : 0;
      const p1Count = items.filter((i) => i.ticket.priority === 'P1').length;
      const meta = SLA_BUCKET_META[bucket];
      return {
        bucket,
        ...meta,
        count,
        pct,
        p1Count,
      };
    });
  }, [activePool, bucketsToShow]);

  const maxCount = Math.max(...rows.map((r) => r.count), 1);
  const totalCount = activePool.length;

  const svgW = 360;
  const svgH = 204;
  const padL = 14;
  const padR = 14;
  const padT = 26;
  const padB = 38;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const slotW = plotW / rows.length;
  const barW = Math.min(48, slotW * 0.54);

  const focusedRow =
    rows.find((r) => r.bucket === (hoveredBucket ?? selectedBucket)) ?? rows[0];

  return (
    <div className="space-y-3 select-none">
      {/* Barra de proporção contínua */}
      <div className="space-y-1.5">
        <div className="h-2.5 w-full rounded-md bg-slate-100 dark:bg-[#15213D] overflow-hidden flex border border-slate-200/70 dark:border-[#22325A]">
          {totalCount === 0 ? (
            <div className="h-full w-full bg-slate-200 dark:bg-slate-800" />
          ) : (
            rows.map((r) =>
              r.count > 0 ? (
                <button
                  key={r.bucket}
                  type="button"
                  title={`${r.label}: ${r.count} (${r.pct}%)`}
                  onClick={() => onSelectBucket?.(r.bucket)}
                  style={{
                    width: `${(r.count / totalCount) * 100}%`,
                    background: `linear-gradient(90deg, ${r.color}, ${r.gradientTo})`,
                  }}
                  className="h-full transition-opacity hover:opacity-90"
                />
              ) : null
            )
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Distribuição de chamados por situação de SLA: No Prazo, Perto de Vencer e SLA Estourado"
      >
        <defs>
          {rows.map((r) => (
            <linearGradient
              key={r.bucket}
              id={`${uid}-grad-${r.bucket}`}
              x1="0%"
              y1="0%"
              x2="0%"
              y2="100%"
            >
              <stop offset="0%" stopColor={r.color} stopOpacity="1" />
              <stop offset="100%" stopColor={r.gradientTo} stopOpacity="0.28" />
            </linearGradient>
          ))}
          <filter id={`${uid}-glow`} x="-35%" y="-35%" width="170%" height="170%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {[0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = padT + plotH * (1 - ratio);
          return (
            <line
              key={ratio}
              x1={padL}
              y1={y}
              x2={svgW - padR}
              y2={y}
              stroke="currentColor"
              strokeDasharray="3 4"
              className="text-slate-200 dark:text-[#22325A]"
              strokeWidth="1"
            />
          );
        })}

        <line
          x1={padL}
          y1={padT + plotH}
          x2={svgW - padR}
          y2={padT + plotH}
          stroke="currentColor"
          className="text-slate-300 dark:text-cyan-500/35"
          strokeWidth="1.2"
        />

        {rows.map((r, idx) => {
          const x = padL + slotW * idx + (slotW - barW) / 2;
          const barH = r.count > 0 ? Math.max(12, (r.count / maxCount) * plotH) : 4;
          const y = padT + plotH - barH;
          const isSelected = selectedBucket === r.bucket;
          const isHover = hoveredBucket === r.bucket || isSelected;
          const dimmed =
            (hoveredBucket !== null && hoveredBucket !== r.bucket) ||
            (selectedBucket !== null &&
              selectedBucket !== undefined &&
              hoveredBucket === null &&
              !isSelected);

          return (
            <g
              key={r.bucket}
              onMouseEnter={() => setHoveredBucket(r.bucket)}
              onMouseLeave={() => setHoveredBucket(null)}
              onClick={() => onSelectBucket?.(r.bucket)}
              className="cursor-pointer"
              opacity={dimmed ? 0.48 : 1}
            >
              <rect
                x={x}
                y={padT}
                width={barW}
                height={plotH}
                rx={8}
                className="fill-slate-100/80 dark:fill-[#15213D]/80"
              />

              <motion.rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={8}
                fill={`url(#${uid}-grad-${r.bucket})`}
                filter={isHover ? `url(#${uid}-glow)` : undefined}
                initial={{ scaleY: 0, opacity: 0.4 }}
                animate={{ scaleY: 1, opacity: 1 }}
                transition={{
                  duration: 0.42,
                  delay: idx * 0.06,
                  ease: [0.16, 1, 0.3, 1],
                }}
                style={{ transformOrigin: `${x + barW / 2}px ${padT + plotH}px` }}
              />

              {r.count > 0 && (
                <rect
                  x={x + 2}
                  y={y}
                  width={Math.max(barW - 4, 4)}
                  height={3}
                  rx={1.5}
                  fill="#ffffff"
                  fillOpacity={isHover ? 0.95 : 0.72}
                />
              )}

              <text
                x={x + barW / 2}
                y={y - 7}
                textAnchor="middle"
                fontSize="12"
                fontWeight="700"
                className="fill-slate-800 dark:fill-white font-mono tabular-nums"
              >
                {r.count}
              </text>

              <text
                x={x + barW / 2}
                y={padT + plotH + 16}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                className={
                  isHover
                    ? 'fill-cyan-600 dark:fill-cyan-300'
                    : 'fill-slate-700 dark:fill-slate-200'
                }
              >
                {r.shortLabel}
              </text>

              <text
                x={x + barW / 2}
                y={padT + plotH + 29}
                textAnchor="middle"
                fontSize="9"
                className="fill-slate-400 dark:fill-slate-400 font-mono tabular-nums"
              >
                {r.pct}%
              </text>
            </g>
          );
        })}
      </svg>

      {focusedRow && (
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 dark:border-[#22325A] pt-2.5 text-[11px]">
          <span className="text-slate-600 dark:text-slate-300 font-medium truncate">
            {focusedRow.label} · {focusedRow.detail}
          </span>
          <span className="font-mono font-semibold text-slate-900 dark:text-cyan-300 tabular-nums whitespace-nowrap">
            {focusedRow.count} de {totalCount}
            {focusedRow.p1Count > 0 ? ` (${focusedRow.p1Count} P1)` : ''}
          </span>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Régua de Consumo & Vencimento de SLA por Chamado Ativo                  */
/* -------------------------------------------------------------------------- */
export function TicketSlaUrgencyTimelineChart({
  analyzed,
  clients,
  users,
  onSelectTicket,
  limit = 6,
}: {
  analyzed: AnalyzedTicketSla[];
  clients: ClientCompany[];
  users: UserProfile[];
  onSelectTicket: (ticketId: string) => void;
  limit?: number;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const ranked = useMemo(() => {
    const priorityRank: Record<TicketSlaBucket, number> = {
      breached: 0,
      at_risk: 1,
      on_track: 2,
      met: 3,
    };
    return [...analyzed]
      .filter((a) => !a.isClosed)
      .sort((a, b) => {
        const diffBucket = priorityRank[a.bucket] - priorityRank[b.bucket];
        if (diffBucket !== 0) return diffBucket;
        return (
          new Date(a.ticket.slaResolutionDueAt).getTime() -
          new Date(b.ticket.slaResolutionDueAt).getTime()
        );
      })
      .slice(0, limit);
  }, [analyzed, limit]);

  if (ranked.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
        Nenhum chamado ativo aguardando vencimento de SLA neste filtro.
      </div>
    );
  }

  return (
    <div className="space-y-2.5 select-none">
      {ranked.map((item, idx) => {
        const meta = SLA_BUCKET_META[item.bucket];
        const barPct = Math.min(100, Math.round((item.consumedRatio / 1.25) * 100));
        const riskMarkPct = Math.round((0.75 / 1.25) * 100); // 60% position = 75% SLA
        const limitMarkPct = Math.round((1.0 / 1.25) * 100); // 80% position = 100% SLA
        const client = clients.find((c) => c.id === item.ticket.clientId);
        const assignee = users.find((u) => u.id === item.ticket.assigneeId);
        const isHover = hoveredId === item.ticket.id;

        return (
          <button
            key={item.ticket.id}
            type="button"
            onMouseEnter={() => setHoveredId(item.ticket.id)}
            onMouseLeave={() => setHoveredId(null)}
            onClick={() => onSelectTicket(item.ticket.id)}
            className={`w-full text-left rounded-lg px-2.5 py-2 transition-colors border ${
              isHover
                ? 'border-[#60A5FA]/50 bg-slate-50 dark:bg-[#15213D]'
                : 'border-transparent hover:bg-slate-50/70 dark:hover:bg-[#15213D]/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs mb-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-[11px] font-bold text-slate-800 dark:text-cyan-300 shrink-0">
                  {item.ticket.code}
                </span>
                <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                  {item.ticket.title}
                </span>
              </div>

              <span
                className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                  item.bucket === 'breached'
                    ? 'text-rose-600 dark:text-rose-400'
                    : item.bucket === 'at_risk'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {item.sla.remainingText} · {meta.shortLabel}
              </span>
            </div>

            <div className="relative h-2.5 w-full rounded-md bg-slate-100 dark:bg-[#15213D] overflow-hidden border border-slate-200/70 dark:border-[#22325A]">
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{
                  duration: 0.42,
                  delay: idx * 0.05,
                  ease: [0.16, 1, 0.3, 1],
                }}
                style={{
                  width: `${Math.max(barPct, 8)}%`,
                  transformOrigin: 'left center',
                  background: `linear-gradient(90deg, ${meta.color}, ${meta.gradientTo})`,
                  boxShadow: isHover ? `0 0 12px ${meta.color}` : undefined,
                }}
                className="h-full rounded-md"
              />
              {/* Linha de alerta 75% do prazo */}
              <div
                aria-hidden="true"
                className="absolute top-0 bottom-0 w-px bg-amber-500/70"
                style={{ left: `${riskMarkPct}%` }}
                title="75% do prazo (Perto de vencer)"
              />
              {/* Linha de limite 100% SLA */}
              <div
                aria-hidden="true"
                className="absolute top-0 bottom-0 w-0.5 bg-rose-500/80"
                style={{ left: `${limitMarkPct}%` }}
                title="100% Limite SLA"
              />
            </div>

            <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
              <span className="truncate">
                {item.ticket.priority} · {client?.name ?? 'Cliente'} ·{' '}
                {assignee ? assignee.name.split(' ')[0] : 'Sem dono'}
              </span>
              <span className="font-mono tabular-nums shrink-0">
                {item.sla.percentElapsed}% consumido
              </span>
            </div>
          </button>
        );
      })}

      <div className="pt-2 border-t border-slate-100 dark:border-[#22325A] flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-amber-500" />
            Marca 75% (A vencer)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-rose-500" />
            Marca 100% (Estouro SLA)
          </span>
        </div>
        <span>Clique no chamado para abrir</span>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Barras Empilhadas por Prioridade: No Prazo × Perto de Vencer × Estourado*/
/* -------------------------------------------------------------------------- */
export function TicketSlaByPriorityChart({
  analyzed,
  selectedPriority,
  onSelectPriority,
}: {
  analyzed: AnalyzedTicketSla[];
  selectedPriority?: PriorityLevel | null;
  onSelectPriority?: (p: PriorityLevel) => void;
}) {
  const uid = useSafeSvgId('tkt-sla-prio');
  const [hoverPrio, setHoverPrio] = useState<PriorityLevel | null>(null);

  const priorities: PriorityLevel[] = ['P1', 'P2', 'P3', 'P4'];
  const rows = useMemo(() => {
    const active = analyzed.filter((a) => !a.isClosed);
    return priorities.map((prio) => {
      const subset = active.filter((a) => a.ticket.priority === prio);
      const onTrack = subset.filter((a) => a.bucket === 'on_track').length;
      const atRisk = subset.filter((a) => a.bucket === 'at_risk').length;
      const breached = subset.filter((a) => a.bucket === 'breached').length;
      return {
        priority: prio,
        onTrack,
        atRisk,
        breached,
        total: subset.length,
      };
    });
  }, [analyzed]);

  const maxTotal = Math.max(...rows.map((r) => r.total), 1);

  const svgW = 360;
  const svgH = 204;
  const padL = 16;
  const padR = 16;
  const padT = 26;
  const padB = 38;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const slotW = plotW / rows.length;
  const barW = Math.min(42, slotW * 0.54);

  const hovered = rows.find((r) => r.priority === (hoverPrio ?? selectedPriority));

  return (
    <div className="space-y-3 select-none">
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Chamados no prazo, perto de vencer e estourados por prioridade P1 a P4"
      >
        <defs>
          <filter id={`${uid}-glow`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {[0.25, 0.5, 0.75, 1].map((r) => {
          const y = padT + plotH * (1 - r);
          return (
            <line
              key={r}
              x1={padL}
              y1={y}
              x2={svgW - padR}
              y2={y}
              stroke="currentColor"
              strokeDasharray="3 4"
              className="text-slate-200 dark:text-[#22325A]"
            />
          );
        })}

        <line
          x1={padL}
          y1={padT + plotH}
          x2={svgW - padR}
          y2={padT + plotH}
          stroke="currentColor"
          className="text-slate-300 dark:text-cyan-500/35"
          strokeWidth="1.2"
        />

        {rows.map((row, idx) => {
          const x = padL + slotW * idx + (slotW - barW) / 2;
          const totalH = row.total > 0 ? Math.max(12, (row.total / maxTotal) * plotH) : 0;
          const breachedH = row.total > 0 ? (row.breached / row.total) * totalH : 0;
          const riskH = row.total > 0 ? (row.atRisk / row.total) * totalH : 0;
          const onTrackH = row.total > 0 ? Math.max(0, totalH - breachedH - riskH) : 0;

          const yOnTrack = padT + plotH - onTrackH;
          const yRisk = yOnTrack - riskH;
          const yBreached = yRisk - breachedH;
          const isHover = hoverPrio === row.priority || selectedPriority === row.priority;

          return (
            <g
              key={row.priority}
              onMouseEnter={() => setHoverPrio(row.priority)}
              onMouseLeave={() => setHoverPrio(null)}
              onClick={() => onSelectPriority?.(row.priority)}
              className="cursor-pointer"
              opacity={
                (hoverPrio && hoverPrio !== row.priority) ||
                (!hoverPrio && selectedPriority && selectedPriority !== row.priority)
                  ? 0.48
                  : 1
              }
            >
              <rect
                x={x}
                y={padT}
                width={barW}
                height={plotH}
                rx={7}
                className="fill-slate-100/80 dark:fill-[#15213D]/80"
              />

              {onTrackH > 0 && (
                <motion.rect
                  x={x}
                  y={yOnTrack}
                  width={barW}
                  height={onTrackH}
                  rx={3}
                  fill="#73BF69"
                  filter={isHover ? `url(#${uid}-glow)` : undefined}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.4, delay: idx * 0.05 }}
                  style={{ transformOrigin: `${x + barW / 2}px ${padT + plotH}px` }}
                />
              )}

              {riskH > 0 && (
                <motion.rect
                  x={x}
                  y={yRisk}
                  width={barW}
                  height={riskH}
                  rx={3}
                  fill="#FF9830"
                  filter={isHover ? `url(#${uid}-glow)` : undefined}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.4, delay: idx * 0.05 + 0.04 }}
                  style={{ transformOrigin: `${x + barW / 2}px ${padT + plotH}px` }}
                />
              )}

              {breachedH > 0 && (
                <motion.rect
                  x={x}
                  y={yBreached}
                  width={barW}
                  height={breachedH}
                  rx={3}
                  fill="#F2495C"
                  filter={isHover ? `url(#${uid}-glow)` : undefined}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.4, delay: idx * 0.05 + 0.08 }}
                  style={{ transformOrigin: `${x + barW / 2}px ${padT + plotH}px` }}
                />
              )}

              <text
                x={x + barW / 2}
                y={(row.total > 0 ? yBreached : padT + plotH) - 7}
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                className="fill-slate-800 dark:fill-white font-mono tabular-nums"
              >
                {row.total}
              </text>

              <text
                x={x + barW / 2}
                y={padT + plotH + 17}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="700"
                className={
                  isHover
                    ? 'fill-cyan-600 dark:fill-cyan-300 font-mono'
                    : 'fill-slate-700 dark:fill-slate-200 font-mono'
                }
              >
                {row.priority}
              </text>
              <text
                x={x + barW / 2}
                y={padT + plotH + 29}
                textAnchor="middle"
                fontSize="8.5"
                className="fill-slate-400 font-mono tabular-nums"
              >
                {row.breached > 0
                  ? `${row.breached} est.`
                  : row.atRisk > 0
                    ? `${row.atRisk} risco`
                    : 'OK'}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="pt-2 border-t border-slate-100 dark:border-[#22325A] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#73BF69]" />
            No Prazo
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#FF9830]" />
            Perto de Vencer
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#F2495C]" />
            SLA Estourado
          </span>
        </div>

        {hovered && (
          <span className="font-mono font-semibold text-cyan-700 dark:text-cyan-300 tabular-nums">
            {hovered.priority}: {hovered.onTrack} prazo · {hovered.atRisk} vencer ·{' '}
            {hovered.breached} estourado
          </span>
        )}
      </div>
    </div>
  );
}
