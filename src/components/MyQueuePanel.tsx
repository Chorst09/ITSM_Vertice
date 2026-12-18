import React, { useMemo } from 'react';
import { AlarmClock, AlertOctagon, ChevronRight, Hourglass, Inbox, UserPlus } from 'lucide-react';
import type { Ticket, UserProfile } from '../types/itsm';
import { formatDurationMs } from '../utils/itil';

interface MyQueuePanelProps {
  tickets: Ticket[];
  user: UserProfile;
  nowMs: number;
  onSelectTicket: (id: string) => void;
  onShowMine: () => void;
  onShowUnassigned: () => void;
}

const OPEN_STATUSES = new Set<Ticket['status']>(['new', 'triage', 'in_progress', 'waiting_user']);

/**
 * "Minha fila": resposta direta para o técnico sobre o que fazer agora.
 * Mostra os chamados atribuídos ao usuário, o que vence hoje, o que já
 * estourou e o que está sem responsável na equipe dele.
 */
export function MyQueuePanel({
  tickets,
  user,
  nowMs,
  onSelectTicket,
  onShowMine,
  onShowUnassigned,
}: MyQueuePanelProps) {
  const data = useMemo(() => {
    const endOfDay = new Date(nowMs);
    endOfDay.setHours(23, 59, 59, 999);
    const open = tickets.filter((t) => OPEN_STATUSES.has(t.status) && !t.mergedIntoTicketId);
    const mine = open
      .filter((t) => t.assigneeId === user.id)
      .map((t) => {
        const due = new Date(t.slaResolutionDueAt).getTime();
        const paused = Boolean(t.slaPausedAt) || t.status === 'waiting_user';
        return { ticket: t, due, paused };
      })
      .sort((a, b) => a.due - b.due);
    const overdue = mine.filter((m) => !m.paused && m.due < nowMs);
    const dueToday = mine.filter((m) => !m.paused && m.due >= nowMs && m.due <= endOfDay.getTime());
    const waiting = mine.filter((m) => m.ticket.status === 'waiting_user');
    const unassignedInMyGroup = open.filter(
      (t) => !t.assigneeId && (!user.groupId || t.groupId === user.groupId)
    );
    return { mine, overdue, dueToday, waiting, unassignedInMyGroup };
  }, [tickets, user.id, user.groupId, nowMs]);

  const stats = [
    { key: 'mine', label: 'Atribuídos a mim', value: data.mine.length, icon: Inbox, tone: 'neutral', onClick: onShowMine },
    { key: 'overdue', label: 'SLA estourado', value: data.overdue.length, icon: AlertOctagon, tone: 'critical', onClick: onShowMine },
    { key: 'today', label: 'Vencem hoje', value: data.dueToday.length, icon: AlarmClock, tone: 'warning', onClick: onShowMine },
    {
      key: 'unassigned',
      label: user.groupId ? 'Sem responsável na equipe' : 'Sem responsável',
      value: data.unassignedInMyGroup.length,
      icon: UserPlus,
      tone: 'neutral',
      onClick: onShowUnassigned,
    },
  ] as const;

  return (
    <section
      aria-label="Minha fila"
      className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-[#2B3820] dark:bg-[#141C0E]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">Minha fila</h2>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {data.waiting.length > 0
            ? `${data.waiting.length} aguardando retorno do usuário (SLA pausado)`
            : 'Ordenada pelo prazo de resolução'}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => {
          const Icon = s.icon;
          const hot = s.value > 0;
          const tone = !hot
            ? 'text-slate-400 dark:text-slate-500'
            : s.tone === 'critical'
              ? 'text-rose-600 dark:text-rose-400'
              : s.tone === 'warning'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-600 dark:text-slate-300';
          return (
            <button
              key={s.key}
              type="button"
              onClick={s.onClick}
              className="flex items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-3 text-left transition-colors hover:border-slate-300 dark:border-[#2B3820] dark:hover:border-slate-600"
            >
              <Icon className={`h-4 w-4 shrink-0 ${tone}`} />
              <span className="min-w-0">
                <span className="block font-display text-xl font-semibold leading-none tabular-nums text-slate-900 dark:text-white">
                  {s.value}
                </span>
                <span className="mt-1 block truncate text-[11px] text-slate-500 dark:text-slate-400">{s.label}</span>
              </span>
            </button>
          );
        })}
      </div>

      {data.mine.length > 0 ? (
        <ul className="mt-4 divide-y divide-slate-100 dark:divide-white/5">
          {data.mine.slice(0, 5).map(({ ticket, due, paused }) => {
            const late = !paused && due < nowMs;
            return (
              <li key={ticket.id}>
                <button
                  type="button"
                  onClick={() => onSelectTicket(ticket.id)}
                  className="group flex w-full items-center gap-3 py-2.5 text-left"
                >
                  <span className="w-28 shrink-0 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {ticket.code}
                  </span>
                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-white/5 dark:text-slate-300">
                    {ticket.priority}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-slate-800 group-hover:text-slate-950 dark:text-slate-200 dark:group-hover:text-white">
                    {ticket.title}
                  </span>
                  <span
                    className={`hidden shrink-0 items-center gap-1 text-[11px] tabular-nums sm:inline-flex ${
                      paused
                        ? 'text-slate-500 dark:text-slate-400'
                        : late
                          ? 'font-semibold text-rose-600 dark:text-rose-400'
                          : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Hourglass className="h-3 w-3" aria-hidden="true" />
                    {paused
                      ? 'pausado'
                      : late
                        ? `atrasado ${formatDurationMs(nowMs - due)}`
                        : `vence em ${formatDurationMs(due - nowMs)}`}
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-slate-500 dark:text-slate-600" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500 dark:bg-white/[0.03] dark:text-slate-400">
          Nenhum chamado atribuído a você agora.
          {data.unassignedInMyGroup.length > 0 && ' Há chamados sem responsável aguardando alguém da equipe.'}
        </p>
      )}
    </section>
  );
}
