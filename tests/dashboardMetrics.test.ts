import { describe, expect, it } from 'vitest';
import type { Ticket } from '../src/types/itsm';
import { buildPeriodKpis, buildTicketHeatmap, buildTicketTrend, formatHoursCompact } from '../src/utils/dashboardMetrics';

function ticket(partial: Partial<Ticket>): Ticket {
  return {
    id: partial.id ?? 't',
    createdAt: partial.createdAt ?? new Date().toISOString(),
    resolvedAt: partial.resolvedAt ?? null,
    slaResolutionDueAt: partial.slaResolutionDueAt ?? new Date(Date.now() + 86400000).toISOString(),
    ...partial,
  } as Ticket;
}

// Quarta-feira, 16/12/2026 às 15h (horário local)
const NOW = new Date(2026, 11, 16, 15, 0, 0).getTime();

describe('buildTicketTrend', () => {
  it('conta somente chamados reais, sem valores fixos', () => {
    expect(buildTicketTrend([], '30d', NOW).every((p) => p.opened === 0 && p.resolved === 0)).toBe(true);
  });

  it('distribui abertos e resolvidos por dia nos últimos 7 dias', () => {
    const tickets = [
      ticket({ id: 'a', createdAt: new Date(2026, 11, 16, 9).toISOString() }),
      ticket({ id: 'b', createdAt: new Date(2026, 11, 14, 10).toISOString(), resolvedAt: new Date(2026, 11, 16, 11).toISOString(), slaResolutionDueAt: new Date(2026, 11, 16, 12).toISOString() }),
      ticket({ id: 'c', createdAt: new Date(2026, 11, 15, 10).toISOString(), resolvedAt: new Date(2026, 11, 16, 13).toISOString(), slaResolutionDueAt: new Date(2026, 11, 16, 12).toISOString() }),
      ticket({ id: 'old', createdAt: new Date(2026, 10, 1).toISOString() }),
    ];
    const trend = buildTicketTrend(tickets, '7d', NOW);
    expect(trend).toHaveLength(7);
    const today = trend[6];
    expect(today.label).toBe('Hoje');
    expect(today.opened).toBe(1);
    expect(today.resolved).toBe(2);
    expect(today.slaTarget).toBe(1);
    expect(trend[4].label).toBe('Seg');
    expect(trend[4].opened).toBe(1);
    expect(trend.reduce((s, p) => s + p.opened, 0)).toBe(3);
  });

  it('ignora chamados mesclados', () => {
    const trend = buildTicketTrend([ticket({ createdAt: new Date(NOW - 1000).toISOString(), mergedIntoTicketId: 'x' } as Partial<Ticket>)], 'today', NOW);
    expect(trend.reduce((s, p) => s + p.opened, 0)).toBe(0);
  });

  it('agrupa 90 dias por mês de calendário', () => {
    const trend = buildTicketTrend([ticket({ createdAt: new Date(2026, 9, 5).toISOString() })], '90d', NOW);
    expect(trend.map((p) => p.label)).toEqual(['Out', 'Nov', 'Dez']);
    expect(trend[0].opened).toBe(1);
  });
});

describe('buildTicketHeatmap', () => {
  it('posiciona chamados por dia útil e faixa de 2 horas', () => {
    const cells = buildTicketHeatmap([
      ticket({ createdAt: new Date(2026, 11, 16, 10, 30).toISOString() }),
      ticket({ createdAt: new Date(2026, 11, 16, 11, 59).toISOString() }),
      ticket({ createdAt: new Date(2026, 11, 19, 10).toISOString() }), // sábado: fora
    ]);
    expect(cells).toHaveLength(30);
    expect(cells.find((c) => c.day === 'Qua' && c.hour === '10h')?.count).toBe(2);
    expect(cells.reduce((s, c) => s + c.count, 0)).toBe(2);
  });
});

describe('buildPeriodKpis', () => {
  it('compara o período atual com o anterior', () => {
    const d = (day: number, h = 10) => new Date(2026, 11, day, h).toISOString();
    const tickets = [
      // atual (últimos 7 dias até 16/12 15h)
      ticket({ id: '1', createdAt: d(14), resolvedAt: d(14, 14), slaResolutionDueAt: d(15) }),
      ticket({ id: '2', createdAt: d(15), resolvedAt: d(16, 10), slaResolutionDueAt: d(15, 12), csat: { rating: 4, comment: '', submittedAt: d(16, 11), respondentName: 'x' } }),
      ticket({ id: '3', createdAt: d(16) }),
      // anterior
      ticket({ id: '4', createdAt: d(5), resolvedAt: d(6), slaResolutionDueAt: d(7) }),
    ];
    const { current, previous } = buildPeriodKpis(tickets, '7d', NOW);
    expect(current.opened).toBe(3);
    expect(current.resolved).toBe(2);
    expect(current.slaMetPct).toBe(50);
    expect(current.avgResolutionHours).toBeCloseTo((4 + 24) / 2);
    expect(current.csatAvg).toBe(4);
    expect(previous.opened).toBe(1);
    expect(previous.slaMetPct).toBe(100);
    expect(previous.csatAvg).toBeNull();
  });
});

describe('formatHoursCompact', () => {
  it('escolhe a unidade adequada', () => {
    expect(formatHoursCompact(null)).toBe('—');
    expect(formatHoursCompact(0.5)).toBe('30 min');
    expect(formatHoursCompact(3.25)).toBe('3,3 h');
    expect(formatHoursCompact(72)).toBe('3,0 d');
  });
});
