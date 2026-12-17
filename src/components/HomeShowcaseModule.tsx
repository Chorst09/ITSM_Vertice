import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Building2,
  CheckCircle2,
  Headphones,
  LayoutDashboard,
  Lightbulb,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useItsm } from '../context/ItsmContext';
import type { AppModule, SupportTierModel, Ticket } from '../types/itsm';
import { evaluateTicketSla, PRIORITY_META, TICKET_STATUS_LABELS } from '../utils/itil';
import {
  canAccessModule,
  canEditSupportTierModels,
  getAccessibleClients,
  resolveSupportTierModelsForContext,
} from '../utils/rbac';

const TIER_IMAGE_PRESETS = [
  {
    label: 'Operação Central Service Desk NOC (Esmeralda)',
    src: '/src/assets/images/service_desk_emerald_hero_1797425441674.jpg',
  },
  {
    label: 'Atendimento N1 (Service Desk)',
    src: '/src/assets/images/tier_n1_real_1797097671740.jpg',
  },
  {
    label: 'Especialistas N2 (Infraestrutura)',
    src: '/src/assets/images/tier_n2_real_1797097669691.jpg',
  },
  {
    label: 'Engenharia N3 & CAB',
    src: '/src/assets/images/tier_n3_real_1797097672438.jpg',
  },
  {
    label: 'Operação Central NOC / Service Desk',
    src: '/src/assets/images/service_desk_real_hero_1797097669518.jpg',
  },
];

const TIER_MODULE_OPTIONS: Array<{ value: AppModule; label: string }> = [
  { value: 'tickets', label: 'Chamados & Kanban' },
  { value: 'cmdb', label: 'CMDB & Inventário de Ativos' },
  { value: 'changes', label: 'Mudanças, Problemas & CAB' },
  { value: 'monitoring', label: 'Monitoramento & Conectividade' },
  { value: 'knowledge', label: 'Base de Conhecimento & KEDB' },
  { value: 'catalog', label: 'Catálogo de Serviços' },
  { value: 'clients', label: 'Clientes & Contratos' },
  { value: 'dashboard', label: 'Painel Executivo & SLA' },
];

const TIER_COLOR_STYLES: Record<
  SupportTierModel['accentColor'],
  { label: string; rimClass: string; accentText: string }
> = {
  emerald: {
    label: 'Esmeralda',
    rimClass: 'luminous-emerald',
    accentText: 'text-emerald-700 dark:text-emerald-400',
  },
  cyan: {
    label: 'Ciano',
    rimClass: 'luminous-cyan',
    accentText: 'text-sky-700 dark:text-cyan-400',
  },
  violet: {
    label: 'Violeta',
    rimClass: 'luminous-violet',
    accentText: 'text-indigo-700 dark:text-indigo-400',
  },
  amber: {
    label: 'Âmbar',
    rimClass: 'luminous-amber',
    accentText: 'text-amber-700 dark:text-amber-400',
  },
  indigo: {
    label: 'Índigo',
    rimClass: 'luminous-indigo',
    accentText: 'text-blue-700 dark:text-blue-400',
  },
};

interface HomeShowcaseModuleProps {
  onOpenNewTicket: () => void;
  onNavigateModule: (module: AppModule) => void;
  onSelectTicket: (ticketId: string) => void;
}

type StageId = 'intake' | 'n1' | 'n2' | 'n3' | 'kedb';

interface ArchitectureStage {
  id: StageId;
  code: string;
  shortLabel: string;
  title: string;
  targetSla: string;
  escalationRule: string;
  summary: string;
  responsibilities: string[];
  targetModule: AppModule;
  targetModuleLabel: string;
  accentColor: 'sky' | 'emerald' | 'amber' | 'indigo' | 'teal';
}

const ARCHITECTURE_STAGES: ArchitectureStage[] = [
  {
    id: 'intake',
    code: '01',
    shortLabel: 'Entrada Omnichannel',
    title: 'Canais de Entrada & Classificação Automática',
    targetSla: 'Registro imediato · Triagem automática por contrato',
    escalationRule: 'Roteamento por empresa cliente, catálogo de serviços e matriz Impacto x Urgência',
    summary:
      'Requisições e incidentes entram pelo Portal do Cliente, Catálogo Estruturado, E-mail Microsoft 365 ou Telefone e recebem prioridade P1–P4 com cálculo automático de SLA.',
    responsibilities: [
      'Identificação automática da empresa cliente e contrato vigente',
      'Aplicação de catálogo exclusivo e formulário dinâmico de coleta',
      'Cálculo imediato de prazo de 1ª resposta e resolução conforme tier',
    ],
    targetModule: 'catalog',
    targetModuleLabel: 'Abrir Catálogo de Serviços',
    accentColor: 'sky',
  },
  {
    id: 'n1',
    code: '02',
    shortLabel: 'N1 · Primeiro Contato',
    title: 'Nível 1 · Service Desk Central & Resolução Rápida',
    targetSla: '1ª resposta em até 15 min · Meta FCR > 65%',
    escalationRule: 'Escala para N2 após 20 min em incidentes de infraestrutura ou falha sistêmica',
    summary:
      'Linha de frente responsável por acolhimento, validação de sintomas, execução de runbooks da Base de Conhecimento e resolução rápida de acessos, VPN e estações.',
    responsibilities: [
      'Reset de credenciais, MFA, liberação de acessos e onboarding',
      'Atendimento a estações de trabalho, impressoras, PDV e VPN corporativa',
      'Uso de macros padronizadas e registro estruturado de evidências',
    ],
    targetModule: 'tickets',
    targetModuleLabel: 'Ver Fila de Chamados N1',
    accentColor: 'emerald',
  },
  {
    id: 'n2',
    code: '03',
    shortLabel: 'N2 · Especialistas',
    title: 'Nível 2 · Infraestrutura, Redes & Sistemas',
    targetSla: 'Análise técnica aprofundada · SLA dedicado 24x7',
    escalationRule: 'Escala para N3 quando exige alteração de código, banco crítico ou análise de causa raiz',
    summary:
      'Especialistas que atuam em servidores Linux/Windows, Active Directory, switches, firewalls, ambientes Cloud e diagnóstico avançado sobre ativos do CMDB.',
    responsibilities: [
      'Diagnóstico de degradação de servidores, links MPLS/SD-WAN e DNS',
      'Análise de impacto em itens de configuração (ICs) dependentes no CMDB',
      'Recuperação de serviços críticos e aplicação de contornos operacionais',
    ],
    targetModule: 'cmdb',
    targetModuleLabel: 'Explorar Topologia CMDB',
    accentColor: 'amber',
  },
  {
    id: 'n3',
    code: '04',
    shortLabel: 'N3 · Engenharia & CAB',
    title: 'Nível 3 · Engenharia, Dados, SecOps & Mudanças',
    targetSla: 'Resolução definitiva · Governança formal via CAB',
    escalationRule: 'Gera Registro de Problema ou Mudança Normal (CAB) para eliminar recorrência',
    summary:
      'Time sênior de engenharia, banco de dados, integrações ERP/APIs e SecOps dedicado à causa raiz, correções estruturais e janelas aprovadas pelo Comitê de Mudanças.',
    responsibilities: [
      'Tuning de bancos de dados, APIs de pagamento e integrações fiscais',
      'Resposta a incidentes de segurança cibernética e conformidade LGPD',
      'Planejamento de mudanças em produção com plano de rollback validado',
    ],
    targetModule: 'changes',
    targetModuleLabel: 'Abrir Mudanças & Problemas',
    accentColor: 'indigo',
  },
  {
    id: 'kedb',
    code: '05',
    shortLabel: 'Conhecimento & KEDB',
    title: 'Base de Conhecimento & Melhoria Contínua',
    targetSla: 'Retroalimentação contínua para redução de chamados N1',
    escalationRule: 'Todo Problema encerrado gera artigo KEDB e procedimento preventivo para o N1',
    summary:
      'Conhecimento operacional consolidado em artigos técnicos e Erros Conhecidos (KEDB), acelerando o diagnóstico no primeiro contato e elevando o cumprimento de SLA.',
    responsibilities: [
      'Documentação de erros conhecidos com contorno validado pelo N3',
      'Guias de autoatendimento para usuários das empresas clientes',
      'Redução progressiva de escalonamentos repetitivos entre N1 e N2',
    ],
    targetModule: 'knowledge',
    targetModuleLabel: 'Consultar Base de Conhecimento',
    accentColor: 'teal',
  },
];

interface VisualImageFrameProps {
  src: string;
  alt: string;
  fallbackTitle: string;
  fallbackCode: string;
  aspectClass?: string;
  children?: React.ReactNode;
}

function VisualImageFrame({
  src,
  alt,
  fallbackTitle,
  fallbackCode,
  aspectClass = 'aspect-[4/3]',
  children,
}: VisualImageFrameProps) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      className={`relative overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 ${aspectClass}`}
    >
      {!failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.02] dark:brightness-95"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-100 via-sky-50 to-slate-200 dark:from-slate-900 dark:via-slate-950 dark:to-slate-900 p-6 text-center">
          <svg
            viewBox="0 0 120 64"
            className="w-24 h-12 text-sky-600/70 dark:text-sky-400/70"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="6"
              y="10"
              width="28"
              height="44"
              rx="6"
              stroke="currentColor"
              strokeWidth="2.5"
            />
            <rect
              x="46"
              y="10"
              width="28"
              height="44"
              rx="6"
              stroke="currentColor"
              strokeWidth="2.5"
            />
            <rect
              x="86"
              y="10"
              width="28"
              height="44"
              rx="6"
              stroke="currentColor"
              strokeWidth="2.5"
            />
            <path
              d="M34 32H46M74 32H86"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </svg>
          <span className="font-mono text-xs font-semibold text-sky-700 dark:text-sky-300">
            {fallbackCode}
          </span>
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
            {fallbackTitle}
          </span>
        </div>
      )}
      {children}
    </div>
  );
}

function UserAvatarStack({
  users,
}: {
  users: Array<{ id: string; name: string; avatarUrl?: string }>;
}) {
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});

  if (users.length === 0) return null;

  return (
    <div className="flex items-center -space-x-2">
      {users.slice(0, 4).map((u) => {
        const initials = u.name
          .split(' ')
          .filter(Boolean)
          .slice(0, 2)
          .map((part) => part[0]?.toUpperCase() ?? '')
          .join('');
        const showImg = Boolean(u.avatarUrl) && !failedIds[u.id];

        return (
          <div
            key={u.id}
            title={u.name}
            className="relative w-7 h-7 rounded-full ring-2 ring-white dark:ring-[#0B1216] bg-slate-200 dark:bg-[#101A1F] flex items-center justify-center overflow-hidden text-[10px] font-bold text-slate-700 dark:text-slate-200 shrink-0"
          >
            {showImg ? (
              <img
                src={u.avatarUrl}
                alt={u.name}
                referrerPolicy="no-referrer"
                onError={() =>
                  setFailedIds((prev) => ({ ...prev, [u.id]: true }))
                }
                className="w-full h-full object-cover"
              />
            ) : (
              <span>{initials || 'TI'}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export const HomeShowcaseModule: React.FC<HomeShowcaseModuleProps> = ({
  onOpenNewTicket,
  onNavigateModule,
  onSelectTicket,
}) => {
  const {
    state,
    activeUser,
    nowMs,
    setActiveClientFilter,
    saveSupportTierModels,
    resetSupportTierModels,
  } = useItsm();
  const [selectedStageId, setSelectedStageId] = useState<StageId>('n1');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorActiveTierIdx, setEditorActiveTierIdx] = useState(0);
  const [editorTargetScope, setEditorTargetScope] = useState<string | 'global'>('global');
  const [draftTiers, setDraftTiers] = useState<SupportTierModel[]>([]);
  const [newScopeBullet, setNewScopeBullet] = useState('');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const canEditTiers = canEditSupportTierModels(activeUser.role);
  const accessibleClients = useMemo(
    () => getAccessibleClients(activeUser, state.clients),
    [activeUser, state.clients]
  );

  const scopedTickets = useMemo(() => {
    if (state.activeClientFilter === 'all') return state.tickets;
    return state.tickets.filter((t) => t.clientId === state.activeClientFilter);
  }, [state.tickets, state.activeClientFilter]);

  const activeTickets = useMemo(
    () =>
      scopedTickets.filter(
        (t) => t.status !== 'resolved' && t.status !== 'closed'
      ),
    [scopedTickets]
  );

  const scopedContracts = useMemo(() => {
    if (state.activeClientFilter === 'all') return state.contracts;
    return state.contracts.filter(
      (c) => c.clientId === state.activeClientFilter
    );
  }, [state.contracts, state.activeClientFilter]);

  const slaCompliancePct = useMemo(() => {
    if (scopedTickets.length === 0) return 100;
    const compliantCount = scopedTickets.filter((t) => {
      const info = evaluateTicketSla(
        t.createdAt,
        t.slaResolutionDueAt,
        t.resolvedAt,
        nowMs,
        {
          slaPausedAt: t.slaPausedAt,
          slaPausedSeconds: t.slaPausedSeconds,
        }
      );
      return info.state !== 'breached';
    }).length;
    return Math.round((compliantCount / scopedTickets.length) * 100);
  }, [scopedTickets, nowMs]);

  const activeClientsCount = useMemo(
    () => state.clients.filter((c) => c.status !== 'suspended').length,
    [state.clients]
  );

  const n1Tickets = useMemo(
    () => activeTickets.filter((t) => t.groupId === 'grp-n1'),
    [activeTickets]
  );
  const n2Tickets = useMemo(
    () => activeTickets.filter((t) => t.groupId === 'grp-n2'),
    [activeTickets]
  );
  const n3Tickets = useMemo(
    () =>
      activeTickets.filter(
        (t) => t.groupId === 'grp-n3' || t.groupId === 'grp-sec'
      ),
    [activeTickets]
  );

  const activeClientName = useMemo(() => {
    if (state.activeClientFilter === 'all') return 'Carteira Completa';
    return (
      state.clients.find((c) => c.id === state.activeClientFilter)?.name ??
      'Empresa Selecionada'
    );
  }, [state.activeClientFilter, state.clients]);

  const selectedStage = useMemo(
    () =>
      ARCHITECTURE_STAGES.find((s) => s.id === selectedStageId) ??
      ARCHITECTURE_STAGES[1],
    [selectedStageId]
  );

  const stageTicketsPreview = useMemo((): Ticket[] => {
    switch (selectedStageId) {
      case 'intake':
        return scopedTickets.slice(0, 3);
      case 'n1':
        return n1Tickets.slice(0, 3);
      case 'n2':
        return n2Tickets.slice(0, 3);
      case 'n3':
        return n3Tickets.slice(0, 3);
      case 'kedb':
        return scopedTickets
          .filter((t) => t.status === 'resolved' || t.status === 'closed')
          .slice(0, 3);
    }
  }, [selectedStageId, scopedTickets, n1Tickets, n2Tickets, n3Tickets]);

  const resolvedTierContext = useMemo(
    () => resolveSupportTierModelsForContext(state, activeUser),
    [state, activeUser]
  );

  const resolveDefaultEditorScope = (): string | 'global' => {
    if (activeUser.role === 'admin') {
      if (
        state.activeClientFilter !== 'all' &&
        accessibleClients.some((c) => c.id === state.activeClientFilter)
      ) {
        return state.activeClientFilter;
      }
      if (activeUser.clientId) {
        const own = state.clients.find((c) => c.id === activeUser.clientId);
        return own?.parentClientId || activeUser.clientId;
      }
      return accessibleClients[0]?.id ?? 'global';
    }
    if (state.activeClientFilter !== 'all') {
      return state.activeClientFilter;
    }
    return 'global';
  };

  const loadDraftForScope = (targetScope: string | 'global'): SupportTierModel[] => {
    const byClient = state.supportTierModelsByClient ?? {};
    let source = state.supportTierModels;
    if (targetScope !== 'global') {
      if (Array.isArray(byClient[targetScope]) && byClient[targetScope].length > 0) {
        source = byClient[targetScope];
      } else {
        const c = state.clients.find((cl) => cl.id === targetScope);
        if (
          c?.parentClientId &&
          Array.isArray(byClient[c.parentClientId]) &&
          byClient[c.parentClientId].length > 0
        ) {
          source = byClient[c.parentClientId];
        }
      }
    }
    return source.map((tier) => ({
      ...tier,
      scopeItems: [...tier.scopeItems],
    }));
  };

  const openTierEditor = (initialTierIdx = 0) => {
    if (!canEditTiers) return;
    const scope = resolveDefaultEditorScope();
    setEditorTargetScope(scope);
    setDraftTiers(loadDraftForScope(scope));
    setEditorActiveTierIdx(initialTierIdx);
    setNewScopeBullet('');
    setEditorOpen(true);
  };

  const handleEditorScopeChange = (nextScope: string | 'global') => {
    setEditorTargetScope(nextScope);
    setDraftTiers(loadDraftForScope(nextScope));
    setNewScopeBullet('');
  };

  const updateDraftTier = (
    idx: number,
    patch: Partial<SupportTierModel>
  ) => {
    setDraftTiers((prev) =>
      prev.map((tier, i) => (i === idx ? { ...tier, ...patch } : tier))
    );
  };

  const handleAddScopeBullet = (idx: number) => {
    const clean = newScopeBullet.trim();
    if (!clean) return;
    setDraftTiers((prev) =>
      prev.map((tier, i) =>
        i === idx
          ? { ...tier, scopeItems: [...tier.scopeItems, clean] }
          : tier
      )
    );
    setNewScopeBullet('');
  };

  const handleUpdateScopeBullet = (
    tierIdx: number,
    bulletIdx: number,
    value: string
  ) => {
    setDraftTiers((prev) =>
      prev.map((tier, i) =>
        i === tierIdx
          ? {
              ...tier,
              scopeItems: tier.scopeItems.map((b, j) =>
                j === bulletIdx ? value : b
              ),
            }
          : tier
      )
    );
  };

  const handleMoveScopeBullet = (
    tierIdx: number,
    bulletIdx: number,
    direction: -1 | 1
  ) => {
    setDraftTiers((prev) =>
      prev.map((tier, i) => {
        if (i !== tierIdx) return tier;
        const targetIdx = bulletIdx + direction;
        if (targetIdx < 0 || targetIdx >= tier.scopeItems.length) return tier;
        const next = [...tier.scopeItems];
        const [item] = next.splice(bulletIdx, 1);
        next.splice(targetIdx, 0, item);
        return { ...tier, scopeItems: next };
      })
    );
  };

  const handleRemoveScopeBullet = (tierIdx: number, bulletIdx: number) => {
    setDraftTiers((prev) =>
      prev.map((tier, i) =>
        i === tierIdx
          ? {
              ...tier,
              scopeItems: tier.scopeItems.filter((_, j) => j !== bulletIdx),
            }
          : tier
      )
    );
  };

  const handleSaveTiers = () => {
    const ok = saveSupportTierModels(draftTiers, editorTargetScope);
    if (ok) {
      setEditorOpen(false);
      const scopeLabel =
        editorTargetScope === 'global'
          ? 'padrão global'
          : state.clients.find((c) => c.id === editorTargetScope)?.name ??
            'empresa selecionada';
      setSaveNotice(`Modelo N1/N2/N3 salvo para ${scopeLabel}.`);
      setTimeout(() => setSaveNotice(null), 4500);
    }
  };

  const handleResetTiers = () => {
    const ok = resetSupportTierModels(editorTargetScope);
    if (ok) {
      setEditorOpen(false);
      setSaveNotice(
        editorTargetScope === 'global'
          ? 'Padrão global N1/N2/N3 restaurado.'
          : 'Personalização removida; camada voltou a herdar o padrão global.'
      );
      setTimeout(() => setSaveNotice(null), 4500);
    }
  };

  const tierCards = useMemo(() => {
    return resolvedTierContext.tiers.map((tier) => {
      const grp = state.groups.find((g) => g.id === tier.groupId);
      const ticketsForTier =
        tier.groupId === 'grp-n1'
          ? n1Tickets
          : tier.groupId === 'grp-n2'
            ? n2Tickets
            : tier.groupId === 'grp-n3'
              ? n3Tickets
              : activeTickets.filter((t) => t.groupId === tier.groupId);

      const icon =
        tier.level === 'N1'
          ? Headphones
          : tier.level === 'N2'
            ? Wrench
            : ShieldCheck;
      const colorStyle =
        TIER_COLOR_STYLES[tier.accentColor] ?? TIER_COLOR_STYLES.cyan;

      return {
        ...tier,
        groupName: grp?.name ?? `Equipe ${tier.level}`,
        icon,
        rimClass: colorStyle.rimClass,
        accentText: colorStyle.accentText,
        tickets: ticketsForTier,
      };
    });
  }, [resolvedTierContext.tiers, state.groups, n1Tickets, n2Tickets, n3Tickets, activeTickets]);

  const stageTicketMetrics = useMemo(() => {
    const computeTierSla = (list: Ticket[]) => {
      let breached = 0;
      let atRisk = 0;
      for (const t of list) {
        const info = evaluateTicketSla(
          t.createdAt,
          t.slaResolutionDueAt,
          t.resolvedAt,
          nowMs,
          {
            slaPausedAt: t.slaPausedAt,
            slaPausedSeconds: t.slaPausedSeconds,
          }
        );
        if (info.state === 'breached') breached += 1;
        else if (info.state === 'at_risk') atRisk += 1;
      }
      return { breached, atRisk };
    };

    return {
      n1: computeTierSla(n1Tickets),
      n2: computeTierSla(n2Tickets),
      n3: computeTierSla(n3Tickets),
    };
  }, [n1Tickets, n2Tickets, n3Tickets, nowMs]);

  const sparklineGeometry = useMemo(() => {
    const sorted = [...scopedTickets].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
    const buckets = [0, 0, 0, 0, 0, 0];
    if (sorted.length > 0) {
      const minMs = new Date(sorted[0].createdAt).getTime();
      const maxMs = Math.max(
        minMs + 1,
        new Date(sorted[sorted.length - 1].createdAt).getTime()
      );
      for (const t of sorted) {
        const ratio = (new Date(t.createdAt).getTime() - minMs) / (maxMs - minMs);
        const idx = Math.min(5, Math.max(0, Math.floor(ratio * 5.99)));
        buckets[idx] += 1;
      }
    }
    const pointsValues = buckets.map((count, idx) =>
      count > 0 ? count : idx === 5 ? activeTickets.length : 0
    );
    const maxVal = Math.max(1, ...pointsValues);
    const w = 84;
    const h = 32;
    const coords = pointsValues.map((v, i) => ({
      x: Math.round((i / (pointsValues.length - 1)) * (w - 8) + 4),
      y: Math.round(h - 5 - (v / maxVal) * (h - 10)),
    }));
    const linePath = coords
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
      .join(' ');
    const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${h} L ${coords[0].x} ${h} Z`;
    return {
      linePath,
      areaPath,
      lastPoint: coords[coords.length - 1],
    };
  }, [scopedTickets, activeTickets.length]);

  const teamByTier = useMemo(() => {
    const internalUsers = state.users.filter((u) => u.role !== 'requester');
    const n1 = internalUsers.filter((u) => u.groupId === 'grp-n1');
    const n2 = internalUsers.filter((u) => u.groupId === 'grp-n2');
    const n3 = internalUsers.filter(
      (u) => u.groupId === 'grp-n3' || u.groupId === 'grp-sec'
    );
    const intake = n1.length > 0 ? n1 : internalUsers.slice(0, 3);
    const formatShortNames = (list: typeof internalUsers) =>
      list
        .slice(0, 2)
        .map((u) => {
          const parts = u.name.trim().split(' ');
          return parts.length > 1
            ? `${parts[0]} ${parts[1][0]}.`
            : parts[0];
        })
        .join(', ');

    return {
      intake,
      n1,
      n2,
      n3,
      n1Names: formatShortNames(n1) || 'Equipe N1',
      n2Names: formatShortNames(n2) || 'Especialistas N2',
      n3Names: formatShortNames(n3) || 'Engenharia N3',
    };
  }, [state.users]);

  const operationalBenchmarks = useMemo(() => {
    const p1Policy = state.slaPolicies.find((p) => p.priority === 'P1');
    const p2Policy = state.slaPolicies.find((p) => p.priority === 'P2');
    const p1ResponseMin = p1Policy?.responseMinutes ?? 15;
    const n2ResHours = Math.max(
      1,
      Math.round((p1Policy?.resolutionMinutes ?? 120) / 60)
    );
    const n3ResHours = Math.max(
      2,
      Math.round((p2Policy?.resolutionMinutes ?? 240) / 60)
    );
    const cabPendingCount = state.changes.filter(
      (ch) =>
        ch.stage === 'cab_review' ||
        ch.stage === 'scheduled' ||
        ch.stage === 'draft'
    ).length;
    const knownErrorsCount = state.articles.filter((a) => a.isKnownError).length;
    const openProblemsCount = state.problems.filter(
      (p) => p.status !== 'resolved'
    ).length;
    const resolvedTicketsCount = scopedTickets.filter(
      (t) => t.status === 'resolved' || t.status === 'closed'
    ).length;

    return {
      p1ResponseMin,
      n2ResHours,
      n3ResHours,
      cabPendingCount,
      knownErrorsCount,
      openProblemsCount,
      resolvedTicketsCount,
    };
  }, [
    state.slaPolicies,
    state.changes,
    state.articles,
    state.problems,
    scopedTickets,
  ]);

  return (
    <div className="space-y-8 pb-6">
      {/* 1. Hero Editorial + Ilustração Central de Service Desk */}
      <section className="luminous-card luminous-emerald p-6 sm:p-8 shadow-xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="text-xs font-semibold tracking-wide text-emerald-700 dark:text-emerald-400">
                Central de Serviços Corporativos · Arquitetura ITIL v4
              </div>

              <h2 className="font-display text-[clamp(1.75rem,3vw,2.65rem)] font-bold leading-[1.12] tracking-tight text-slate-900 dark:text-white max-w-2xl">
                Atendimento estruturado em camadas N1, N2 e N3
              </h2>

              <p className="text-sm sm:text-[15px] leading-relaxed text-slate-600 dark:text-slate-300 max-w-xl">
                Visualize o modelo completo da operação de Service Desk multi-cliente: da triagem
                imediata no primeiro contato até o escalonamento técnico para especialistas de
                infraestrutura, engenharia de dados e governança do comitê de mudanças.
              </p>
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onOpenNewTicket}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#10B981] hover:bg-[#059669] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white transition-colors shadow-[0_4px_14px_-4px_rgba(16,185,129,0.5)]"
                >
                  <Plus className="w-4 h-4" />
                  Abrir Novo Chamado
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateModule('tickets')}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-[#18262C] bg-slate-50 dark:bg-[#101A1F] px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:border-emerald-400/50 dark:hover:border-[#22353D] transition-colors"
                >
                  Explorar Chamados & Kanban
                  <ArrowRight className="w-4 h-4 text-emerald-500 dark:text-[#34D399]" />
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-[#18262C] flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Escopo atual:{' '}
                  <strong className="font-semibold text-slate-800 dark:text-slate-200">
                    {activeClientName}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {state.contracts.filter((c) => c.status === 'active').length} contratos vigentes
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {state.articles.length} procedimentos na Base de Conhecimento
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 flex flex-col">
            <div className="group flex-1">
              <VisualImageFrame
                src="/src/assets/images/service_desk_emerald_hero_1797425441674.jpg"
                alt="Equipe de Central de Operações Service Desk colaborando em painéis de monitoramento e atendimento N1, N2 e N3"
                fallbackCode="OPERAÇÃO · SERVICE DESK ITIL"
                fallbackTitle="Operação Unificada N1 · N2 · N3"
                aspectClass="aspect-[16/9] lg:aspect-auto lg:h-full lg:min-h-[300px]"
              >
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#060A0D]/90 via-[#080E11]/45 to-transparent p-4 sm:p-5 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                      Desenho Operacional Integrado
                    </div>
                    <div className="text-sm font-semibold text-white mt-0.5">
                      Entrada Omnichannel → Triagem N1 → Especialistas N2 → Engenharia N3
                    </div>
                  </div>
                  <div className="text-right font-mono text-xs text-slate-200 tabular-nums">
                    {activeTickets.length} em atendimento · SLA {slaCompliancePct}%
                  </div>
                </div>
              </VisualImageFrame>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Cabeçalho, Carteira e Faixa de Indicadores Operacionais */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="text-xs font-semibold text-sky-700 dark:text-cyan-400">
              Fluxo Interativo de Escalonamento
            </div>
            <h3 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Desenho de Arquitetura & Escalonamento Service Desk
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Clique em qualquer camada do diagrama abaixo para inspecionar responsabilidades, critérios de escalonamento e chamados ativos da fila.
            </p>
          </div>

          {activeUser.role !== 'requester' && state.clients.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-3 py-2 shrink-0">
              <label
                htmlFor="architecture-client-filter"
                className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap"
              >
                Carteira:
              </label>
              <select
                id="architecture-client-filter"
                value={state.activeClientFilter}
                onChange={(e) => setActiveClientFilter(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none pr-1"
              >
                <option value="all">
                  {activeUser.role === 'admin'
                    ? `Matriz & Filiais (${state.clients.length})`
                    : `Todas as Empresas (${state.clients.length})`}
                </option>
                {state.clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Faixa de 4 KPIs com Sparkline, Distribuição Interativa e Medidor Radial de SLA */}
        <div
          aria-label="Indicadores operacionais em tempo real"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {/* Card 1: Chamados Ativos + Sparkline */}
          <button
            type="button"
            onClick={() => onNavigateModule('tickets')}
            className="text-left luminous-card luminous-cyan p-4 sm:p-5 hover:-translate-y-0.5 transition-all"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-300">
              Chamados Ativos
            </div>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                {activeTickets.length}
              </span>
              <svg
                viewBox="0 0 84 32"
                className="w-[84px] h-8 shrink-0 overflow-visible"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="kpi-spark-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={sparklineGeometry.areaPath} fill="url(#kpi-spark-fill)" />
                <path
                  d={sparklineGeometry.linePath}
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={sparklineGeometry.lastPoint.x}
                  cy={sparklineGeometry.lastPoint.y}
                  r="3"
                  className="fill-cyan-400"
                />
              </svg>
            </div>
            <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              De {scopedTickets.length} registros totais no escopo
            </div>
          </button>

          {/* Card 2: Empresas Clientes */}
          <button
            type="button"
            onClick={() => onNavigateModule('clients')}
            className="text-left luminous-card luminous-emerald p-4 sm:p-5 hover:-translate-y-0.5 transition-all"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-300">
              Empresas Clientes
            </div>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                {activeClientsCount}
              </span>
              <span className="icon-tile-cyan w-10 h-10 rounded-xl flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {scopedContracts.length} contratos e matrizes de SLA
            </div>
          </button>

          {/* Card 3: Distribuição N1 · N2 · N3 com atalhos clicáveis */}
          <div className="luminous-card luminous-amber p-4 sm:p-5 flex flex-col justify-between">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-300">
              Distribuição N1 · N2 · N3
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-display text-2xl sm:text-[26px] font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                {n1Tickets.length} / {n2Tickets.length} / {n3Tickets.length}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedStageId('n1')}
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold tabular-nums transition-colors whitespace-nowrap ${
                    selectedStageId === 'n1'
                      ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-700 dark:text-[#34D399]'
                      : 'border-slate-200 dark:border-[#18262C] bg-slate-50 dark:bg-[#101A1F] text-slate-600 dark:text-slate-300 hover:border-emerald-400/50'
                  }`}
                >
                  N1: {n1Tickets.length}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedStageId('n2')}
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold tabular-nums transition-colors whitespace-nowrap ${
                    selectedStageId === 'n2'
                      ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-700 dark:text-[#34D399]'
                      : 'border-slate-200 dark:border-[#18262C] bg-slate-50 dark:bg-[#101A1F] text-slate-600 dark:text-slate-300 hover:border-emerald-400/50'
                  }`}
                >
                  N2: {n2Tickets.length}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedStageId('n3')}
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold tabular-nums transition-colors whitespace-nowrap ${
                    selectedStageId === 'n3'
                      ? 'border-amber-500/70 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'border-amber-300/60 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:border-amber-400'
                  }`}
                >
                  N3: {n3Tickets.length}
                </button>
              </div>
            </div>
            <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Filas ativas por camada técnica
            </div>
          </div>

          {/* Card 4: Conformidade de SLA + Medidor Radial */}
          {(() => {
            const radius = 17;
            const circumference = 2 * Math.PI * radius;
            const clampedPct = Math.max(0, Math.min(100, slaCompliancePct));
            const dashOffset =
              circumference - (clampedPct / 100) * circumference;
            const isHealthy = clampedPct >= 85;
            const isCritical = clampedPct < 50;
            const strokeColor = isHealthy
              ? '#10b981'
              : isCritical
                ? '#f43f5e'
                : '#f59e0b';

            return (
              <button
                type="button"
                onClick={() => onNavigateModule('dashboard')}
                className="text-left luminous-card luminous-violet p-4 sm:p-5 hover:-translate-y-0.5 transition-all"
              >
                <div className="text-xs font-medium text-slate-500 dark:text-slate-300">
                  Conformidade de SLA
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {slaCompliancePct}%
                  </span>
                  <div className="relative w-11 h-11 flex items-center justify-center shrink-0">
                    <svg
                      viewBox="0 0 44 44"
                      className="w-11 h-11 -rotate-90"
                      aria-hidden="true"
                    >
                      <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3.5"
                        className="text-slate-200 dark:text-slate-800"
                      />
                      <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={dashOffset}
                      />
                    </svg>
                    <span className="absolute inset-0 flex items-center justify-center">
                      {isHealthy ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      ) : (
                        <AlertTriangle
                          className={`w-4 h-4 ${
                            isCritical ? 'text-rose-500' : 'text-amber-500'
                          }`}
                        />
                      )}
                    </span>
                  </div>
                </div>
                <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Monitoramento contínuo de prazos
                </div>
              </button>
            );
          })()}
        </div>

        {/* 3. Diagrama Interativo de 5 Camadas — Operação Multi-Cliente ITIL v4 */}
        <div className="luminous-card luminous-slate p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-[#18262C] pb-4">
            <h4 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
              Fluxo Interativo de Escalonamento — Operação Multi-Cliente ITIL v4
            </h4>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{activeTickets.length} em atendimento</span>
              <span aria-hidden="true">·</span>
              <span>SLA {slaCompliancePct}%</span>
            </div>
          </div>

          {/* Grade conectada horizontalmente das 5 etapas */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_20px_minmax(0,1fr)_20px_minmax(0,1fr)_20px_minmax(0,1fr)_20px_minmax(0,1fr)] gap-3 xl:gap-1.5 items-stretch">
            {ARCHITECTURE_STAGES.map((stage, idx) => {
              const isSelected = stage.id === selectedStageId;
              const nextStage = ARCHITECTURE_STAGES[idx + 1];
              const arrowHighlighted =
                nextStage &&
                (selectedStageId === stage.id ||
                  selectedStageId === nextStage.id);

              const cardContainerClass = `group flex flex-col justify-between rounded-xl border p-4 text-left transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#34D399] ${
                isSelected
                  ? 'border-emerald-500 dark:border-emerald-400/80 bg-emerald-50/75 dark:bg-[#101A1F] ring-1 ring-emerald-400/25'
                  : 'border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#080E11] hover:border-emerald-400/70 dark:hover:border-[#22353D]'
              }`;

              const renderStageBody = () => {
                if (stage.id === 'intake') {
                  return (
                    <>
                      <div className="space-y-2.5">
                        <div className="font-display text-[13px] font-bold text-slate-900 dark:text-white leading-snug">
                          01 · Entrada Omnichannel
                        </div>
                        <div className="text-[11px] font-medium text-sky-700 dark:text-cyan-300">
                          Triagem Geral · Canal Único
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                          Portal · E-mail · Catálogo · WhatsApp
                        </p>
                        <div className="pt-0.5 text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                          {scopedTickets.length} chamados recebidos
                        </div>
                      </div>

                      <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-[#18262C] space-y-2.5">
                        <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                          <div className="tabular-nums">
                            Tempo limite 1ª resp.: {operationalBenchmarks.p1ResponseMin}m
                          </div>
                          <div>Responsável: Triagem N0</div>
                        </div>
                        <UserAvatarStack users={teamByTier.intake} />
                        <div className="pt-0.5">
                          <span
                            className={`inline-flex w-full items-center justify-center rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                              isSelected
                                ? 'border-[#34D399]/60 bg-[#10B981]/15 text-emerald-800 dark:text-[#34D399]'
                                : 'border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] text-slate-700 dark:text-slate-200 group-hover:border-[#38BDF8]/50'
                            }`}
                          >
                            {isSelected ? 'Fila Selecionada' : 'Inspecionar Fila'}
                          </span>
                        </div>
                      </div>
                    </>
                  );
                }

                if (stage.id === 'n1') {
                  return (
                    <>
                      <div className="space-y-2">
                        <div className="font-display text-[13px] font-bold text-slate-900 dark:text-white leading-snug">
                          02 · N1 · Primeiro Contato
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                          Triagem · Acessos · VPN · Incidentes Comuns
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-xs font-bold tabular-nums text-sky-700 dark:text-[#38BDF8] whitespace-nowrap">
                            {n1Tickets.length} ativos
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                              isSelected
                                ? 'border-[#34D399]/60 bg-[#10B981]/15 text-emerald-800 dark:text-[#34D399]'
                                : 'border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {isSelected ? 'Selecionado' : 'Inspecionar'}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-[#18262C] space-y-2.5">
                        <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                          <div>
                            SLA Crítico: {stageTicketMetrics.n1.breached} · Alertas: {stageTicketMetrics.n1.atRisk}
                          </div>
                          <div>Tempo limite: {operationalBenchmarks.p1ResponseMin}m</div>
                          <div className="truncate" title={teamByTier.n1Names}>
                            Analistas: {teamByTier.n1Names}
                          </div>
                        </div>
                        <UserAvatarStack users={teamByTier.n1} />
                        <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Fila Monitorada · Ativa
                        </div>
                      </div>
                    </>
                  );
                }

                if (stage.id === 'n2') {
                  return (
                    <>
                      <div className="space-y-2">
                        <div className="font-display text-[13px] font-bold text-slate-900 dark:text-white leading-snug">
                          03 · N2 · Especialistas
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                          Servidores · Rede · Cloud · Banco de Dados
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-xs font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            {n2Tickets.length} ativos
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                              isSelected
                                ? 'border-[#34D399]/60 bg-[#10B981]/15 text-emerald-800 dark:text-[#34D399]'
                                : 'border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {isSelected ? 'Selecionado' : 'Inspecionar'}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-[#18262C] space-y-2.5">
                        <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                          <div>
                            SLA: {operationalBenchmarks.n2ResHours}h · Escalonamento N1 → N2
                          </div>
                          <div>Disponibilidade: 24/7</div>
                          <div>
                            SLA Crítico: {stageTicketMetrics.n2.breached} · Alertas: {stageTicketMetrics.n2.atRisk}
                          </div>
                        </div>
                        <UserAvatarStack users={teamByTier.n2} />
                      </div>
                    </>
                  );
                }

                if (stage.id === 'n3') {
                  return (
                    <>
                      <div className="space-y-2">
                        <div className="font-display text-[13px] font-bold text-slate-900 dark:text-white leading-snug">
                          04 · N3 · Engenharia & CAB
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                          Dados · SecOps · DevOps · Comitê de Mudanças
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-xs font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            {n3Tickets.length} ativos
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                              isSelected
                                ? 'border-[#34D399]/60 bg-[#10B981]/15 text-emerald-800 dark:text-[#34D399]'
                                : 'border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {isSelected ? 'Selecionado' : 'Inspecionar'}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-[#18262C] space-y-2.5">
                        <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                          <div>
                            SLA: {operationalBenchmarks.n3ResHours}h · Investigação Raiz
                          </div>
                          <div>
                            {operationalBenchmarks.cabPendingCount} em análise de CAB
                          </div>
                          <div>
                            SLA Crítico: {stageTicketMetrics.n3.breached} · Alertas: {stageTicketMetrics.n3.atRisk}
                          </div>
                        </div>
                        <UserAvatarStack users={teamByTier.n3} />
                      </div>
                    </>
                  );
                }

                return (
                  <>
                    <div className="space-y-2">
                      <div className="font-display text-[13px] font-bold text-slate-900 dark:text-white leading-snug">
                        05 · Conhecimento & KEDB
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        KEDB · Runbooks · Guias de Solução
                      </p>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-xs font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                          {state.articles.length} artigos vinculados
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                            isSelected
                              ? 'border-[#34D399]/60 bg-[#10B981]/15 text-emerald-800 dark:text-[#34D399]'
                              : 'border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {isSelected ? 'Selecionado' : 'Inspecionar'}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-[#18262C] space-y-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <div>Retroalimentação contínua</div>
                      <div>
                        {operationalBenchmarks.knownErrorsCount} erros conhecidos · {operationalBenchmarks.openProblemsCount} problemas
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        Procedimentos que aceleram N1
                      </div>
                    </div>
                  </>
                );
              };

              return (
                <React.Fragment key={stage.id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedStageId(stage.id)}
                    className={cardContainerClass}
                  >
                    {renderStageBody()}
                  </button>

                  {nextStage && (
                    <div
                      aria-hidden="true"
                      className="hidden xl:flex items-center justify-center"
                    >
                      <div
                        className={`flex items-center justify-center w-5 h-5 rounded-full transition-colors ${
                          arrowHighlighted
                            ? 'text-cyan-600 dark:text-cyan-400'
                            : 'text-slate-400 dark:text-slate-600'
                        }`}
                      >
                        <ArrowRight className="w-4 h-4" />
                      </div>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* Faixa inferior de retroalimentação KEDB */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#18262C] bg-slate-50/80 dark:bg-[#101A1F] px-4 py-3 text-xs text-slate-700 dark:text-slate-200">
            <div className="flex items-center gap-2.5">
              <Lightbulb className="w-4 h-4 text-[#34D399] shrink-0" />
              <span>
                Retroalimentação contínua:{' '}
                <strong className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {state.articles.length} procedimentos e {operationalBenchmarks.knownErrorsCount} erros conhecidos (KEDB)
                </strong>{' '}
                aceleram o atendimento N1 e consolidam lições de {operationalBenchmarks.resolvedTicketsCount} chamados concluídos.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateModule('knowledge')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-[#34D399] hover:underline whitespace-nowrap shrink-0"
            >
              Abrir KEDB
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Painel de Detalhe do Estágio Selecionado */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 rounded-xl border border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#080E11] p-5">
            <div className="lg:col-span-7 space-y-4">
              <div className="space-y-1">
                <div className="text-xs font-mono font-semibold text-sky-700 dark:text-cyan-400">
                  Etapa {selectedStage.code} · {selectedStage.targetSla}
                </div>
                <h4 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50">
                  {selectedStage.title}
                </h4>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {selectedStage.summary}
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Escopo operacional desta camada
                </div>
                <ul className="space-y-1.5">
                  {selectedStage.responsibilities.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-sky-600 dark:text-cyan-400 mt-0.5 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 dark:border-slate-800">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Critério de passagem:{' '}
                  <strong className="font-medium text-slate-700 dark:text-slate-200">
                    {selectedStage.escalationRule}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateModule(selectedStage.targetModule)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 transition-colors shrink-0 whitespace-nowrap"
                >
                  {selectedStage.targetModuleLabel}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 flex flex-col justify-between gap-3 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-4 lg:pt-0 lg:pl-6">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {selectedStageId === 'kedb'
                      ? 'Chamados encerrados com lições aprendidas'
                      : 'Fila ao vivo nesta camada'}
                  </span>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {stageTicketsPreview.length} exibidos
                  </span>
                </div>

                {stageTicketsPreview.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-xs text-slate-500 dark:text-slate-400">
                    Nenhum chamado ativo nesta fila para o filtro de empresa atual.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {stageTicketsPreview.map((ticket) => {
                      const pMeta = PRIORITY_META[ticket.priority];
                      const clientName =
                        state.clients.find((c) => c.id === ticket.clientId)
                          ?.name ?? 'Cliente Corporativo';

                      return (
                        <button
                          key={ticket.id}
                          type="button"
                          onClick={() => onSelectTicket(ticket.id)}
                          className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">
                              {ticket.code} ·{' '}
                              <span className={pMeta.textClass}>{ticket.priority}</span>
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">
                              {TICKET_STATUS_LABELS[ticket.status]}
                            </span>
                          </div>
                          <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-1">
                            {ticket.title}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {clientName}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Vitrine Visual de Atendimento em Camadas: N1, N2 e N3 */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-sky-700 dark:text-sky-400">
              Estrutura Especializada de Suporte
            </div>
            <h3 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-50">
              Modelo Visual de Atendimento N1, N2 e N3
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cada nível opera com grupo técnico dedicado, metas de SLA e fila sincronizada ao Kanban.
              {resolvedTierContext.sourceScope === 'client' && resolvedTierContext.resolvedClientId && (
                <>
                  {' · '}
                  <span className="font-medium text-sky-700 dark:text-cyan-300">
                    Modelo personalizado para{' '}
                    {state.clients.find(
                      (c) => c.id === resolvedTierContext.resolvedClientId
                    )?.name ?? 'esta empresa'}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {saveNotice && (
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {saveNotice}
              </span>
            )}
            {canEditTiers && (
              <button
                type="button"
                onClick={() => openTierEditor(0)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-emerald-400/60 transition-colors whitespace-nowrap shrink-0"
              >
                <Pencil className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399]" />
                Editar Modelo N1, N2 e N3
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {tierCards.map((tier, idx) => {
            const Icon = tier.icon;
            return (
              <article
                key={tier.id}
                className={`group flex flex-col justify-between luminous-card ${tier.rimClass} p-5 space-y-5 transition-all`}
              >
                <div className="space-y-4">
                  <VisualImageFrame
                    src={tier.imageSrc}
                    alt={tier.imageAlt}
                    fallbackCode={`${tier.code} · ${tier.tierTag.toUpperCase()}`}
                    fallbackTitle={tier.groupName}
                    aspectClass="aspect-[4/3]"
                  />

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className={`font-semibold ${tier.accentText} flex items-center gap-1.5`}>
                        <Icon className="w-3.5 h-3.5" />
                        {tier.code}. {tier.tierTag}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {tier.tickets.length} ativos
                        </span>
                        {canEditTiers && (
                          <button
                            type="button"
                            onClick={() => openTierEditor(idx)}
                            title={`Editar camada ${tier.level}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#18262C] bg-slate-50 dark:bg-[#101A1F] px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-400/60 transition-colors whitespace-nowrap"
                          >
                            <Pencil className="w-3 h-3" />
                            Editar
                          </button>
                        )}
                      </div>
                    </div>

                    <h4 className="font-display text-base font-bold text-slate-900 dark:text-slate-50">
                      {tier.title}
                    </h4>

                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {tier.groupName} · {tier.slaTarget}
                    </div>

                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {tier.description}
                    </p>
                  </div>

                  <ul className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {tier.scopeItems.map((bullet, bulletIdx) => (
                      <li
                        key={`${tier.id}-item-${bulletIdx}`}
                        className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300"
                      >
                        <span className="mt-1.5 h-1.5 w-1.5 rounded-xs bg-sky-600 dark:bg-sky-400 shrink-0" />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                  {tier.tickets.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Chamados recentes nesta camada
                      </div>
                      {tier.tickets.slice(0, 2).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onSelectTicket(t.id)}
                          className="w-full flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <span className="min-w-0 truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mr-1.5">
                              {t.code}
                            </span>
                            {t.title}
                          </span>
                          <span
                            className={`font-mono text-[11px] font-semibold shrink-0 ${
                              PRIORITY_META[t.priority].textClass
                            }`}
                          >
                            {t.priority}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => onNavigateModule(tier.targetModule)}
                    className="w-full inline-flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <span>{tier.actionLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Modal de Edição da Estrutura Especializada de Suporte (Master e Administrador) */}
      {editorOpen && canEditTiers && draftTiers[editorActiveTierIdx] && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tier-editor-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditorOpen(false);
          }}
        >
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] shadow-2xl overflow-hidden">
            {/* Cabeçalho do Editor */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#18262C] px-6 py-4">
              <div>
                <div className="text-xs font-semibold text-sky-700 dark:text-[#38BDF8]">
                  Estrutura Especializada de Suporte
                </div>
                <h4
                  id="tier-editor-title"
                  className="font-display text-lg font-bold text-slate-900 dark:text-white"
                >
                  Editar Modelo Visual de Atendimento N1, N2 e N3
                </h4>
              </div>

              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Fechar editor"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#101A1F]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Barra de Escopo (Master global ou por empresa / Administrador apenas sua Matriz e Filiais) */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-[#18262C] bg-slate-50/80 dark:bg-[#080E11] px-6 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="tier-editor-scope"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                >
                  Escopo da edição:
                </label>
                <select
                  id="tier-editor-scope"
                  value={editorTargetScope}
                  onChange={(e) => handleEditorScopeChange(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none"
                >
                  {activeUser.role === 'master' && (
                    <option value="global">
                      Padrão Global do Sistema (Todas as Empresas)
                    </option>
                  )}
                  {accessibleClients.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.code} · {client.name}
                      {client.companyType === 'filial' ? ' (Filial)' : ' (Matriz)'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5" role="tablist">
                {draftTiers.map((tier, idx) => (
                  <button
                    key={tier.id}
                    type="button"
                    role="tab"
                    aria-selected={idx === editorActiveTierIdx}
                    onClick={() => {
                      setEditorActiveTierIdx(idx);
                      setNewScopeBullet('');
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      idx === editorActiveTierIdx
                        ? 'bg-[#10B981] text-white'
                        : 'bg-white dark:bg-[#0B1216] border border-slate-200 dark:border-[#18262C] text-slate-600 dark:text-slate-300 hover:border-[#38BDF8]'
                    }`}
                  >
                    {tier.code} · {tier.level}
                  </button>
                ))}
              </div>
            </div>

            {/* Corpo Rolável com Campos da Camada Selecionada */}
            {(() => {
              const activeTier = draftTiers[editorActiveTierIdx];
              return (
                <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <label className="space-y-1.5 block">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Título da Camada
                      </span>
                      <input
                        type="text"
                        value={activeTier.title}
                        onChange={(e) =>
                          updateDraftTier(editorActiveTierIdx, {
                            title: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Etiqueta do Nível
                      </span>
                      <input
                        type="text"
                        value={activeTier.tierTag}
                        onChange={(e) =>
                          updateDraftTier(editorActiveTierIdx, {
                            tierTag: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Equipe Técnica Vinculada
                      </span>
                      <select
                        value={activeTier.groupId}
                        onChange={(e) =>
                          updateDraftTier(editorActiveTierIdx, {
                            groupId: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                      >
                        {state.groups.map((grp) => (
                          <option key={grp.id} value={grp.id}>
                            {grp.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Meta de SLA Exibida
                      </span>
                      <input
                        type="text"
                        value={activeTier.slaTarget}
                        onChange={(e) =>
                          updateDraftTier(editorActiveTierIdx, {
                            slaTarget: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                      />
                    </label>
                  </div>

                  <label className="space-y-1.5 block">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Descrição Operacional
                    </span>
                    <textarea
                      rows={3}
                      value={activeTier.description}
                      onChange={(e) =>
                        updateDraftTier(editorActiveTierIdx, {
                          description: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                    />
                  </label>

                  {/* Responsabilidades / Itens de Escopo */}
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Atividades e Escopo da Camada ({activeTier.scopeItems.length})
                    </div>
                    <div className="space-y-2">
                      {activeTier.scopeItems.map((bullet, bulletIdx) => (
                        <div
                          key={`edit-bullet-${bulletIdx}`}
                          className="flex items-center gap-2"
                        >
                          <input
                            type="text"
                            value={bullet}
                            onChange={(e) =>
                              handleUpdateScopeBullet(
                                editorActiveTierIdx,
                                bulletIdx,
                                e.target.value
                              )
                            }
                            className="flex-1 rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleMoveScopeBullet(
                                editorActiveTierIdx,
                                bulletIdx,
                                -1
                              )
                            }
                            disabled={bulletIdx === 0}
                            title="Mover para cima"
                            className="rounded-lg border border-slate-200 dark:border-[#18262C] p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white disabled:opacity-35"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleMoveScopeBullet(
                                editorActiveTierIdx,
                                bulletIdx,
                                1
                              )
                            }
                            disabled={
                              bulletIdx === activeTier.scopeItems.length - 1
                            }
                            title="Mover para baixo"
                            className="rounded-lg border border-slate-200 dark:border-[#18262C] p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white disabled:opacity-35"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleRemoveScopeBullet(
                                editorActiveTierIdx,
                                bulletIdx
                              )
                            }
                            title="Remover item"
                            className="rounded-lg border border-slate-200 dark:border-[#18262C] p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={newScopeBullet}
                        onChange={(e) => setNewScopeBullet(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddScopeBullet(editorActiveTierIdx);
                          }
                        }}
                        placeholder="Adicionar nova atividade de escopo..."
                        className="flex-1 rounded-lg border border-dashed border-slate-300 dark:border-[#22353D] bg-slate-50/70 dark:bg-[#080E11] px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddScopeBullet(editorActiveTierIdx)}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-[#101A1F] border border-slate-200 dark:border-[#18262C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#18262C] whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Adicionar
                      </button>
                    </div>
                  </div>

                  {/* Ação do Card & Estilo Visual */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-[#18262C]">
                    <label className="space-y-1.5 block">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Texto do Botão
                      </span>
                      <input
                        type="text"
                        value={activeTier.actionLabel}
                        onChange={(e) =>
                          updateDraftTier(editorActiveTierIdx, {
                            actionLabel: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Módulo de Destino
                      </span>
                      <select
                        value={activeTier.targetModule}
                        onChange={(e) =>
                          updateDraftTier(editorActiveTierIdx, {
                            targetModule: e.target.value as AppModule,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                      >
                        {TIER_MODULE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Cor de Destaque
                      </span>
                      <select
                        value={activeTier.accentColor}
                        onChange={(e) =>
                          updateDraftTier(editorActiveTierIdx, {
                            accentColor: e.target.value as SupportTierModel['accentColor'],
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                      >
                        {Object.entries(TIER_COLOR_STYLES).map(([key, cfg]) => (
                          <option key={key} value={key}>
                            {cfg.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Imagem Ilustrativa */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center pt-2 border-t border-slate-100 dark:border-[#18262C]">
                    <div className="md:col-span-4">
                      <VisualImageFrame
                        src={activeTier.imageSrc}
                        alt={activeTier.imageAlt}
                        fallbackCode={`${activeTier.code} · ${activeTier.level}`}
                        fallbackTitle={activeTier.title}
                        aspectClass="aspect-[16/10]"
                      />
                    </div>
                    <div className="md:col-span-8 space-y-3">
                      <label className="space-y-1.5 block">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Imagem do Modelo Visual
                        </span>
                        <select
                          value={
                            TIER_IMAGE_PRESETS.some(
                              (p) => p.src === activeTier.imageSrc
                            )
                              ? activeTier.imageSrc
                              : 'custom'
                          }
                          onChange={(e) => {
                            if (e.target.value !== 'custom') {
                              updateDraftTier(editorActiveTierIdx, {
                                imageSrc: e.target.value,
                              });
                            }
                          }}
                          className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                        >
                          {TIER_IMAGE_PRESETS.map((preset) => (
                            <option key={preset.src} value={preset.src}>
                              {preset.label}
                            </option>
                          ))}
                          <option value="custom">Caminho ou URL personalizada</option>
                        </select>
                      </label>

                      <label className="space-y-1.5 block">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Caminho / URL da Imagem
                        </span>
                        <input
                          type="text"
                          value={activeTier.imageSrc}
                          onChange={(e) =>
                            updateDraftTier(editorActiveTierIdx, {
                              imageSrc: e.target.value,
                            })
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-3 py-2 font-mono text-[11px] text-slate-900 dark:text-white focus:border-[#34D399] focus:outline-none"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Rodapé de Ações */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-[#18262C] bg-slate-50/80 dark:bg-[#080E11] px-6 py-4">
              <button
                type="button"
                onClick={handleResetTiers}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#18262C] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#101A1F] transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {editorTargetScope === 'global'
                  ? 'Restaurar Padrão Original'
                  : 'Herdar Padrão Global'}
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-[#18262C] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#101A1F] transition-colors whitespace-nowrap"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleSaveTiers}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  Salvar Alterações
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. Bento Assimétrico de Capacidades Multi-Cliente & Governança */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 luminous-card luminous-amber p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" />
              Governança Multi-Empresa & Contratos
            </div>
            <h4 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Carteira de Clientes, Contratos & Matrizes de SLA
            </h4>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
              Cada empresa contratante possui estrutura própria de usuários solicitantes, franquia de horas ou faturamento híbrido, catálogo exclusivo e matrizes P1–P4 auditáveis em tempo real.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-4 border-y border-slate-100 dark:border-[#18262C] py-4">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Clientes Ativos
              </div>
              <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {activeClientsCount}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Contratos Vigentes
              </div>
              <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {state.contracts.filter((c) => c.status === 'active').length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Equipes Técnicas
              </div>
              <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {state.groups.length}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {canAccessModule(activeUser.role, 'clients') && (
              <button
                type="button"
                onClick={() => onNavigateModule('clients')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#10B981] hover:bg-[#059669] px-3.5 py-2 text-xs font-semibold text-white transition-colors shadow-xs"
              >
                Gerenciar Clientes & Contratos
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {canAccessModule(activeUser.role, 'admin') && (
              <button
                type="button"
                onClick={() => onNavigateModule('admin')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-[#18262C] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#101A1F] transition-colors"
              >
                Administração Geral
              </button>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 luminous-card luminous-indigo p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
              <ShoppingBag className="w-3.5 h-3.5" />
              Catálogo, CMDB & Analytics
            </div>
            <h4 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              Acesso Direto aos Módulos Operacionais
            </h4>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Navegue diretamente pelos catálogos por empresa, mapa de infraestrutura CMDB, painel executivo de métricas ou base de conhecimento KEDB.
            </p>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => onNavigateModule('catalog')}
              className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                Catálogo de Serviços ({state.catalog.length} itens)
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateModule('cmdb')}
              className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
            >
              <span className="flex items-center gap-2">
                <Server className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Ativos & Dependências CMDB ({state.assets.length} ICs)
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateModule('dashboard')}
              className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
            >
              <span className="flex items-center gap-2">
                <LayoutDashboard className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                Painel Executivo & Gráficos de SLA
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateModule('knowledge')}
              className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
            >
              <span className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                Base de Conhecimento & KEDB ({state.articles.length} artigos)
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
