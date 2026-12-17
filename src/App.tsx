import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  Activity,
  Bell,
  BookOpen,
  Building2,
  CheckCheck,
  GitPullRequest,
  Globe,
  Home,
  KeyRound,
  LayoutDashboard,
  Layers,
  LogOut,
  Mail,
  Menu,
  Moon,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Plus,
  Search,
  Server,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sun,
  UserCog,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { LoginScreen } from './components/LoginScreen';
import { NewTicketModal } from './components/NewTicketModal';
import { TicketDetailPanel } from './components/TicketDetailPanel';
import { UserAvatar } from './components/UserAvatar';
import { CompanyLogoMark } from './components/CompanyLogo';
import { ItsmProvider, useItsm } from './context/ItsmContext';
import type { AppModule } from './types/itsm';
import { formatDateTimeBr, formatSecondsClock } from './utils/itil';
import { evaluateAssetHealth } from './utils/monitoring';
import {
  canAccessModule,
  getDefaultModuleForRole,
  isMasterRole,
  resolveContextualCompanyForBranding,
  USER_ROLE_SHORT_LABELS,
} from './utils/rbac';

// Módulos carregados sob demanda: cada tela vira um pacote separado e só é
// baixada quando o usuário a abre (ex.: a sala 3D do CMDB e o editor BPMN).
const AdminModule = lazy(() => import('./components/AdminModule').then((m) => ({ default: m.AdminModule })));
const CatalogModule = lazy(() => import('./components/CatalogModule').then((m) => ({ default: m.CatalogModule })));
const ChangesProblemsModule = lazy(() => import('./components/ChangesProblemsModule').then((m) => ({ default: m.ChangesProblemsModule })));
const ClientsModule = lazy(() => import('./components/ClientsModule').then((m) => ({ default: m.ClientsModule })));
const CmdbModule = lazy(() => import('./components/CmdbModule').then((m) => ({ default: m.CmdbModule })));
const DashboardModule = lazy(() => import('./components/DashboardModule').then((m) => ({ default: m.DashboardModule })));
const EmailAlertsSection = lazy(() => import('./components/EmailAlertsSection').then((m) => ({ default: m.EmailAlertsSection })));
const FeedModule = lazy(() => import('./components/FeedModule').then((m) => ({ default: m.FeedModule })));
const GovernanceProcessesModule = lazy(() => import('./components/GovernanceProcessesModule').then((m) => ({ default: m.GovernanceProcessesModule })));
const HomeShowcaseModule = lazy(() => import('./components/HomeShowcaseModule').then((m) => ({ default: m.HomeShowcaseModule })));
const KnowledgeModule = lazy(() => import('./components/KnowledgeModule').then((m) => ({ default: m.KnowledgeModule })));
const MonitoringModule = lazy(() => import('./components/MonitoringModule').then((m) => ({ default: m.MonitoringModule })));
const RequesterPortalModule = lazy(() => import('./components/RequesterPortalModule').then((m) => ({ default: m.RequesterPortalModule })));
const TicketsModule = lazy(() => import('./components/TicketsModule').then((m) => ({ default: m.TicketsModule })));

function ModuleLoadingFallback() {
  return (
    <div role="status" aria-live="polite" className="space-y-4 animate-pulse">
      <div className="h-24 rounded-2xl bg-slate-200/70 dark:bg-white/5" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-28 rounded-2xl bg-slate-200/70 dark:bg-white/5" />
        ))}
      </div>
      <div className="h-72 rounded-2xl bg-slate-200/70 dark:bg-white/5" />
      <span className="sr-only">Carregando módulo…</span>
    </div>
  );
}

const NAV_ITEMS: {
  id: AppModule;
  label: string;
  section: 'Colaboração & Serviço' | 'Governança & TI';
  icon: React.ComponentType<{ className?: string }>;
  tileClass: string;
}[] = [
  {
    id: 'home',
    label: 'Início · Modelo Visual',
    section: 'Colaboração & Serviço',
    icon: Home,
    tileClass: 'icon-tile-cyan',
  },
  {
    id: 'dashboard',
    label: 'Dashboard Geral',
    section: 'Colaboração & Serviço',
    icon: LayoutDashboard,
    tileClass: 'icon-tile-cyan',
  },
  {
    id: 'feed',
    label: 'Feed de Operações',
    section: 'Colaboração & Serviço',
    icon: Newspaper,
    tileClass: 'icon-tile-indigo',
  },
  {
    id: 'tickets',
    label: 'Chamados & Kanban',
    section: 'Colaboração & Serviço',
    icon: Layers,
    tileClass: 'icon-tile-amber',
  },
  {
    id: 'portal',
    label: 'Portal & Status Page',
    section: 'Colaboração & Serviço',
    icon: Globe,
    tileClass: 'icon-tile-emerald',
  },
  {
    id: 'clients',
    label: 'Clientes & Contratos',
    section: 'Colaboração & Serviço',
    icon: Building2,
    tileClass: 'icon-tile-emerald',
  },
  {
    id: 'catalog',
    label: 'Catálogo de Serviços',
    section: 'Colaboração & Serviço',
    icon: ShoppingBag,
    tileClass: 'icon-tile-violet',
  },
  {
    id: 'monitoring',
    label: 'Monitoramento & Conectividade',
    section: 'Governança & TI',
    icon: Activity,
    tileClass: 'icon-tile-cyan',
  },
  {
    id: 'cmdb',
    label: 'Ativos & CMDB',
    section: 'Governança & TI',
    icon: Server,
    tileClass: 'icon-tile-cyan',
  },
  {
    id: 'changes',
    label: 'Mudanças & Problemas',
    section: 'Governança & TI',
    icon: GitPullRequest,
    tileClass: 'icon-tile-violet',
  },
  {
    id: 'governance',
    label: 'Processos & Governança',
    section: 'Governança & TI',
    icon: ShieldCheck,
    tileClass: 'icon-tile-emerald',
  },
  {
    id: 'knowledge',
    label: 'Base de Conhecimento',
    section: 'Governança & TI',
    icon: BookOpen,
    tileClass: 'icon-tile-emerald',
  },
  {
    id: 'alerts',
    label: 'Alertas & Omnichannel',
    section: 'Governança & TI',
    icon: Mail,
    tileClass: 'icon-tile-amber',
  },
  {
    id: 'admin',
    label: 'Administração Geral',
    section: 'Governança & TI',
    icon: Settings,
    tileClass: 'icon-tile-indigo',
  },
];

const MODULE_TITLES: Record<AppModule, { title: string; subtitle: string }> = {
  home: {
    title: 'Portal Modelo de Service Desk ITIL',
    subtitle: 'Arquitetura visual de atendimento em camadas N1, N2 e N3, fluxos de escalonamento e operação multi-cliente',
  },
  feed: {
    title: 'Feed Corporativo & Operações',
    subtitle: 'Stream em tempo real de comunicados de TI, incidentes críticos, jornada e tarefas do dia',
  },
  dashboard: {
    title: 'Painel Executivo de Operações',
    subtitle: 'Monitoramento de SLA, carteira de clientes, contratos e saúde de serviços Tier 1',
  },
  tickets: {
    title: 'Chamados & Quadro Kanban',
    subtitle: 'Kanban visual por estágio, visão por prazo de SLA e fila ITIL multi-cliente',
  },
  clients: {
    title: 'Clientes, Contratos & Níveis de Serviço',
    subtitle: 'Cadastro de empresas clientes, usuários solicitantes, catálogos exclusivos, franquias e matrizes de SLA',
  },
  catalog: {
    title: 'Catálogo de Serviços Corporativos',
    subtitle: 'Autoatendimento estruturado por empresa cliente com fluxos de aprovação e SLA dedicado',
  },
  cmdb: {
    title: 'CMDB & Inventário de Ativos',
    subtitle: 'Topologia de dependências, análise de impacto por cliente e ciclo de vida',
  },
  monitoring: {
    title: 'Monitoramento & Conectividade de Equipamentos',
    subtitle: 'Dashboard em tempo real de CPU, memória, temperatura, sondas TCP/HTTP, thresholds e manifestos de coleta',
  },
  changes: {
    title: 'Gestão de Mudanças (CAB) & Problemas',
    subtitle: 'Aprovações colegiadas, janelas técnicas e análise de causa raiz',
  },
  governance: {
    title: 'Processos de Governança, Risco & Conformidade',
    subtitle: 'Exceções de política com expiração, revisão periódica de acessos, CAPA e trilha de auditoria imutável',
  },
  knowledge: {
    title: 'Base de Conhecimento & Erros Conhecidos',
    subtitle: 'Documentação operacional, KEDB e procedimentos padronizados',
  },
  portal: {
    title: 'Portal do Solicitante & Status Pública',
    subtitle: 'Acompanhamento de chamados por empresa cliente, pesquisa CSAT, catálogo rápido e disponibilidade em tempo real',
  },
  alerts: {
    title: 'Central Omnichannel, ChatOps & Alertas',
    subtitle: 'Microsoft 365 / Outlook, gateway de e-mail inbound, conectores Teams/Slack/WhatsApp e auditoria de disparos',
  },
  admin: {
    title: 'Central de Administração & Configurações',
    subtitle: 'Gestão completa de empresas clientes, contratos, matrizes de SLA, catálogo, usuários, equipes, automações e sistema',
  },
};

interface WorkspaceShellProps {
  darkMode: boolean;
  onToggleDarkMode: (next?: boolean) => void;
}

function WorkspaceShell({ darkMode, onToggleDarkMode }: WorkspaceShellProps) {
  const {
    state,
    activeUser,
    nowMs,
    wsConnected,
    serverSyncStatus,
    passwordStatusByUserId,
    toggleShift,
    setActiveClientFilter,
    switchAuthenticatedUser,
    logoutSession,
    setUserPasswordOnServer,
    markNotificationRead,
    markAllNotificationsRead,
  } = useItsm();
  const [activeModule, setActiveModule] = useState<AppModule>(() =>
    getDefaultModuleForRole(activeUser.role)
  );
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [newTicketOpen, setNewTicketOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [userSwitcherOpen, setUserSwitcherOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  // Modal: Alterar Minha Senha
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdFeedback, setPwdFeedback] = useState<{
    ok: boolean;
    msg: string;
  } | null>(null);
  const [pwdSaving, setPwdSaving] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const openTicketsCount = useMemo(
    () =>
      state.tickets.filter(
        (t) =>
          (state.activeClientFilter === 'all' ||
            t.clientId === state.activeClientFilter) &&
          t.status !== 'resolved' &&
          t.status !== 'closed'
      ).length,
    [state.tickets, state.activeClientFilter]
  );

  const activeClientObj = useMemo(
    () =>
      state.activeClientFilter === 'all'
        ? null
        : state.clients.find((c) => c.id === state.activeClientFilter) ?? null,
    [state.clients, state.activeClientFilter]
  );

  const pendingCabCount = useMemo(
    () => state.changes.filter((c) => c.stage === 'cab_review').length,
    [state.changes]
  );

  const pendingGovernanceCount = useMemo(
    () =>
      state.governanceProcesses.filter((p) =>
        [
          'risk_review',
          'pending_approval',
          'in_review',
          'remediation_pending',
          'cab_review',
          'awaiting_verification',
          'overdue',
          'expired',
        ].includes(p.status)
      ).length,
    [state.governanceProcesses]
  );

  const monitoringAlertCount = useMemo(
    () =>
      state.assets.filter((a) => {
        if (
          state.activeClientFilter !== 'all' &&
          a.clientId !== state.activeClientFilter
        ) {
          return false;
        }
        const evalResult = evaluateAssetHealth(a);
        return evalResult.level === 'critical' || evalResult.level === 'unreachable';
      }).length,
    [state.assets, state.activeClientFilter]
  );

  const shiftSeconds = useMemo(() => {
    let total = state.shiftAccumulatedSeconds;
    if (state.shiftStartedAt) {
      total += Math.max(
        0,
        Math.floor(
          (nowMs - new Date(state.shiftStartedAt).getTime()) / 1000
        )
      );
    }
    return total;
  }, [state.shiftAccumulatedSeconds, state.shiftStartedAt, nowMs]);

  const currentMeta = MODULE_TITLES[activeModule];

  const isRequesterSession = activeUser.role === 'requester';
  const canSwitchProfile = isMasterRole(activeUser.role);

  useEffect(() => {
    if (!canAccessModule(activeUser.role, activeModule)) {
      setActiveModule(getDefaultModuleForRole(activeUser.role));
    }
  }, [activeUser.role, activeModule]);

  useEffect(() => {
    if (!canSwitchProfile && userSwitcherOpen) {
      setUserSwitcherOpen(false);
    }
  }, [canSwitchProfile, userSwitcherOpen]);

  const unreadNotifications = useMemo(
    () => state.notifications.filter((n) => !n.read),
    [state.notifications]
  );

  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => canAccessModule(activeUser.role, item.id)),
    [activeUser.role]
  );

  const activeUserCompany = useMemo(
    () =>
      activeUser.clientId
        ? state.clients.find((c) => c.id === activeUser.clientId) ?? null
        : null,
    [state.clients, activeUser.clientId]
  );

  const contextualBranding = useMemo(
    () => resolveContextualCompanyForBranding(state, activeUser),
    [state, activeUser]
  );

  const handleOpenTicket = (ticketId: string) => {
    setSelectedTicketId(ticketId);
  };

  const handleUpdateOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdFeedback(null);
    if (newPwd.length < 8) {
      setPwdFeedback({
        ok: false,
        msg: 'A nova senha deve ter no mínimo 8 caracteres.',
      });
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdFeedback({
        ok: false,
        msg: 'A confirmação de senha não confere.',
      });
      return;
    }
    setPwdSaving(true);
    const res = await setUserPasswordOnServer(
      activeUser.id,
      newPwd,
      currentPwd || undefined
    );
    setPwdSaving(false);
    if (!res.ok) {
      setPwdFeedback({
        ok: false,
        msg: res.error || 'Não foi possível atualizar a senha.',
      });
      return;
    }
    setCurrentPwd('');
    setNewPwd('');
    setConfirmPwd('');
    setPwdFeedback({
      ok: true,
      msg: 'Senha atualizada com sucesso no servidor.',
    });
  };

  const renderNavContent = (isCollapsed: boolean) => (
    <div className="flex h-full flex-col justify-between bg-[#080E11] border-r border-[#18262C] text-slate-300 select-none">
      <div className="space-y-4 overflow-y-auto pb-3">
        {/* Marca Vértice + Logo da Empresa ao lado do Logo do Sistema */}
        <div className="px-3 pt-3 pb-1 shrink-0">
          <div
            className={`flex ${
              isCollapsed
                ? 'flex-col items-center gap-2 px-2 py-2.5'
                : 'items-center justify-between gap-2 px-3 py-2.5'
            } rounded-xl border border-[#18262C] bg-[#0B1216]`}
          >
            {isCollapsed ? (
              <div className="flex items-center justify-center gap-1">
                <div
                  title="Vértice ITSM"
                  className="w-5 h-5 rounded-md bg-gradient-to-br from-[#34D399] to-[#059669] flex items-center justify-center text-white font-display font-bold text-[10px] shrink-0"
                >
                  V
                </div>
                {contextualBranding && (
                  <CompanyLogoMark
                    company={contextualBranding.company}
                    logoSrc={contextualBranding.logoUrl}
                    size="xs"
                    variant="sidebar_lockup"
                    className="!w-5 !h-5 !rounded-md"
                  />
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#34D399] to-[#059669] flex items-center justify-center text-white font-display font-bold text-sm shrink-0 shadow-[0_4px_12px_-4px_rgba(16,185,129,0.5)]">
                  V
                </div>

                {contextualBranding && (
                  <>
                    <span
                      className="h-5 w-px bg-white/15 shrink-0"
                      aria-hidden="true"
                    />
                    <CompanyLogoMark
                      company={contextualBranding.company}
                      logoSrc={contextualBranding.logoUrl}
                      size="sm"
                      variant="sidebar_lockup"
                    />
                  </>
                )}

                <div className="min-w-0 flex-1">
                  <div className="font-display text-[14px] font-bold tracking-tight text-white whitespace-nowrap truncate leading-tight">
                    Vértice ITSM
                  </div>
                  {contextualBranding && (
                    <div
                      title={contextualBranding.company.name}
                      className="text-[10px] font-medium text-slate-400 truncate leading-tight mt-0.5"
                    >
                      {contextualBranding.company.name}
                    </div>
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              aria-label={isCollapsed ? 'Expandir menu' : 'Recolher menu'}
              className="hidden lg:inline-flex rounded-lg p-1.5 text-slate-400 hover:bg-[#101A1F] hover:text-slate-100 transition-colors shrink-0"
            >
              {isCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:bg-[#101A1F] shrink-0"
              aria-label="Fechar menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navegação Agrupada com blocos de ícone coloridos e destaque esmeralda */}
        <nav aria-label="Navegação Principal" className="px-2.5 space-y-5">
          {(['Colaboração & Serviço', 'Governança & TI'] as const).map(
            (sectionName) => {
              const sectionItems = visibleNavItems.filter(
                (item) => item.section === sectionName
              );
              if (sectionItems.length === 0) return null;
              return (
                <div key={sectionName} className="space-y-1">
                  {!isCollapsed && (
                    <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400/75">
                      {sectionName}
                    </div>
                  )}
                  {sectionItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeModule === item.id;
                    const count =
                      item.id === 'tickets'
                        ? openTicketsCount
                        : item.id === 'monitoring'
                          ? monitoringAlertCount
                          : item.id === 'changes'
                            ? pendingCabCount
                            : item.id === 'governance'
                              ? pendingGovernanceCount
                              : null;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={isCollapsed ? item.label : undefined}
                        onClick={() => {
                          setActiveModule(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`group w-full flex items-center ${
                          isCollapsed ? 'justify-center px-1.5' : 'justify-between px-2.5'
                        } gap-2.5 rounded-xl py-1.5 text-xs font-medium transition-all whitespace-nowrap ${
                          isActive
                            ? 'bg-gradient-to-r from-[#34D399]/75 via-[#10B981]/45 to-[#0B1216]/85 border border-emerald-400/40 text-white font-semibold shadow-[0_6px_22px_-8px_rgba(16,185,129,0.5)]'
                            : 'border border-transparent text-slate-300 hover:bg-[#101A1F] hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0 truncate">
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-transform group-hover:scale-[1.03] ${item.tileClass}`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </span>
                          {!isCollapsed && (
                            <span className="truncate">{item.label}</span>
                          )}
                        </span>
                        {!isCollapsed && count !== null && count > 0 && (
                          <span
                            className={`font-mono text-[11px] tabular-nums ${
                              isActive ? 'text-white/95' : 'text-slate-400'
                            }`}
                          >
                            {count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            }
          )}
        </nav>
      </div>

      {/* Rodapé do Sidebar: Perfil Autenticado, Senha, Logout & Tema */}
      <div className="border-t border-white/10 dark:border-slate-800/80 p-2.5 space-y-2 shrink-0 relative">
        {canSwitchProfile ? (
          <button
            type="button"
            onClick={() => setUserSwitcherOpen((v) => !v)}
            title={`Alternar visão de perfil (${activeUser.name})`}
            className={`w-full flex items-center ${
              isCollapsed ? 'justify-center' : ''
            } gap-2.5 rounded-lg p-2 hover:bg-white/10 text-left transition-colors`}
          >
            <UserAvatar user={activeUser} size="sm" />
            {!isCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white truncate">
                  {activeUser.name}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {USER_ROLE_SHORT_LABELS[activeUser.role]} ·{' '}
                  {activeUserCompany
                    ? activeUserCompany.name
                    : activeUser.department}
                </div>
              </div>
            )}
            {!isCollapsed && (
              <UserCog className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            )}
          </button>
        ) : (
          <div
            className={`w-full flex items-center ${
              isCollapsed ? 'justify-center' : ''
            } gap-2.5 rounded-lg p-2`}
          >
            <UserAvatar user={activeUser} size="sm" />
            {!isCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white truncate">
                  {activeUser.name}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {USER_ROLE_SHORT_LABELS[activeUser.role]} ·{' '}
                  {activeUser.role === 'admin' && activeUserCompany
                    ? `${activeUserCompany.name} (Matriz/Filiais)`
                    : activeUserCompany
                      ? activeUserCompany.name
                      : activeUser.department}
                </div>
              </div>
            )}
          </div>
        )}

        {canSwitchProfile && userSwitcherOpen && (
          <div className="absolute bottom-32 left-2.5 right-2.5 z-50 max-h-72 overflow-y-auto rounded-xl border border-[#18262C] bg-[#0B1216] p-2 shadow-2xl space-y-1">
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              Alternar Sessão (Acesso Master)
            </div>
            {state.users.map((u) => {
              const cli = state.clients.find((c) => c.id === u.clientId);
              const isCurrent = u.id === activeUser.id;
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={async () => {
                    await switchAuthenticatedUser(u.id);
                    setActiveModule(getDefaultModuleForRole(u.role));
                    setUserSwitcherOpen(false);
                  }}
                  className={`w-full text-left rounded-lg px-2.5 py-2 text-xs transition-colors ${
                    isCurrent
                      ? 'bg-[#10B981]/20 text-white border border-emerald-400/45'
                      : 'text-slate-200 hover:bg-[#101A1F]'
                  }`}
                >
                  <div className="font-semibold truncate">{u.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {USER_ROLE_SHORT_LABELS[u.role]} ·{' '}
                    {cli ? cli.name : u.department}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Ações da Conta: Alterar Senha & Sair */}
        <div
          className={`flex ${isCollapsed ? 'flex-col gap-1' : 'items-center gap-1.5'}`}
        >
          <button
            type="button"
            onClick={() => {
              setPwdFeedback(null);
              setPasswordModalOpen(true);
            }}
            title="Alterar minha senha"
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-white/10 transition-colors"
          >
            <KeyRound className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            {!isCollapsed && <span>Minha Senha</span>}
          </button>
          <button
            type="button"
            onClick={() => void logoutSession()}
            title="Encerrar sessão (Sair)"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!isCollapsed && <span>Sair</span>}
          </button>
        </div>

        {isCollapsed ? (
          <button
            type="button"
            onClick={() => onToggleDarkMode()}
            title={darkMode ? 'Mudar para Modo Claro' : 'Mudar para Modo Escuro'}
            aria-label={darkMode ? 'Mudar para Modo Claro' : 'Mudar para Modo Escuro'}
            className="w-full flex items-center justify-center rounded-lg px-2.5 py-2 text-xs text-slate-300 hover:bg-white/10 hover:text-white"
          >
            {darkMode ? (
              <Sun className="w-4 h-4 text-amber-300" />
            ) : (
              <Moon className="w-4 h-4 text-sky-300" />
            )}
          </button>
        ) : (
          <div
            role="group"
            aria-label="Aparência da interface"
            className="grid grid-cols-2 gap-1 rounded-lg bg-white/5 p-1 border border-white/10"
          >
            <button
              type="button"
              onClick={() => onToggleDarkMode(false)}
              className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                !darkMode
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              Claro
            </button>
            <button
              type="button"
              onClick={() => onToggleDarkMode(true)}
              className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                darkMode
                  ? 'bg-[#10B981] text-white shadow-xs font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              Escuro
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#EEF4F6] text-slate-900 dark:bg-[#060A0D] dark:text-slate-100">
      {/* Sidebar Desktop */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-200 ${
          sidebarCollapsed ? 'w-16' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">
          {renderNavContent(sidebarCollapsed)}
        </div>
      </aside>

      {/* Drawer Mobile */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 h-full">
            {renderNavContent(false)}
          </aside>
        </div>
      )}

      {/* Área Principal */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Emerald Obsidian */}
        <header className="sticky top-0 z-30 h-14 border-b border-slate-200/90 dark:border-[#18262C] bg-white/95 dark:bg-[#080E11]/95 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir navegação"
              className="lg:hidden rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#101A1F]"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="hidden sm:inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                <span className="w-5 h-5 rounded-md bg-gradient-to-br from-[#34D399] to-[#059669] inline-flex items-center justify-center text-white font-display font-bold text-[10px]">
                  V
                </span>
                Vértice ITSM
              </span>
              {contextualBranding && (
                <>
                  <span
                    className="hidden sm:inline h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <CompanyLogoMark
                      company={contextualBranding.company}
                      logoSrc={contextualBranding.logoUrl}
                      size="xs"
                    />
                    <span className="hidden sm:inline font-medium text-slate-800 dark:text-slate-100 truncate max-w-[170px]">
                      {contextualBranding.company.name}
                    </span>
                    {canSwitchProfile && state.activeClientFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setActiveClientFilter('all')}
                        title="Voltar para visão global (Todas as Empresas)"
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                </>
              )}
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {currentMeta.title}
              </span>
            </div>
          </div>

          <div className="hidden md:flex items-center relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Buscar chamados, feed, ICs ou artigos..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50/90 pl-8 pr-16 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:bg-white focus:outline-none dark:border-slate-700/80 dark:bg-slate-950/80 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-950"
            />
            {globalSearch ? (
              <button
                type="button"
                onClick={() => setGlobalSearch('')}
                aria-label="Limpar busca"
                className="absolute right-12 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title="Abrir Paleta de Comandos (Ctrl+K / ⌘K)"
              className="absolute right-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-cyan-400"
            >
              ⌘K
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            {/* Telemetria real de WebSocket + Persistência */}
            <div
              title={
                wsConnected
                  ? 'WebSocket em tempo real ativo'
                  : 'Reconectando WebSocket / Persistência local ativa'
              }
              className="hidden xl:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-300"
            >
              {wsConnected ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-500" />
              )}
              <span>
                {serverSyncStatus === 'saving'
                  ? 'Sincronizando...'
                  : wsConnected
                    ? 'Tempo Real'
                    : 'Local'}
              </span>
            </div>

            {/* Central de Notificações */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((v) => !v)}
                aria-label="Notificações do workspace"
                className="relative inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 p-2 text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications.length > 0 && (
                  <span className="ml-1 font-mono text-[10px] font-bold tabular-nums text-cyan-600 dark:text-cyan-400">
                    {unreadNotifications.length}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 top-11 z-50 w-80 sm:w-96 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Notificações ({unreadNotifications.length} não lidas)
                    </span>
                    <button
                      type="button"
                      onClick={() => markAllNotificationsRead()}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:text-sky-700 dark:text-cyan-400"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      Marcar tudo
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {state.notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        Nenhuma notificação recente.
                      </div>
                    ) : (
                      state.notifications.slice(0, 12).map((notif) => (
                        <button
                          key={notif.id}
                          type="button"
                          onClick={() => {
                            markNotificationRead(notif.id);
                            if (notif.module) {
                              setActiveModule(notif.module);
                            }
                            if (
                              notif.module === 'tickets' &&
                              notif.entityId
                            ) {
                              setSelectedTicketId(notif.entityId);
                            }
                            setNotificationsOpen(false);
                          }}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors ${
                            notif.read
                              ? 'opacity-70'
                              : 'bg-sky-50/40 dark:bg-sky-950/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs font-semibold truncate ${
                                notif.severity === 'critical'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : notif.severity === 'warning'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {notif.title}
                            </span>
                            <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                              {formatDateTimeBr(notif.createdAt)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {notif.message}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Alternador Rápido Modo Claro / Escuro */}
            <div
              role="group"
              aria-label="Alternar modo claro e escuro"
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-950 p-0.5"
            >
              <button
                type="button"
                onClick={() => onToggleDarkMode(false)}
                title="Modo Claro"
                aria-label="Ativar modo claro"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  !darkMode
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Sun className="w-3.5 h-3.5 text-amber-500" />
                <span className="hidden xl:inline">Claro</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleDarkMode(true)}
                title="Modo Escuro"
                aria-label="Ativar modo escuro"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  darkMode
                    ? 'bg-slate-800 text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Moon className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden xl:inline">Escuro</span>
              </button>
            </div>

            {!isRequesterSession && (
              <button
                type="button"
                onClick={toggleShift}
                className={`hidden sm:inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  state.shiftStartedAt
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/60'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {state.shiftStartedAt ? (
                  <Pause className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                )}
                <span>{state.shiftStartedAt ? 'Em Turno' : 'Iniciar Turno'}</span>
                <span className="font-mono tabular-nums font-semibold">
                  {formatSecondsClock(shiftSeconds)}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setNewTicketOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 shadow-[0_4px_14px_-4px_rgba(16,185,129,0.55)]"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Chamado
            </button>
          </div>
        </header>

        {/* Conteúdo Principal */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto space-y-6">
          <div className="border-b border-slate-200/90 dark:border-slate-800/90 pb-4 flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0 max-w-3xl">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {currentMeta.title}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {currentMeta.subtitle}
              </p>
            </div>

            {!isRequesterSession &&
              activeModule !== 'clients' &&
              activeModule !== 'admin' && (
              <div className="flex items-center gap-2 shrink-0">
                <label
                  htmlFor="global-client-filter"
                  className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Building2 className="w-3.5 h-3.5 text-sky-600" />
                  Carteira:
                </label>
                <select
                  id="global-client-filter"
                  value={state.activeClientFilter}
                  onChange={(e) => setActiveClientFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="all">
                    {activeUser.role === 'admin'
                      ? `Matriz & Filiais (${state.clients.length})`
                      : `Todas as Empresas (${state.clients.length})`}
                  </option>
                  {state.clients.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.code} · {client.name}
                      {client.companyType === 'filial' ? ' (Filial)' : ''}
                    </option>
                  ))}
                </select>
                {activeClientObj && (
                  <button
                    type="button"
                    onClick={() => setActiveClientFilter('all')}
                    className="text-[11px] font-medium text-sky-600 hover:text-sky-700 dark:text-sky-400 whitespace-nowrap"
                  >
                    Ver todas
                  </button>
                )}
              </div>
            )}
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={activeModule}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-6"
            >
              <Suspense fallback={<ModuleLoadingFallback />}>
              {activeModule === 'home' && (
                <HomeShowcaseModule
                  onOpenNewTicket={() => setNewTicketOpen(true)}
                  onNavigateModule={setActiveModule}
                  onSelectTicket={handleOpenTicket}
                />
              )}

              {activeModule === 'feed' && (
                <FeedModule
                  onSelectTicket={handleOpenTicket}
                  onNavigateModule={setActiveModule}
                  globalSearch={globalSearch}
                />
              )}

              {activeModule === 'dashboard' && (
                <DashboardModule
                  onNavigateModule={setActiveModule}
                  onSelectTicket={handleOpenTicket}
                />
              )}

              {activeModule === 'tickets' && (
                <TicketsModule
                  selectedTicketId={selectedTicketId}
                  onSelectTicket={handleOpenTicket}
                  onOpenNewTicket={() => setNewTicketOpen(true)}
                  globalSearch={globalSearch}
                />
              )}

              {activeModule === 'portal' && (
                <RequesterPortalModule
                  onSelectTicket={handleOpenTicket}
                  onOpenNewTicket={() => setNewTicketOpen(true)}
                />
              )}

              {activeModule === 'clients' && (
                <ClientsModule
                  onSelectTicket={handleOpenTicket}
                  onNavigateModule={setActiveModule}
                  globalSearch={globalSearch}
                />
              )}

              {activeModule === 'catalog' && (
                <CatalogModule
                  onTicketCreated={(id) => {
                    setSelectedTicketId(id);
                    setActiveModule('tickets');
                  }}
                  globalSearch={globalSearch}
                />
              )}

              {activeModule === 'cmdb' && (
                <CmdbModule
                  globalSearch={globalSearch}
                  onSelectTicket={handleOpenTicket}
                />
              )}

              {activeModule === 'monitoring' && (
                <MonitoringModule
                  globalSearch={globalSearch}
                  onSelectTicket={handleOpenTicket}
                />
              )}

              {activeModule === 'changes' && (
                <ChangesProblemsModule
                  onSelectTicket={handleOpenTicket}
                  onOpenGovernance={() => setActiveModule('governance')}
                />
              )}

              {activeModule === 'governance' && (
                <GovernanceProcessesModule
                  onSelectTicket={handleOpenTicket}
                  onNavigateModule={setActiveModule}
                  globalSearch={globalSearch}
                />
              )}

              {activeModule === 'knowledge' && (
                <KnowledgeModule globalSearch={globalSearch} />
              )}

              {activeModule === 'alerts' && <EmailAlertsSection />}

              {activeModule === 'admin' && (
                <AdminModule onNavigateModule={setActiveModule} />
              )}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Slider 360° do Chamado */}
      <AnimatePresence>
        {selectedTicketId && (
          <TicketDetailPanel
            ticketId={selectedTicketId}
            onClose={() => setSelectedTicketId(null)}
            onSelectTicket={(id) => setSelectedTicketId(id)}
          />
        )}
      </AnimatePresence>

      {/* Modal Novo Chamado */}
      <NewTicketModal
        open={newTicketOpen}
        onClose={() => setNewTicketOpen(false)}
        onCreated={(id) => {
          if (activeModule !== 'portal') {
            setActiveModule('tickets');
          }
          setSelectedTicketId(id);
        }}
      />

      {/* Paleta Global de Comandos (Ctrl+K / ⌘K) */}
      <CommandPaletteModal
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        navItems={visibleNavItems}
        darkMode={darkMode}
        onToggleDarkMode={() => onToggleDarkMode()}
        onNavigateModule={setActiveModule}
        onOpenNewTicket={() => setNewTicketOpen(true)}
        onSelectTicket={handleOpenTicket}
      />

      {/* Modal: Alterar Minha Senha */}
      {passwordModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-minha-senha-titulo"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <div>
                <h2
                  id="modal-minha-senha-titulo"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  Alterar Minha Senha
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeUser.name} ({activeUser.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModalOpen(false)}
                aria-label="Fechar"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateOwnPassword} className="p-5 space-y-3.5 text-xs">
              {pwdFeedback && (
                <div
                  className={`rounded-lg border px-3 py-2 font-medium ${
                    pwdFeedback.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
                  }`}
                >
                  {pwdFeedback.msg}
                </div>
              )}

              {!isMasterRole(activeUser.role) &&
                activeUser.role !== 'admin' &&
                passwordStatusByUserId[activeUser.id] && (
                  <label className="block space-y-1">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Senha Atual
                    </span>
                    <input
                      type="password"
                      required
                      value={currentPwd}
                      onChange={(e) => setCurrentPwd(e.target.value)}
                      placeholder="Digite sua senha atual"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </label>
                )}

              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Nova Senha (mínimo 8 caracteres)
                </span>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  placeholder="Crie uma nova senha"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Confirmar Nova Senha
                </span>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  placeholder="Repita a nova senha"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordModalOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 font-medium"
                >
                  Fechar
                </button>
                <button
                  type="submit"
                  disabled={pwdSaving}
                  className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                >
                  {pwdSaving ? 'Salvando...' : 'Atualizar Senha'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function AuthGate({
  darkMode,
  onToggleDarkMode,
}: {
  darkMode: boolean;
  onToggleDarkMode: (next?: boolean) => void;
}) {
  const { authStatus } = useItsm();

  if (authStatus === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#EEF4F6] dark:bg-[#060A0D] text-slate-700 dark:text-slate-200">
        <div className="flex items-center gap-3 text-sm font-medium">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#34D399] to-[#059669] flex items-center justify-center text-white font-display font-bold text-sm">
            V
          </div>
          <span>Validando sessão corporativa...</span>
        </div>
      </div>
    );
  }

  if (authStatus === 'unauthenticated') {
    return (
      <LoginScreen
        darkMode={darkMode}
        onToggleDarkMode={() => onToggleDarkMode()}
      />
    );
  }

  return (
    <WorkspaceShell darkMode={darkMode} onToggleDarkMode={onToggleDarkMode} />
  );
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('vertice_theme');
      if (saved === 'light') return false;
      return true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('vertice_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  const handleToggleDarkMode = (next?: boolean) => {
    setDarkMode((prev) => (typeof next === 'boolean' ? next : !prev));
  };

  return (
    <MotionConfig reducedMotion="user">
      <ItsmProvider>
        <AuthGate darkMode={darkMode} onToggleDarkMode={handleToggleDarkMode} />
      </ItsmProvider>
    </MotionConfig>
  );
}
