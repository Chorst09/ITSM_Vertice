import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, PauseCircle, Thermometer } from 'lucide-react';
import type { Ticket } from '../types/itsm';
import { evaluateTicketSla, formatDateTimeBr, type SlaStatusInfo } from '../utils/itil';

/**
 * Termômetro de SLA: verde (no prazo), laranja (perto de vencer) e vermelho (vencido).
 * Usa as mesmas regras de `evaluateTicketSla` (≥ 75% consumido ou ≤ 45 min = perto de vencer).
 */

export type SlaTone = 'green' | 'orange' | 'red' | 'paused' | 'done';

export const SLA_TONE_META: Record<
  SlaTone,
  {
    label: string;
    fill: string;
    bulb: string;
    text: string;
    chip: string;
    border: string;
    Icon: typeof Clock;
  }
> = {
  green: {
    label: 'No prazo',
    fill: 'bg-gradient-to-r from-green-500 to-green-400',
    bulb: 'bg-green-500',
    text: 'text-green-700 dark:text-green-300',
    chip: 'bg-green-50 text-green-700 ring-green-200 dark:bg-green-500/10 dark:text-green-300 dark:ring-green-500/30',
    border: 'border-l-green-500',
    Icon: Clock,
  },
  orange: {
    label: 'Perto de vencer',
    fill: 'bg-gradient-to-r from-green-500 via-amber-400 to-orange-500',
    bulb: 'bg-orange-500',
    text: 'text-orange-700 dark:text-orange-300',
    chip: 'bg-orange-50 text-orange-700 ring-orange-200 dark:bg-orange-500/10 dark:text-orange-300 dark:ring-orange-500/30',
    border: 'border-l-orange-500',
    Icon: AlertTriangle,
  },
  red: {
    label: 'Vencido',
    fill: 'bg-gradient-to-r from-orange-500 via-red-500 to-red-600',
    bulb: 'bg-red-600',
    text: 'text-red-700 dark:text-red-300',
    chip: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30',
    border: 'border-l-red-600',
    Icon: AlertTriangle,
  },
  paused: {
    label: 'Pausado',
    fill: 'bg-slate-400 dark:bg-slate-500',
    bulb: 'bg-slate-400 dark:bg-slate-500',
    text: 'text-slate-600 dark:text-slate-300',
    chip: 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-500/10 dark:text-slate-300 dark:ring-slate-500/30',
    border: 'border-l-slate-400',
    Icon: PauseCircle,
  },
  done: {
    label: 'Cumprido',
    fill: 'bg-green-500/70',
    bulb: 'bg-green-500',
    text: 'text-green-700 dark:text-green-300',
    chip: 'bg-green-50 text-green-700 ring-green-200 dark:bg-green-500/10 dark:text-green-300 dark:ring-green-500/30',
    border: 'border-l-green-500',
    Icon: CheckCircle2,
  },
};

export function slaToneOf(sla: SlaStatusInfo): SlaTone {
  switch (sla.state) {
    case 'on_track':
      return 'green';
    case 'at_risk':
      return 'orange';
    case 'breached':
      return 'red';
    case 'paused':
      return 'paused';
    default:
      return 'done';
  }
}

export interface TicketSlaSnapshot {
  resolution: SlaStatusInfo;
  response: SlaStatusInfo | null;
  tone: SlaTone;
  /** Tom mais grave entre resposta pendente e resolução. */
  worstTone: SlaTone;
}

const TONE_SEVERITY: Record<SlaTone, number> = {
  done: 0,
  paused: 1,
  green: 2,
  orange: 3,
  red: 4,
};

export function getTicketSlaSnapshot(ticket: Ticket, nowMs: number): TicketSlaSnapshot {
  const isPaused = ticket.status === 'waiting_user';
  const resolution = evaluateTicketSla(
    ticket.createdAt,
    ticket.slaResolutionDueAt,
    ticket.resolvedAt,
    nowMs,
    {
      slaPausedAt: ticket.slaPausedAt,
      slaPausedSeconds: ticket.slaPausedSeconds,
      isPaused,
    }
  );
  const isClosed = ticket.status === 'resolved' || ticket.status === 'closed';
  const response =
    !isClosed && !ticket.firstRespondedAt && ticket.slaResponseDueAt
      ? evaluateTicketSla(ticket.createdAt, ticket.slaResponseDueAt, null, nowMs, {
          slaPausedAt: ticket.slaPausedAt,
          slaPausedSeconds: ticket.slaPausedSeconds,
          isPaused,
        })
      : null;
  const tone = slaToneOf(resolution);
  const responseTone = response ? slaToneOf(response) : 'done';
  const worstTone =
    TONE_SEVERITY[responseTone] > TONE_SEVERITY[tone] ? responseTone : tone;
  return { resolution, response, tone, worstTone };
}

function effectiveDueIso(dueIso: string, sla: SlaStatusInfo): string {
  return new Date(new Date(dueIso).getTime() + sla.pausedMinutes * 60_000).toISOString();
}

/** Barra-termômetro: bulbo à esquerda, faixas 0–75% (verde), 75–100% (laranja) e marcação de vencimento. */
export function SlaThermometerBar({
  sla,
  size = 'md',
}: {
  sla: SlaStatusInfo;
  size?: 'sm' | 'md' | 'lg';
}) {
  const tone = slaToneOf(sla);
  const meta = SLA_TONE_META[tone];
  const pct = tone === 'red' ? 100 : Math.max(4, Math.min(100, sla.percentElapsed));
  const trackH = size === 'lg' ? 'h-3.5' : size === 'sm' ? 'h-2' : 'h-2.5';
  const bulb = size === 'lg' ? 'h-6 w-6' : size === 'sm' ? 'h-3.5 w-3.5' : 'h-4.5 w-4.5';

  return (
    <div
      className="flex items-center gap-0"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, sla.percentElapsed)}
      aria-label={`SLA ${meta.label}: ${sla.percentElapsed}% do prazo consumido`}
    >
      <span
        className={`relative z-10 shrink-0 rounded-full ring-2 ring-white dark:ring-slate-900 ${bulb} ${meta.bulb} ${
          tone === 'red' ? 'animate-pulse' : ''
        }`}
      />
      <div
        className={`relative -ml-1.5 flex-1 overflow-hidden rounded-r-full ${trackH} bg-slate-100 dark:bg-slate-800`}
      >
        {/* zonas do termômetro */}
        <div className="absolute inset-y-0 left-0 w-[75%] bg-green-500/10" />
        <div className="absolute inset-y-0 left-[75%] right-0 bg-orange-500/15" />
        <div
          className={`absolute inset-y-0 left-0 rounded-r-full transition-[width] duration-700 ${meta.fill}`}
          style={{ width: `${pct}%` }}
        />
        {/* marcadores 50% e 75% */}
        <div className="absolute inset-y-0 left-1/2 w-px bg-white/70 dark:bg-slate-900/70" />
        <div className="absolute inset-y-0 left-[75%] w-0.5 bg-white dark:bg-slate-900" />
      </div>
    </div>
  );
}

export function SlaToneChip({ tone, className = '' }: { tone: SlaTone; className?: string }) {
  const meta = SLA_TONE_META[tone];
  const Icon = meta.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ring-1 ring-inset whitespace-nowrap ${meta.chip} ${className}`}
    >
      <Icon className="h-3 w-3" />
      {meta.label}
    </span>
  );
}

function remainingLabel(sla: SlaStatusInfo, tone: SlaTone): string {
  if (sla.remainingText.startsWith('+')) return sla.remainingText.replace(' atraso', ''); // concluído em atraso
  if (tone === 'red') return `${sla.remainingText.replace(/^-/, '')} vencido`;
  return sla.remainingText.replace(' (Pausado)', '');
}

function shortDue(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(iso))
    .replace(',', '');
}

/** Bloco completo para o card do chamado (Kanban). */
export function SlaThermometerCard({ ticket, nowMs }: { ticket: Ticket; nowMs: number }) {
  const { resolution, response, tone } = getTicketSlaSnapshot(ticket, nowMs);
  const meta = SLA_TONE_META[tone];
  const dueIso = effectiveDueIso(ticket.slaResolutionDueAt, resolution);

  return (
    <div
      className={`rounded-md border border-slate-200 dark:border-slate-800 border-l-4 ${meta.border} bg-slate-50/70 dark:bg-slate-900/60 px-2.5 py-2 space-y-1.5`}
      title={`SLA de resolução vence em ${formatDateTimeBr(dueIso)}`}
    >
      <div className="flex items-center justify-between gap-2">
        <SlaToneChip tone={tone} />
        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
          <Thermometer className="h-3 w-3" />
          {Math.min(100, resolution.percentElapsed)}%
        </span>
      </div>
      <SlaThermometerBar sla={resolution} />
      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
        <span className={`font-mono font-bold truncate ${meta.text}`}>{remainingLabel(resolution, tone)}</span>
        <span className="shrink-0 whitespace-nowrap text-[10px] text-slate-500 dark:text-slate-400">
          {shortDue(dueIso)}
        </span>
      </div>
      {response && (
        <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 dark:border-slate-800 pt-1 text-[10px]">
          <span className="text-slate-500 dark:text-slate-400">1ª resposta</span>
          <span className={`font-mono font-semibold ${SLA_TONE_META[slaToneOf(response)].text}`}>
            {slaToneOf(response) === 'red'
              ? `vencida há ${response.remainingText.replace(/^-/, '')}`
              : response.remainingText}
          </span>
        </div>
      )}
    </div>
  );
}

/** Versão compacta para linhas de tabela/lista. */
export function SlaThermometerCompact({ ticket, nowMs }: { ticket: Ticket; nowMs: number }) {
  const { resolution, tone } = getTicketSlaSnapshot(ticket, nowMs);
  const meta = SLA_TONE_META[tone];
  return (
    <div className="min-w-[104px] space-y-1">
      <SlaThermometerBar sla={resolution} size="sm" />
      <div className={`flex items-center gap-1 text-[11px] font-mono font-semibold tabular-nums ${meta.text}`}>
        <meta.Icon className="h-3 w-3" />
        {remainingLabel(resolution, tone).replace(' vencido', '')}
      </div>
    </div>
  );
}
