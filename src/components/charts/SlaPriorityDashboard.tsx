import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Flame, PauseCircle, Thermometer } from 'lucide-react';
import type { PriorityLevel, Ticket, UserProfile } from '../../types/itsm';
import { PRIORITY_META } from '../../utils/itil';
import { getTicketSlaSnapshot, SlaThermometerCompact, type SlaTone } from '../SlaThermometer';
import { UserAvatar } from '../UserAvatar';
import { SlaNeedleGauge, SlaThresholdGauge } from './SlaGauges';

/**
 * Painel "SLA & Prioridade": termômetro geral da operação, SLA por prioridade,
 * matriz Prioridade × Situação do SLA e fila dos chamados mais próximos de vencer.
 * Cores de status: verde (no prazo), laranja (perto de vencer), vermelho (vencido),
 * cinza (pausado) — sempre acompanhadas de ícone e rótulo.
 */

const PRIORITIES: PriorityLevel[] = ['P1', 'P2', 'P3', 'P4'];
type OpenTone = Extract<SlaTone, 'green' | 'orange' | 'red' | 'paused'>;
const OPEN_TONES: OpenTone[] = ['green', 'orange', 'red', 'paused'];

const TONE_STYLE: Record<
  SlaTone,
  { label: string; bar: string; dot: string; cellRgb: string; Icon: typeof Clock }
> = {
  green: { label: 'No prazo', bar: 'bg-[#73BF69]', dot: 'bg-[#73BF69]', cellRgb: '115,191,105', Icon: Clock },
  orange: { label: 'Perto de vencer', bar: 'bg-[#FF9830]', dot: 'bg-[#FF9830]', cellRgb: '255,152,48', Icon: AlertTriangle },
  red: { label: 'Vencido', bar: 'bg-[#F2495C]', dot: 'bg-[#F2495C]', cellRgb: '242,73,92', Icon: Flame },
  paused: { label: 'Pausado', bar: 'bg-[#8E8E8E]', dot: 'bg-[#8E8E8E]', cellRgb: '142,142,142', Icon: PauseCircle },
  done: { label: 'Resolvido no prazo', bar: 'bg-[#5794F2]', dot: 'bg-[#5794F2]', cellRgb: '87,148,242', Icon: CheckCircle2 },
};

const CARD =
  'rounded-2xl border border-slate-200 bg-white p-5 dark:border-[#22325A] dark:bg-[#0E1830]';

interface Row {
  ticket: Ticket;
  tone: SlaTone;
  isClosed: boolean;
  breachedClosed: boolean;
  remainingMs: number;
  pct: number;
}

function StackedBar({
  counts,
  total,
  height = 'h-3',
}: {
  counts: Record<OpenTone, number>;
  total: number;
  height?: string;
}) {
  if (total === 0) {
    return <div className={`${height} w-full rounded-full bg-slate-100 dark:bg-slate-800`} />;
  }
  return (
    <div className={`flex ${height} w-full gap-0.5 overflow-hidden rounded-full`}>
      {OPEN_TONES.filter((t) => counts[t] > 0).map((t) => (
        <div
          key={t}
          className={`${TONE_STYLE[t].bar} first:rounded-l-full last:rounded-r-full transition-[width] duration-500`}
          style={{ width: `${(counts[t] / total) * 100}%` }}
          title={`${TONE_STYLE[t].label}: ${counts[t]} (${Math.round((counts[t] / total) * 100)}%)`}
        />
      ))}
    </div>
  );
}

export function SlaPriorityDashboard({
  tickets,
  users,
  nowMs,
  onSelectTicket,
}: {
  tickets: Ticket[];
  users: UserProfile[];
  nowMs: number;
  onSelectTicket: (id: string) => void;
}) {
  const [queuePriority, setQueuePriority] = useState<PriorityLevel | 'all'>('all');

  const rows: Row[] = useMemo(
    () =>
      tickets.map((ticket) => {
        const snap = getTicketSlaSnapshot(ticket, nowMs);
        const isClosed = ticket.status === 'resolved' || ticket.status === 'closed';
        const dueMs =
          new Date(ticket.slaResolutionDueAt).getTime() + snap.resolution.pausedMinutes * 60_000;
        return {
          ticket,
          tone: snap.tone,
          isClosed,
          breachedClosed: isClosed && snap.resolution.state === 'breached',
          remainingMs: dueMs - nowMs,
          pct: snap.resolution.percentElapsed,
        };
      }),
    [tickets, nowMs]
  );

  const open = rows.filter((r) => !r.isClosed);
  const closed = rows.filter((r) => r.isClosed);

  const countTones = (list: Row[]) => {
    const c: Record<OpenTone, number> = { green: 0, orange: 0, red: 0, paused: 0 };
    list.forEach((r) => {
      if (r.tone in c) c[r.tone as OpenTone] += 1;
    });
    return c;
  };

  const overall = countTones(open);
  const compliance =
    closed.length > 0
      ? Math.round((closed.filter((r) => !r.breachedClosed).length / closed.length) * 100)
      : null;
  const healthPct = open.length > 0 ? Math.round((overall.green / open.length) * 100) : 100;

  const byPriority = PRIORITIES.map((p) => {
    const pOpen = open.filter((r) => r.ticket.priority === p);
    const pClosed = closed.filter((r) => r.ticket.priority === p);
    const avgPct =
      pOpen.length > 0 ? Math.round(pOpen.reduce((s, r) => s + Math.min(100, r.pct), 0) / pOpen.length) : 0;
    return {
      priority: p,
      openCount: pOpen.length,
      counts: countTones(pOpen),
      metClosed: pClosed.filter((r) => !r.breachedClosed).length,
      closedCount: pClosed.length,
      compliance:
        pClosed.length > 0
          ? Math.round((pClosed.filter((r) => !r.breachedClosed).length / pClosed.length) * 100)
          : null,
      avgPct,
    };
  });

  const matrixMax = Math.max(
    1,
    ...byPriority.flatMap((b) => [...OPEN_TONES.map((t) => b.counts[t]), b.metClosed])
  );

  const queue = open
    .filter((r) => queuePriority === 'all' || r.ticket.priority === queuePriority)
    .filter((r) => r.tone !== 'paused')
    .sort((a, b) => a.remainingMs - b.remainingMs)
    .slice(0, 8);

  return (
    <div className="space-y-4">
      {/* 1. Termômetro geral da operação */}
      <section className={CARD} aria-label="Termômetro geral de SLA">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
              <Thermometer className="h-4 w-4 text-[#FF9830]" />
              Termômetro de SLA da operação
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {open.length} chamados em aberto · verde no prazo, laranja perto de vencer (≥ 75% ou ≤ 45 min), vermelho vencido
            </p>
          </div>
        </div>

        {/* Medidores: saúde geral + cumprimento + saúde por prioridade */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-[#22325A] dark:bg-[#0B1428] lg:col-span-5">
            <SlaNeedleGauge
              value={open.length > 0 ? healthPct : null}
              label="Saúde da fila"
              sublabel={`${overall.green} de ${open.length} em aberto no prazo`}
            />
            <SlaNeedleGauge
              value={compliance}
              label="SLA cumprido"
              sublabel={
                closed.length > 0
                  ? `${closed.filter((r) => !r.breachedClosed).length} de ${closed.length} resolvidos no prazo`
                  : 'nenhum chamado resolvido'
              }
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:col-span-7">
            {byPriority.map((b) => (
              <SlaThresholdGauge
                key={b.priority}
                label={PRIORITY_META[b.priority].label}
                value={b.openCount > 0 ? Math.round((b.counts.green / b.openCount) * 100) : null}
                sublabel={
                  b.openCount > 0
                    ? `${b.counts.green}/${b.openCount} no prazo`
                    : 'sem chamados'
                }
                title="Percentual dos chamados em aberto desta prioridade que estão no prazo. Faixas: vermelho abaixo de 60%, laranja até 80%, verde acima."
              />
            ))}
          </div>
        </div>

        <div className="mt-4">
          <StackedBar counts={overall} total={open.length} height="h-4" />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {OPEN_TONES.map((t) => {
            const st = TONE_STYLE[t];
            const Icon = st.Icon;
            const share = open.length > 0 ? Math.round((overall[t] / open.length) * 100) : 0;
            return (
              <div
                key={t}
                className="relative overflow-hidden rounded-xl border border-slate-200 p-3 dark:border-[#22325A]"
              >
                <span className={`absolute inset-y-0 left-0 w-1 ${st.bar}`} />
                <div className="flex items-center gap-1.5 pl-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  <Icon className="h-3.5 w-3.5" />
                  {st.label}
                </div>
                <div className="mt-1 flex items-baseline gap-1.5 pl-1">
                  <span className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {overall[t]}
                  </span>
                  <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">{share}%</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* 2. SLA por prioridade */}
        <section className={`${CARD} xl:col-span-7`} aria-label="SLA por prioridade">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">SLA por prioridade</h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Situação dos chamados em aberto e cumprimento dos resolvidos, de P1 a P4
          </p>

          <div className="mt-4 space-y-4">
            {byPriority.map((b) => (
              <div key={b.priority} className="grid grid-cols-[88px_1fr_auto] items-center gap-3">
                <div>
                  <div className={`text-xs font-bold ${PRIORITY_META[b.priority].textClass}`}>
                    {PRIORITY_META[b.priority].label}
                  </div>
                  <div className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {b.openCount} em aberto
                  </div>
                </div>
                <div className="space-y-1">
                  <StackedBar counts={b.counts} total={b.openCount} />
                  <div className="flex flex-wrap gap-x-3 text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                    {OPEN_TONES.filter((t) => b.counts[t] > 0).map((t) => (
                      <span key={t} className="inline-flex items-center gap-1">
                        <span className={`h-1.5 w-1.5 rounded-full ${TONE_STYLE[t].dot}`} />
                        {b.counts[t]} {TONE_STYLE[t].label.toLowerCase()}
                      </span>
                    ))}
                    {b.openCount > 0 && <span>· {b.avgPct}% do prazo consumido em média</span>}
                  </div>
                </div>
                <div className="w-16 text-right">
                  <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {b.compliance === null ? '—' : `${b.compliance}%`}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">cumprido</div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap gap-3 border-t border-slate-100 pt-3 text-[11px] text-slate-600 dark:border-[#22325A] dark:text-slate-300">
            {OPEN_TONES.map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <span className={`h-2.5 w-2.5 rounded-sm ${TONE_STYLE[t].dot}`} />
                {TONE_STYLE[t].label}
              </span>
            ))}
          </div>
        </section>

        {/* 3. Matriz Prioridade × Situação do SLA */}
        <section className={`${CARD} xl:col-span-5`} aria-label="Matriz prioridade por situação de SLA">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Prioridade × Situação do SLA</h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Quanto mais forte a cor, mais chamados na célula
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-separate border-spacing-1 text-center text-xs">
              <thead>
                <tr className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="text-left font-semibold">Prior.</th>
                  {[...OPEN_TONES, 'done' as const].map((t) => (
                    <th key={t} className="px-1 font-semibold leading-tight">
                      {TONE_STYLE[t].label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {byPriority.map((b) => (
                  <tr key={b.priority}>
                    <td className={`text-left text-xs font-bold ${PRIORITY_META[b.priority].textClass}`}>
                      {b.priority}
                    </td>
                    {[...OPEN_TONES, 'done' as const].map((t) => {
                      const v = t === 'done' ? b.metClosed : b.counts[t];
                      const alpha = v === 0 ? 0 : 0.15 + 0.7 * (v / matrixMax);
                      return (
                        <td
                          key={t}
                          title={`${b.priority} · ${TONE_STYLE[t].label}: ${v}`}
                          className={`h-10 rounded-md tabular-nums ring-1 ring-inset ring-slate-200/70 dark:ring-[#22325A] ${v === 0 ? 'text-slate-400 dark:text-slate-600' : 'font-semibold text-slate-900 dark:text-white'}`}
                          style={{ backgroundColor: `rgba(${TONE_STYLE[t].cellRgb},${alpha})` }}
                        >
                          {v}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* 4. Fila crítica */}
      <section className={CARD} aria-label="Chamados mais próximos de vencer">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Mais próximos de vencer
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Vencidos primeiro, depois pelo menor tempo restante
            </p>
          </div>
          <div className="inline-flex items-center rounded-lg border border-slate-200 p-0.5 dark:border-[#22325A]">
            {(['all', ...PRIORITIES] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setQueuePriority(p)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                  queuePriority === p
                    ? 'bg-slate-900 text-white dark:bg-white/10'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                {p === 'all' ? 'Todas' : p}
              </button>
            ))}
          </div>
        </div>

        {queue.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">Nenhum chamado em aberto neste filtro.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-[#22325A]">
            {queue.map((r) => {
              const assignee = users.find((u) => u.id === r.ticket.assigneeId);
              return (
                <li key={r.ticket.id}>
                  <button
                    type="button"
                    onClick={() => onSelectTicket(r.ticket.id)}
                    className="grid w-full grid-cols-[1fr_auto] items-center gap-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-white/5 md:grid-cols-[1fr_120px_190px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        <span className="font-semibold">{r.ticket.code}</span>
                        <span className={`font-bold ${PRIORITY_META[r.ticket.priority].textClass}`}>
                          {r.ticket.priority}
                        </span>
                      </div>
                      <div className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                        {r.ticket.title}
                      </div>
                    </div>
                    <div className="hidden items-center gap-1.5 md:flex">
                      <UserAvatar user={assignee} nameFallback="Fila" size="xs" />
                      <span className="truncate text-[11px] text-slate-600 dark:text-slate-300">
                        {assignee ? assignee.name.split(' ')[0] : 'Sem dono'}
                      </span>
                    </div>
                    <SlaThermometerCompact ticket={r.ticket} nowMs={nowMs} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
