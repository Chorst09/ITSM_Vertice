import { describe, expect, it } from 'vitest';
import { createInitialSeedState } from '../src/data/seedData';
import {
  addBusinessMinutes,
  buildSlaMilestones,
  calculateBlastRadius,
  calculateItilPriority,
  computeMspClientBilling,
  computeSlaDates,
  evaluateTicketSla,
  recommendBestAgentForTicket,
} from '../src/utils/itil';
import { analyzeTicketsSla } from '../src/components/charts/TicketSlaCharts';

describe('Motor ITIL, SLA Comercial, Blast Radius e Faturamento MSP', () => {
  it('calcula matriz Impacto x Urgência corretamente', () => {
    expect(calculateItilPriority('enterprise', 'critical')).toBe('P1');
    expect(calculateItilPriority('high', 'high')).toBe('P2');
    expect(calculateItilPriority('medium', 'medium')).toBe('P3');
    expect(calculateItilPriority('low', 'low')).toBe('P4');
  });

  it('calcula SLA em horário comercial 08:00-18:00 pulando fim de semana e feriado', () => {
    // Sexta-feira 17:30 -> 60 min comerciais deve avançar para segunda-feira 08:30 (horário local)
    const fridayAfternoon = new Date(2026, 2, 13, 17, 30, 0).toISOString(); // 13/03/2026 Sexta
    const target = new Date(addBusinessMinutes(fridayAfternoon, 60));
    expect(target.getDay()).toBe(1); // Segunda-feira
    expect(target.getHours()).toBe(8);
    expect(target.getMinutes()).toBe(30);

    // 25/12/2026 é feriado nacional (Natal) -> pula para próximo dia útil
    const dec24Evening = new Date(2026, 11, 24, 17, 45, 0).toISOString();
    const afterHoliday = new Date(addBusinessMinutes(dec24Evening, 30));
    expect(afterHoliday.getDate()).toBe(28); // Segunda-feira 28/12/2026
  });

  it('usa janela 24x7 quando o contrato não especifica apenas horário comercial', () => {
    const seed = createInitialSeedState();
    const policies24x7 = seed.slaPolicies.map((p) => ({
      ...p,
      businessHoursOnly: false,
    }));
    const start = '2026-03-14T15:00:00.000Z'; // Sábado
    const dates = computeSlaDates(start, 'P1', policies24x7);
    const diffMinutes = Math.round(
      (new Date(dates.slaResponseDueAt).getTime() - new Date(start).getTime()) /
        60_000
    );
    expect(diffMinutes).toBe(15);
  });

  it('pausa e compensa tempo acumulado no evaluateTicketSla', () => {
    const start = '2026-10-01T10:00:00.000Z';
    const due = '2026-10-01T11:00:00.000Z';
    const paused = evaluateTicketSla(start, due, null, new Date('2026-10-01T10:45:00.000Z').getTime(), {
      isPaused: true,
      slaPausedAt: '2026-10-01T10:30:00.000Z',
      slaPausedSeconds: 600,
    });
    expect(paused.state).toBe('paused');
    expect(paused.pausedMinutes).toBeGreaterThanOrEqual(25);
  });

  it('calcula o Blast Radius transitivo no grafo CMDB', () => {
    const seed = createInitialSeedState();
    const firewall = seed.assets.find((a) => a.id === 'ast-fw-core')!;
    const impacted = calculateBlastRadius(firewall.id, seed.assets);
    expect(impacted.length).toBeGreaterThan(0);
    expect(impacted.some((a) => a.id === 'ast-sw-core')).toBe(true);
  });

  it('calcula fechamento financeiro MSP somando horas de cronômetro e excedentes', () => {
    const seed = createInitialSeedState();
    const client = seed.clients[0];
    const billing = computeMspClientBilling(
      client,
      seed.contracts,
      seed.tickets,
      seed.assets
    );
    expect(billing.clientId).toBe(client.id);
    expect(billing.totalProjectedInvoiceBrl).toBeGreaterThan(0);
    expect(billing.cmdbAssetMonthlyBrl).toBeGreaterThan(0);
  });

  it('classifica chamados no prazo, perto de vencer e com SLA estourado', () => {
    const seed = createInitialSeedState();
    const now = Date.now();
    const metTicket = {
      ...seed.tickets[0],
      id: 'tkt-met-test',
      status: 'resolved' as const,
      createdAt: new Date(now - 60 * 60_000).toISOString(),
      slaResolutionDueAt: new Date(now + 60 * 60_000).toISOString(),
      resolvedAt: new Date(now - 10 * 60_000).toISOString(),
    };
    const analyzed = analyzeTicketsSla([...seed.tickets, metTicket], now);
    const buckets = new Set(analyzed.map((a) => a.bucket));
    expect(buckets.has('on_track')).toBe(true);
    expect(buckets.has('at_risk')).toBe(true);
    expect(buckets.has('breached')).toBe(true);
    expect(buckets.has('met')).toBe(true);
  });

  it('recomenda o melhor analista no roteamento Omni-Channel considerando fila, plantão e menor WIP', () => {
    const seed = createInitialSeedState();
    const targetTicket = seed.tickets[0];
    const rec = recommendBestAgentForTicket(
      targetTicket,
      seed.users,
      seed.tickets,
      seed.onCallShifts
    );
    expect(rec).not.toBeNull();
    expect(rec!.agent.role).not.toBe('requester');
    expect(rec!.reason).toContain('em aberto');
  });

  it('gera os 4 marcos de SLA (Abertura, 1ª Resposta, Atendimento e Resolução)', () => {
    const seed = createInitialSeedState();
    const ticket = seed.tickets[0];
    const now = Date.now();
    const slaResp = evaluateTicketSla(
      ticket.createdAt,
      ticket.slaResponseDueAt,
      ticket.firstRespondedAt,
      now
    );
    const slaRes = evaluateTicketSla(
      ticket.createdAt,
      ticket.slaResolutionDueAt,
      ticket.resolvedAt,
      now
    );
    const steps = buildSlaMilestones(ticket, slaResp, slaRes);
    expect(steps).toHaveLength(4);
    expect(steps.map((s) => s.id)).toEqual([
      'opened',
      'first_response',
      'execution',
      'resolution',
    ]);
  });

  it('integra desktops, notebooks, tablets, monitores, impressoras e access points com switches e datacenter no Blast Radius', () => {
    const seed = createInitialSeedState();
    const expectedTypes = [
      'desktop',
      'notebook',
      'tablet',
      'monitor',
      'printer',
      'access_point',
    ] as const;
    expectedTypes.forEach((tp) => {
      expect(seed.assets.some((a) => a.type === tp)).toBe(true);
    });

    // Queda no switch ToR B2 deve impactar Access Point, Desktop, Impressora, Notebook e Monitor em cascata
    const impactedByTor = calculateBlastRadius('ast-sw-tor-b', seed.assets);
    const impactedIds = new Set(impactedByTor.map((a) => a.id));
    expect(impactedIds.has('ast-ap-bl-01')).toBe(true);
    expect(impactedIds.has('ast-dt-bl-01')).toBe(true);
    expect(impactedIds.has('ast-prt-bl-01')).toBe(true);
    expect(impactedIds.has('ast-nb-084')).toBe(true);
    expect(impactedIds.has('ast-mon-bl-01')).toBe(true);
    expect(impactedIds.has('ast-tab-bl-01')).toBe(true);
  });
});
