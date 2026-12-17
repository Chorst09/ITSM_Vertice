import { describe, expect, it } from 'vitest';
import type { Ticket } from '../src/types/itsm';
import { buildTicketHeatmap, buildTicketTrend } from '../src/utils/dashboardMetrics';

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
