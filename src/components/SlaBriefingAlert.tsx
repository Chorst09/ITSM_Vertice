import React, { useEffect, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BellRing, CalendarClock, X } from 'lucide-react';
import { useItsm } from '../context/ItsmContext';
import { formatDateTimeBr, PRIORITY_META } from '../utils/itil';
import {
  getTicketSlaSnapshot,
  SLA_TONE_META,
  SlaThermometerBar,
  SlaToneChip,
  slaToneOf,
  type SlaTone,
} from './SlaThermometer';

/* -------------------------------------------------------------------------- */
/* Store mínima (sem provider) para disparar o alerta de SLA de qualquer tela */
/* -------------------------------------------------------------------------- */

type BriefingReason = 'assumed' | 'started' | 'moved';

interface BriefingState {
  ticketId: string;
  reason: BriefingReason;
  at: number;
}

let current: BriefingState | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

/** Mostra ao atendente o alerta de SLA do chamado que ele acabou de assumir/iniciar. */
export function showSlaBriefing(ticketId: string, reason: BriefingReason) {
  current = { ticketId, reason, at: Date.now() };
  emit();
}

export function dismissSlaBriefing() {
  current = null;
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const REASON_TEXT: Record<BriefingReason, string> = {
  assumed: 'Você assumiu este chamado',
  started: 'Você iniciou o atendimento',
  moved: 'Chamado movido para Em Atendimento',
};

const HEADLINE: Record<SlaTone, string> = {
  green: 'SLA no prazo',
  orange: 'Atenção: SLA perto de vencer',
  red: 'SLA vencido: prioridade máxima',
  paused: 'SLA pausado',
  done: 'SLA cumprido',
};

const HEADER_BG: Record<SlaTone, string> = {
  green: 'from-green-600 to-green-500',
  orange: 'from-orange-600 to-amber-500',
  red: 'from-red-700 to-red-500',
  paused: 'from-slate-600 to-slate-500',
  done: 'from-green-600 to-teal-500',
};

export function SlaBriefingHost() {
  const briefing = useSyncExternalStore(subscribe, () => current, () => null);
  const { state, nowMs } = useItsm();
  const ticket = briefing ? state.tickets.find((t) => t.id === briefing.ticketId) : undefined;

  useEffect(() => {
    if (!briefing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissSlaBriefing();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [briefing]);

  const snapshot = ticket ? getTicketSlaSnapshot(ticket, nowMs) : null;
  const tone = snapshot?.worstTone ?? 'green';

  return (
    <AnimatePresence>
      {briefing && ticket && snapshot && (
        <motion.div
          key={briefing.at}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={dismissSlaBriefing}
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="sla-briefing-title"
            initial={{ y: 16, scale: 0.97 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 8, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className={`bg-gradient-to-r ${HEADER_BG[tone]} px-5 py-4 text-white`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20">
                    <BellRing className={`h-5 w-5 ${tone === 'red' || tone === 'orange' ? 'animate-bounce' : ''}`} />
                  </span>
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wide text-white/80">
                      {REASON_TEXT[briefing.reason]}
                    </div>
                    <h2 id="sla-briefing-title" className="text-base font-bold">
                      {HEADLINE[tone]}
                    </h2>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={dismissSlaBriefing}
                  aria-label="Fechar alerta de SLA"
                  className="rounded-md p-1 text-white/80 hover:bg-white/15 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4 px-5 py-4">
              <div>
                <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <span className="font-semibold">{ticket.code}</span>
                  <span>·</span>
                  <span className={`font-semibold ${PRIORITY_META[ticket.priority].textClass}`}>
                    {PRIORITY_META[ticket.priority].label}
                  </span>
                </div>
                <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2">
                  {ticket.title}
                </div>
              </div>

              {snapshot.response && (
                <SlaBriefingRow
                  title="1ª resposta"
                  sla={snapshot.response}
                  dueIso={ticket.slaResponseDueAt}
                />
              )}
              <SlaBriefingRow
                title="Resolução"
                sla={snapshot.resolution}
                dueIso={ticket.slaResolutionDueAt}
              />

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Verde: no prazo · Laranja: 75% do prazo consumido ou menos de 45 min · Vermelho: vencido.
              </p>

              <button
                type="button"
                autoFocus
                onClick={dismissSlaBriefing}
                className="w-full rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Entendi, seguir com o atendimento
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function SlaBriefingRow({
  title,
  sla,
  dueIso,
}: {
  title: string;
  sla: ReturnType<typeof getTicketSlaSnapshot>['resolution'];
  dueIso: string;
}) {
  const tone = slaToneOf(sla);
  const meta = SLA_TONE_META[tone];
  const effectiveDue = new Date(new Date(dueIso).getTime() + sla.pausedMinutes * 60_000).toISOString();
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">SLA de {title}</span>
        <SlaToneChip tone={tone} />
      </div>
      <SlaThermometerBar sla={sla} size="lg" />
      <div className="flex items-end justify-between gap-2">
        <div className={`font-mono text-lg font-bold tabular-nums ${meta.text}`}>
          {tone === 'red' ? `${sla.remainingText.replace(/^-/, '')} vencido` : sla.remainingText}
        </div>
        <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          <CalendarClock className="h-3.5 w-3.5" />
          {formatDateTimeBr(effectiveDue)}
        </div>
      </div>
    </div>
  );
}
