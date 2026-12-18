import React, { useMemo, useState } from 'react';
import { MyQueuePanel } from './MyQueuePanel';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Columns3,
  Flame,
  Layers,
  ListFilter,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  Timer,
  X,
} from 'lucide-react';
import { useItsm } from '../context/ItsmContext';
import type { PriorityLevel, Ticket, TicketStatus, TicketType } from '../types/itsm';
import {
  evaluateTicketSla,
  formatSecondsClock,
  formatShortDateBr,
  KANBAN_STAGES,
  TICKET_STATUS_LABELS,
  TICKET_TYPE_LABELS,
} from '../utils/itil';
import { InteractiveDonutChart } from './charts/ItsmCharts';
import {
  analyzeTicketsSla,
  SLA_BUCKET_META,
  TicketSlaByPriorityChart,
  TicketSlaStatusColumnsChart,
  TicketSlaUrgencyTimelineChart,
  type TicketSlaBucket,
} from './charts/TicketSlaCharts';
import { PriorityText, SlaInlineIndicator, StatusText } from './StatusIndicator';
import { UserAvatar } from './UserAvatar';

interface TicketsModuleProps {
  selectedTicketId: string | null;
  onSelectTicket: (id: string) => void;
  onOpenNewTicket: () => void;
  globalSearch: string;
}

type SavedViewId =
  | 'all'
  | 'sla_critical'
  | 'major_incidents'
  | 'unassigned'
  | 'waiting_user';

const KANBAN_TOP_BAR_COLORS: Record<TicketStatus, string> = {
  new: 'bg-sky-500',
  triage: 'bg-indigo-500',
  in_progress: 'bg-blue-600',
  waiting_user: 'bg-amber-500',
  resolved: 'bg-emerald-600',
  closed: 'bg-slate-500',
};

type DeadlineBucket = 'breached' | 'today' | 'upcoming' | 'done';

const DEADLINE_BUCKETS: {
  id: DeadlineBucket;
  label: string;
  barClass: string;
}[] = [
  { id: 'breached', label: 'Atrasados / Violados', barClass: 'bg-red-600' },
  { id: 'today', label: 'Vence em Breve (< 4h)', barClass: 'bg-amber-500' },
  { id: 'upcoming', label: 'No Prazo (> 4h)', barClass: 'bg-sky-500' },
  { id: 'done', label: 'Resolvidos', barClass: 'bg-emerald-600' },
];

export function TicketsModule({
  onSelectTicket,
  onOpenNewTicket,
  globalSearch,
}: TicketsModuleProps) {
  const {
    state,
    activeUser,
    nowMs,
    updateTicket,
    createTicket,
    autoRouteTicket,
    bulkUpdateTickets,
    toggleTicketTask,
  } = useItsm();
  const isRequester = activeUser.role === 'requester';
  const [viewMode, setViewMode] = useState<'kanban' | 'deadlines' | 'list'>(
    'kanban'
  );
  const [savedView, setSavedView] = useState<SavedViewId>('all');
  const [typeFilter, setTypeFilter] = useState<TicketType | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<PriorityLevel | 'all'>(
    'all'
  );
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine' | 'unassigned'>(
    'all'
  );
  const [slaFilter, setSlaFilter] = useState<'all' | TicketSlaBucket>('all');
  const [showSlaCharts, setShowSlaCharts] = useState(true);
  const [slaChartTab, setSlaChartTab] = useState<'status' | 'priority'>('status');
  const [localSearch, setLocalSearch] = useState('');
  const [draggedTicketId, setDraggedTicketId] = useState<string | null>(null);

  // Seleção em lote (Zendesk Bulk Actions)
  const [selectedTicketIds, setSelectedTicketIds] = useState<string[]>([]);
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null);

  // Stage-Gate Pipefy ao tentar resolver com checklist incompleto
  const [stageGateConfirmTicket, setStageGateConfirmTicket] =
    useState<Ticket | null>(null);

  // Adição rápida estilo Bitrix24 dentro da coluna Kanban
  const [quickAddStage, setQuickAddStage] = useState<TicketStatus | null>(null);
  const [quickAddTitle, setQuickAddTitle] = useState('');

  const combinedQuery = (localSearch || globalSearch).trim().toLowerCase();

  const clientScopedTickets = useMemo(() => {
    return state.tickets.filter((t) => {
      if (t.mergedIntoTicketId && savedView !== 'all') return false;
      if (
        state.activeClientFilter !== 'all' &&
        t.clientId !== state.activeClientFilter
      ) {
        return false;
      }
      return true;
    });
  }, [state.tickets, state.activeClientFilter, savedView]);

  // Contadores das Vistas Inteligentes Zendesk
  const savedViewCounts = useMemo(() => {
    let slaCritical = 0;
    let major = 0;
    let unassigned = 0;
    let waiting = 0;

    for (const t of clientScopedTickets) {
      const isClosed = t.status === 'resolved' || t.status === 'closed';
      if (t.isMajorIncident || (t.priority === 'P1' && !isClosed)) major += 1;
      if (!isClosed && !t.assigneeId) unassigned += 1;
      if (t.status === 'waiting_user') waiting += 1;
      if (!isClosed) {
        const resSla = evaluateTicketSla(
          t.createdAt,
          t.slaResolutionDueAt,
          t.resolvedAt,
          nowMs,
          {
            slaPausedAt: t.slaPausedAt,
            slaPausedSeconds: t.slaPausedSeconds,
            isPaused: false,
          }
        );
        if (resSla.state === 'at_risk' || resSla.state === 'breached') {
          slaCritical += 1;
        }
      }
    }

    return {
      all: clientScopedTickets.length,
      sla_critical: slaCritical,
      major_incidents: major,
      unassigned,
      waiting_user: waiting,
    };
  }, [clientScopedTickets, nowMs]);

  const baseFilteredTickets = useMemo(() => {
    return clientScopedTickets.filter((t) => {
      if (savedView === 'sla_critical') {
        if (t.status === 'resolved' || t.status === 'closed') return false;
        const sla = evaluateTicketSla(
          t.createdAt,
          t.slaResolutionDueAt,
          t.resolvedAt,
          nowMs,
          {
            slaPausedAt: t.slaPausedAt,
            slaPausedSeconds: t.slaPausedSeconds,
            isPaused: t.status === 'waiting_user',
          }
        );
        if (sla.state !== 'at_risk' && sla.state !== 'breached') return false;
      } else if (savedView === 'major_incidents') {
        const isClosed = t.status === 'resolved' || t.status === 'closed';
        if (!t.isMajorIncident && !(t.priority === 'P1' && !isClosed)) {
          return false;
        }
      } else if (savedView === 'unassigned') {
        if (
          t.assigneeId !== null ||
          t.status === 'resolved' ||
          t.status === 'closed'
        ) {
          return false;
        }
      } else if (savedView === 'waiting_user') {
        if (t.status !== 'waiting_user') return false;
      }

      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (scopeFilter === 'mine') {
        if (isRequester ? t.requesterId !== activeUser.id : t.assigneeId !== activeUser.id) {
          return false;
        }
      }
      if (scopeFilter === 'unassigned' && t.assigneeId !== null) return false;
      if (combinedQuery) {
        const cli = state.clients.find((c) => c.id === t.clientId);
        const haystack =
          `${t.code} ${t.title} ${t.description} ${t.category} ${cli?.name ?? ''} ${cli?.code ?? ''}`.toLowerCase();
        if (!haystack.includes(combinedQuery)) return false;
      }
      return true;
    });
  }, [
    clientScopedTickets,
    savedView,
    nowMs,
    typeFilter,
    priorityFilter,
    scopeFilter,
    isRequester,
    activeUser.id,
    combinedQuery,
    state.clients,
  ]);

  const analyzedSla = useMemo(
    () => analyzeTicketsSla(baseFilteredTickets, nowMs),
    [baseFilteredTickets, nowMs]
  );

  const slaDonutSegments = useMemo(() => {
    const activePool = analyzedSla.filter((a) => !a.isClosed);
    return (['on_track', 'at_risk', 'breached'] as TicketSlaBucket[]).map(
      (bucket) => ({
        id: bucket,
        label: SLA_BUCKET_META[bucket].label,
        value: activePool.filter((a) => a.bucket === bucket).length,
        color: SLA_BUCKET_META[bucket].color,
        gradientTo: SLA_BUCKET_META[bucket].gradientTo,
      })
    );
  }, [analyzedSla]);

  const filteredTickets = useMemo(() => {
    if (slaFilter === 'all') return baseFilteredTickets;
    const allowedIds = new Set(
      analyzedSla
        .filter(
          (a) =>
            a.bucket === slaFilter &&
            (!a.isClosed || slaFilter === 'breached' || slaFilter === 'met')
        )
        .map((a) => a.ticket.id)
    );
    return baseFilteredTickets.filter((t) => allowedIds.has(t.id));
  }, [baseFilteredTickets, analyzedSla, slaFilter]);

  const agents = useMemo(
    () => state.users.filter((u) => u.role !== 'requester'),
    [state.users]
  );

  const toggleSelectTicketId = (ticketId: string) => {
    setSelectedTicketIds((prev) =>
      prev.includes(ticketId)
        ? prev.filter((id) => id !== ticketId)
        : [...prev, ticketId]
    );
  };

  const attemptMoveToStage = (
    ticket: Ticket,
    targetStage: TicketStatus,
    auditDetail: string
  ) => {
    if (ticket.status === targetStage) return;
    if (
      targetStage === 'resolved' &&
      ticket.tasks.some((tsk) => !tsk.done)
    ) {
      setStageGateConfirmTicket(ticket);
      return;
    }
    updateTicket(ticket.id, { status: targetStage }, auditDetail);
  };

  const handleDropToStage = (targetStage: TicketStatus) => {
    if (!draggedTicketId) return;
    const ticket = state.tickets.find((t) => t.id === draggedTicketId);
    if (ticket && ticket.status !== targetStage) {
      attemptMoveToStage(
        ticket,
        targetStage,
        `Movido no Kanban para ${TICKET_STATUS_LABELS[targetStage]}`
      );
    }
    setDraggedTicketId(null);
  };

  const handleBulkAutoRoute = () => {
    let routed = 0;
    for (const id of selectedTicketIds) {
      const res = autoRouteTicket(id);
      if (res) routed += 1;
    }
    setBulkFeedback(
      `${routed} chamado(s) distribuídos via roteamento Omni-Channel (equipe, plantão e menor WIP).`
    );
    setSelectedTicketIds([]);
  };

  const handleQuickAddSubmit = (e: React.FormEvent, stage: TicketStatus) => {
    e.preventDefault();
    if (!quickAddTitle.trim()) return;
    const targetClientId =
      state.activeClientFilter !== 'all'
        ? state.activeClientFilter
        : state.clients[0]?.id;
    const firstClientUser = state.users.find(
      (u) => u.clientId === targetClientId
    );
    const created = createTicket({
      type: typeFilter === 'all' ? 'incident' : typeFilter,
      title: quickAddTitle.trim(),
      description: 'Chamado criado via adição rápida na coluna do Kanban.',
      impact: 'medium',
      urgency: 'medium',
      category: 'Sistemas Corporativos',
      subcategory: 'Triagem Rápida',
      requesterId: firstClientUser?.id ?? activeUser.id,
      clientId: targetClientId,
      channel: 'Portal',
    });
    if (stage !== 'new') {
      updateTicket(created.id, { status: stage });
    }
    setQuickAddTitle('');
    setQuickAddStage(null);
  };

  const getTicketTrackedSeconds = (t: Ticket) => {
    let total = t.timeSpentSeconds;
    if (t.activeTimerStartedAt) {
      total += Math.max(
        0,
        Math.floor(
          (nowMs - new Date(t.activeTimerStartedAt).getTime()) / 1000
        )
      );
    }
    return total;
  };

  const getDeadlineBucket = (t: Ticket): DeadlineBucket => {
    if (t.status === 'resolved' || t.status === 'closed') return 'done';
    const remainingMs = new Date(t.slaResolutionDueAt).getTime() - nowMs;
    if (remainingMs <= 0) return 'breached';
    if (remainingMs <= 4 * 3600_000) return 'today';
    return 'upcoming';
  };

  const renderKanbanCard = (ticket: Ticket, nextStage?: TicketStatus) => {
    const requester = state.users.find((u) => u.id === ticket.requesterId);
    const assignee = state.users.find((u) => u.id === ticket.assigneeId);
    const client = state.clients.find((c) => c.id === ticket.clientId);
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
    const doneTasks = ticket.tasks.filter((tsk) => tsk.done).length;
    const pendingTasks = ticket.tasks.length - doneTasks;
    const trackedSecs = getTicketTrackedSeconds(ticket);
    const isSelected = selectedTicketIds.includes(ticket.id);

    return (
      <div
        key={ticket.id}
        draggable={!isRequester}
        onDragStart={isRequester ? undefined : () => setDraggedTicketId(ticket.id)}
        onClick={() => onSelectTicket(ticket.id)}
        className={`rounded-lg border p-3.5 cursor-pointer transition-colors space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${
          isSelected
            ? 'border-cyan-500 bg-cyan-50/40 dark:bg-cyan-950/20'
            : ticket.isMajorIncident
              ? 'border-rose-300 dark:border-rose-800/80 bg-white dark:bg-slate-950/90 hover:border-rose-500'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/90 hover:border-sky-400 dark:hover:border-sky-500'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            {!isRequester && (
              <input
                type="checkbox"
                checked={isSelected}
                aria-label={`Selecionar ${ticket.code}`}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggleSelectTicketId(ticket.id)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500 cursor-pointer"
              />
            )}
            <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">
              {ticket.code}
            </span>
            {ticket.isMajorIncident && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-bold text-rose-600 dark:text-rose-400">
                <Flame className="w-3 h-3" />
                MAJOR
              </span>
            )}
          </div>
          <PriorityText priority={ticket.priority} />
        </div>

        <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug">
          {ticket.title}
        </div>

        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
          {client ? `${client.name} · ` : ''}
          {TICKET_TYPE_LABELS[ticket.type]} · {ticket.category}
        </div>

        {/* Contadores estilo Bitrix24 + Pipefy Checklist Gate */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          {ticket.tasks.length > 0 && (
            <span
              className={`inline-flex items-center gap-1 ${
                pendingTasks > 0
                  ? 'text-amber-600 dark:text-amber-400 font-medium'
                  : 'text-emerald-600 dark:text-emerald-400 font-medium'
              }`}
              title={
                pendingTasks > 0
                  ? `${pendingTasks} etapa(s) pendente(s) no Stage-Gate`
                  : 'Checklist 100% concluído'
              }
            >
              <CheckSquare className="w-3 h-3" />
              {doneTasks}/{ticket.tasks.length}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <MessageSquare className="w-3 h-3" />
            {ticket.comments.length}
          </span>
          {(trackedSecs > 0 || ticket.activeTimerStartedAt) && (
            <span
              className={`inline-flex items-center gap-1 font-mono ${
                ticket.activeTimerStartedAt
                  ? 'text-sky-600 dark:text-sky-400 font-semibold'
                  : ''
              }`}
            >
              <Timer className="w-3 h-3" />
              {formatSecondsClock(trackedSecs)}
            </span>
          )}
          {(ticket.linkedChildTicketIds?.length ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-mono">
              <Layers className="w-3 h-3" />
              +{ticket.linkedChildTicketIds!.length} filhos
            </span>
          )}
        </div>

        {/* Solicitante -> Responsável */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <UserAvatar user={requester} nameFallback="Sol" size="xs" />
            <ArrowRight className="w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0" />
            <UserAvatar user={assignee} nameFallback="Fila" size="xs" />
            <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate ml-0.5">
              {assignee
                ? assignee.name.split(' ')[0]
                : isRequester
                  ? 'Em triagem'
                  : 'Sem dono'}
            </span>
          </div>

          {!isRequester && nextStage && (
            <button
              type="button"
              title={`Avançar para ${TICKET_STATUS_LABELS[nextStage]}`}
              onClick={(e) => {
                e.stopPropagation();
                attemptMoveToStage(
                  ticket,
                  nextStage,
                  `Avançado no Kanban para ${TICKET_STATUS_LABELS[nextStage]}`
                );
              }}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-sky-600 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/50 shrink-0"
            >
              Avançar
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="pt-0.5">
          <SlaInlineIndicator sla={sla} />
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {!isRequester && (
        <MyQueuePanel
          tickets={clientScopedTickets}
          user={activeUser}
          nowMs={nowMs}
          onSelectTicket={onSelectTicket}
          onShowMine={() => {
            setSavedView('all');
            setScopeFilter('mine');
          }}
          onShowUnassigned={() => {
            setSavedView('all');
            setScopeFilter('unassigned');
          }}
        />
      )}

      {/* Vistas Inteligentes Zendesk */}
      <div
        role="tablist"
        aria-label="Vistas inteligentes da fila"
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3"
      >
        {(
          [
            { id: 'all', label: 'Toda a Fila', count: savedViewCounts.all },
            {
              id: 'sla_critical',
              label: 'SLA em Risco / Violado',
              count: savedViewCounts.sla_critical,
              accent: 'text-rose-600 dark:text-rose-400',
            },
            {
              id: 'major_incidents',
              label: 'Major Incidents & P1',
              count: savedViewCounts.major_incidents,
              accent: 'text-amber-600 dark:text-amber-400',
            },
            {
              id: 'unassigned',
              label: 'Sem Responsável',
              count: savedViewCounts.unassigned,
            },
            {
              id: 'waiting_user',
              label: 'Aguardando Usuário',
              count: savedViewCounts.waiting_user,
            },
          ] as Array<{
            id: SavedViewId;
            label: string;
            count: number;
            accent?: string;
          }>
        ).filter((view) => !(isRequester && view.id === 'unassigned')).map((view) => {
          const active = savedView === view.id;
          return (
            <button
              key={view.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSavedView(view.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 text-white dark:bg-sky-600 dark:text-white font-semibold'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <span>{view.label}</span>
              <span
                className={`font-mono text-[11px] tabular-nums font-bold ${
                  active ? 'text-cyan-200' : view.accent ?? 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {view.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Barra de Ferramentas e Visualizações */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Alternador Kanban / Prazo / Lista */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'kanban'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              Kanban
            </button>
            <button
              type="button"
              onClick={() => setViewMode('deadlines')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'deadlines'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Prazo (SLA)
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'list'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              Lista
            </button>
          </div>

          {/* Tipo ITIL */}
          <div
            role="tablist"
            aria-label="Filtrar por tipo ITIL"
            className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            {(
              [
                { id: 'all', label: 'Todos' },
                { id: 'incident', label: 'Incidentes' },
                { id: 'request', label: 'Requisições' },
                { id: 'problem', label: 'Problemas' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Escopo */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'all', label: isRequester ? 'Empresa' : 'Toda Fila' },
                { id: 'mine', label: 'Meus' },
                { id: 'unassigned', label: 'Sem Dono' },
              ] as const
            )
              .filter((sc) => !(isRequester && sc.id === 'unassigned'))
              .map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => setScopeFilter(sc.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  scopeFilter === sc.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isRequester && (
            <button
              type="button"
              onClick={onOpenNewTicket}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Chamado
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSlaCharts((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showSlaCharts
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Gráficos SLA
          </button>

          {slaFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setSlaFilter('all')}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              {SLA_BUCKET_META[slaFilter].label}
            </button>
          )}

          <select
            aria-label="Filtrar por prioridade"
            value={priorityFilter}
            onChange={(e) =>
              setPriorityFilter(e.target.value as PriorityLevel | 'all')
            }
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-sky-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
          >
            <option value="all">Todas Prioridades</option>
            <option value="P1">P1 Crítica</option>
            <option value="P2">P2 Alta</option>
            <option value="P3">P3 Média</option>
            <option value="P4">P4 Baixa</option>
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Filtrar chamados..."
              className="w-44 sm:w-52 rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* Barra de Ações em Lote (Zendesk + Salesforce Omni-Channel) */}
      {!isRequester && selectedTicketIds.length > 0 && (
        <div className="rounded-xl border border-cyan-500/40 bg-cyan-50/70 dark:bg-cyan-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono font-bold tabular-nums text-cyan-800 dark:text-cyan-300">
              {selectedTicketIds.length} selecionado(s)
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              · Ações em lote na fila
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBulkAutoRoute}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-cyan-700 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-Distribuir Omni-Channel
            </button>

            <select
              aria-label="Atribuir analista em lote"
              defaultValue=""
              onChange={(e) => {
                if (!e.target.value) return;
                const count = bulkUpdateTickets(
                  selectedTicketIds,
                  { assigneeId: e.target.value },
                  'Analista atribuído em ação em lote'
                );
                setBulkFeedback(`${count} chamado(s) atribuídos ao analista selecionado.`);
                setSelectedTicketIds([]);
                e.target.value = '';
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="" disabled>
                Atribuir analista...
              </option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Alterar estágio em lote"
              defaultValue=""
              onChange={(e) => {
                if (!e.target.value) return;
                const st = e.target.value as TicketStatus;
                const count = bulkUpdateTickets(
                  selectedTicketIds,
                  { status: st },
                  `Estágio alterado em lote para ${TICKET_STATUS_LABELS[st]}`
                );
                setBulkFeedback(
                  `${count} chamado(s) movidos para ${TICKET_STATUS_LABELS[st]}.`
                );
                setSelectedTicketIds([]);
                e.target.value = '';
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="" disabled>
                Mover estágio...
              </option>
              {(Object.keys(TICKET_STATUS_LABELS) as TicketStatus[]).map((st) => (
                <option key={st} value={st}>
                  {TICKET_STATUS_LABELS[st]}
                </option>
              ))}
            </select>

            <select
              aria-label="Alterar prioridade em lote"
              defaultValue=""
              onChange={(e) => {
                if (!e.target.value) return;
                const pr = e.target.value as PriorityLevel;
                const count = bulkUpdateTickets(
                  selectedTicketIds,
                  { priority: pr },
                  `Prioridade alterada em lote para ${pr}`
                );
                setBulkFeedback(`${count} chamado(s) atualizados para ${pr}.`);
                setSelectedTicketIds([]);
                e.target.value = '';
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="" disabled>
                Prioridade...
              </option>
              <option value="P1">P1 Crítica</option>
              <option value="P2">P2 Alta</option>
              <option value="P3">P3 Média</option>
              <option value="P4">P4 Baixa</option>
            </select>

            <button
              type="button"
              onClick={() => setSelectedTicketIds([])}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50"
            >
              <X className="w-3.5 h-3.5" />
              Limpar
            </button>
          </div>
        </div>
      )}

      {bulkFeedback && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-800 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{bulkFeedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setBulkFeedback(null)}
            className="text-emerald-700 dark:text-emerald-300 hover:underline font-medium"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Stage-Gate Pipefy (Checklist pendente ao tentar resolver no Kanban) */}
      {!isRequester && stageGateConfirmTicket && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                Stage-Gate Pipefy · {stageGateConfirmTicket.code} possui etapas pendentes no checklist
              </div>
              <div className="text-amber-800 dark:text-amber-300 mt-0.5">
                {stageGateConfirmTicket.tasks.filter((t) => !t.done).length} de{' '}
                {stageGateConfirmTicket.tasks.length} tarefas operacionais ainda não foram concluídas.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                for (const tsk of stageGateConfirmTicket.tasks) {
                  if (!tsk.done) {
                    toggleTicketTask(stageGateConfirmTicket.id, tsk.id);
                  }
                }
                updateTicket(
                  stageGateConfirmTicket.id,
                  { status: 'resolved' },
                  'Checklist concluído via Stage-Gate e chamado resolvido'
                );
                setStageGateConfirmTicket(null);
              }}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              Concluir Checklist e Resolver
            </button>
            <button
              type="button"
              onClick={() => {
                updateTicket(
                  stageGateConfirmTicket.id,
                  { status: 'resolved' },
                  'Resolvido com exceção de Stage-Gate no Kanban'
                );
                setStageGateConfirmTicket(null);
              }}
              className="rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 whitespace-nowrap"
            >
              Resolver Assim Mesmo
            </button>
            <button
              type="button"
              onClick={() => setStageGateConfirmTicket(null)}
              className="text-xs text-slate-600 dark:text-slate-300 px-2 py-1"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Painel de Gráficos de SLA: No Prazo · Perto de Vencer · SLA Estourado */}
      {showSlaCharts && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-4 luminous-card luminous-slate p-4 flex flex-col justify-between">
            <div className="mb-2 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Saúde de SLA dos Chamados
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  No prazo, perto de vencer e estourados (clique para filtrar)
                </p>
              </div>
              {slaFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSlaFilter('all')}
                  className="text-[11px] font-semibold text-cyan-600 dark:text-cyan-400 hover:underline whitespace-nowrap"
                >
                  Limpar
                </button>
              )}
            </div>
            <InteractiveDonutChart
              segments={slaDonutSegments}
              centerLabel="Ativos SLA"
              selectedId={slaFilter === 'all' ? null : slaFilter}
              onSelectSegment={(id) =>
                setSlaFilter((prev) =>
                  prev === id ? 'all' : (id as TicketSlaBucket)
                )
              }
            />
          </div>

          <div className="lg:col-span-4 luminous-card luminous-slate p-4 flex flex-col justify-between">
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Prazo, Alerta &amp; Estouro
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Comparativo por faixa de SLA ou prioridade
                </p>
              </div>
              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-[#2B3820] bg-slate-50 dark:bg-[#10160A] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSlaChartTab('status')}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    slaChartTab === 'status'
                      ? 'bg-[#7FA22B] text-white'
                      : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  Faixas
                </button>
                <button
                  type="button"
                  onClick={() => setSlaChartTab('priority')}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    slaChartTab === 'priority'
                      ? 'bg-[#7FA22B] text-white'
                      : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  Prioridade
                </button>
              </div>
            </div>

            {slaChartTab === 'status' ? (
              <TicketSlaStatusColumnsChart
                analyzed={analyzedSla}
                selectedBucket={slaFilter === 'all' ? null : slaFilter}
                onSelectBucket={(bucket) =>
                  setSlaFilter((prev) => (prev === bucket ? 'all' : bucket))
                }
              />
            ) : (
              <TicketSlaByPriorityChart
                analyzed={analyzedSla}
                selectedPriority={
                  priorityFilter === 'all' ? null : priorityFilter
                }
                onSelectPriority={(p) =>
                  setPriorityFilter((prev) => (prev === p ? 'all' : p))
                }
              />
            )}
          </div>

          <div className="lg:col-span-4 luminous-card luminous-slate p-4 flex flex-col justify-between">
            <div className="mb-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Régua de Vencimento de SLA
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Percentual consumido e tempo restante por chamado
              </p>
            </div>
            <TicketSlaUrgencyTimelineChart
              analyzed={analyzedSla}
              clients={state.clients}
              users={state.users}
              onSelectTicket={onSelectTicket}
            />
          </div>
        </div>
      )}

      {/* Estado Vazio */}
      {filteredTickets.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
          <ListFilter className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Nenhum chamado encontrado para os filtros aplicados
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Ajuste os critérios de tipo, prioridade ou busca, ou registre um novo atendimento na fila.
          </p>
          <button
            type="button"
            onClick={onOpenNewTicket}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
          >
            <Plus className="w-3.5 h-3.5" />
            Novo Chamado
          </button>
        </div>
      ) : viewMode === 'kanban' ? (
        /* Visão Kanban Bitrix24 com Barra Superior Colorida e Adição Rápida Inline */
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3.5 items-start">
          {KANBAN_STAGES.map((stage, stageIdx) => {
            const stageTickets = filteredTickets.filter(
              (t) => t.status === stage
            );
            const nextStage = KANBAN_STAGES[stageIdx + 1];

            return (
              <div
                key={stage}
                onDragOver={isRequester ? undefined : (e) => e.preventDefault()}
                onDrop={isRequester ? undefined : () => handleDropToStage(stage)}
                className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/90 overflow-hidden flex flex-col min-h-[460px]"
              >
                {/* Faixa superior colorida estilo Bitrix24 */}
                <div className={`h-1.5 w-full ${KANBAN_TOP_BAR_COLORS[stage]}`} />

                <div className="p-3 space-y-3 flex-1 flex flex-col">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {TICKET_STATUS_LABELS[stage]}
                    </span>
                    <span className="text-xs font-mono tabular-nums font-semibold text-slate-500 dark:text-slate-400">
                      {stageTickets.length}
                    </span>
                  </div>

                  {/* Botão + Adição Rápida estilo Bitrix24 (apenas equipe técnica) */}
                  {!isRequester &&
                    (quickAddStage === stage ? (
                      <form
                        onSubmit={(e) => handleQuickAddSubmit(e, stage)}
                        className="rounded-lg border border-sky-300 bg-white dark:border-sky-700 dark:bg-slate-900 p-2.5 space-y-2"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={quickAddTitle}
                          onChange={(e) => setQuickAddTitle(e.target.value)}
                          placeholder="Título do chamado..."
                          className="w-full text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none bg-transparent dark:text-slate-100"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setQuickAddStage(null);
                              setQuickAddTitle('');
                            }}
                            className="px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700"
                          >
                            Adicionar
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setQuickAddStage(stage);
                          setQuickAddTitle('');
                        }}
                        className="w-full flex items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 py-1.5 text-xs font-medium text-slate-500 hover:border-sky-400 hover:text-sky-700 hover:bg-white/70 dark:text-slate-400 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Adicionar rápido
                      </button>
                    ))}

                  <div className="space-y-2.5 flex-1">
                    {stageTickets.map((ticket) =>
                      renderKanbanCard(ticket, nextStage)
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : viewMode === 'deadlines' ? (
        /* Visão "Prazo" (Bitrix24 Deadlines View agrupada por urgência de SLA) */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {DEADLINE_BUCKETS.map((bucket) => {
            const bucketTickets = filteredTickets.filter(
              (t) => getDeadlineBucket(t) === bucket.id
            );

            return (
              <div
                key={bucket.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/90 overflow-hidden min-h-[420px] flex flex-col"
              >
                <div className={`h-1.5 w-full ${bucket.barClass}`} />
                <div className="p-3 space-y-3 flex-1">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {bucket.label}
                    </span>
                    <span className="text-xs font-mono tabular-nums font-semibold text-slate-500 dark:text-slate-400">
                      {bucketTickets.length}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {bucketTickets.map((ticket) => renderKanbanCard(ticket))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Visão Tabela Densa com Seleção em Lote */
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {!isRequester && (
                    <th className="py-3 pl-4 pr-2 w-8">
                      <input
                        type="checkbox"
                        aria-label="Selecionar todos os chamados visíveis"
                        checked={
                          filteredTickets.length > 0 &&
                          filteredTickets.every((t) =>
                            selectedTicketIds.includes(t.id)
                          )
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedTicketIds(filteredTickets.map((t) => t.id));
                          } else {
                            setSelectedTicketIds([]);
                          }
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                      />
                    </th>
                  )}
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Chamado e Categoria</th>
                  <th className="py-3 px-4">Solicitante</th>
                  <th className="py-3 px-4">Prioridade</th>
                  <th className="py-3 px-4">Estágio</th>
                  <th className="py-3 px-4">Tempo</th>
                  <th className="py-3 px-4 text-right">SLA Resolução</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredTickets.map((ticket) => {
                  const requester = state.users.find(
                    (u) => u.id === ticket.requesterId
                  );
                  const client = state.clients.find(
                    (c) => c.id === ticket.clientId
                  );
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
                  const tracked = getTicketTrackedSeconds(ticket);
                  const isSelected = selectedTicketIds.includes(ticket.id);

                  return (
                    <tr
                      key={ticket.id}
                      onClick={() => onSelectTicket(ticket.id)}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors ${
                        isSelected ? 'bg-cyan-50/40 dark:bg-cyan-950/20' : ''
                      }`}
                    >
                      {!isRequester && (
                        <td
                          className="py-3 pl-4 pr-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            aria-label={`Selecionar ${ticket.code}`}
                            onChange={() => toggleSelectTicketId(ticket.id)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                          />
                        </td>
                      )}
                      <td className="py-3 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                        <div>{ticket.code}</div>
                        {ticket.isMajorIncident && (
                          <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                            MAJOR
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-md">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {ticket.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {client ? `${client.name} · ` : ''}
                          {TICKET_TYPE_LABELS[ticket.type]} · {ticket.category} ·{' '}
                          {formatShortDateBr(ticket.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <UserAvatar user={requester} size="xs" />
                          <span className="text-slate-700 dark:text-slate-300">
                            {requester?.name.split(' ').slice(0, 2).join(' ')}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <PriorityText priority={ticket.priority} />
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={ticket.status} />
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatSecondsClock(tracked)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <SlaInlineIndicator sla={sla} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
