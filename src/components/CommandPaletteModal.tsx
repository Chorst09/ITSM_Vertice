import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Building2,
  Command,
  Flame,
  Layers,
  Moon,
  Plus,
  Search,
  Server,
  Sun,
  X,
} from 'lucide-react';
import { useItsm } from '../context/ItsmContext';
import type { AppModule } from '../types/itsm';
import { PRIORITY_META, TICKET_STATUS_LABELS } from '../utils/itil';

interface CommandPaletteItem {
  id: string;
  group: 'Ações Rápidas' | 'Módulos' | 'Chamados' | 'Ativos CMDB' | 'Clientes & KB';
  title: string;
  subtitle: string;
  badge?: string;
  icon: React.ComponentType<{ className?: string }>;
  onExecute: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  navItems: Array<{
    id: AppModule;
    label: string;
    section: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onNavigateModule: (module: AppModule) => void;
  onOpenNewTicket: () => void;
  onSelectTicket: (ticketId: string) => void;
}

export function CommandPaletteModal({
  open,
  onClose,
  navItems,
  darkMode,
  onToggleDarkMode,
  onNavigateModule,
  onOpenNewTicket,
  onSelectTicket,
}: CommandPaletteModalProps) {
  const { state, activeUser, runBatchReachabilityProbe } = useItsm();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const isRequester = activeUser.role === 'requester';

  const allItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [];

    items.push({
      id: 'act-new-ticket',
      group: 'Ações Rápidas',
      title: 'Abrir Novo Chamado ou Requisição',
      subtitle: 'Criar atendimento com cálculo automático de SLA e matriz ITIL',
      badge: 'Ação',
      icon: Plus,
      onExecute: () => {
        onOpenNewTicket();
        onClose();
      },
    });

    if (!isRequester) {
      items.push({
        id: 'act-probe-all',
        group: 'Ações Rápidas',
        title: 'Executar Varredura de Sondas em Lote',
        subtitle: 'Testar reachability TCP/HTTP nos equipamentos do CMDB',
        badge: 'ITOM',
        icon: Activity,
        onExecute: () => {
          void runBatchReachabilityProbe();
          onNavigateModule('monitoring');
          onClose();
        },
      });
    }

    items.push({
      id: 'act-theme',
      group: 'Ações Rápidas',
      title: darkMode ? 'Alternar para Modo Claro' : 'Alternar para Modo Escuro',
      subtitle: 'Atualizar tema visual do workspace',
      badge: 'Tema',
      icon: darkMode ? Sun : Moon,
      onExecute: () => {
        onToggleDarkMode();
        onClose();
      },
    });

    for (const nav of navItems) {
      items.push({
        id: `nav-${nav.id}`,
        group: 'Módulos',
        title: nav.label,
        subtitle: nav.section,
        badge: 'Módulo',
        icon: nav.icon,
        onExecute: () => {
          onNavigateModule(nav.id);
          onClose();
        },
      });
    }

    const visibleTickets = isRequester
      ? state.tickets.filter(
          (t) =>
            t.requesterId === activeUser.id ||
            (activeUser.clientId && t.clientId === activeUser.clientId)
        )
      : state.tickets;

    for (const t of visibleTickets) {
      const cli = state.clients.find((c) => c.id === t.clientId);
      items.push({
        id: `tkt-${t.id}`,
        group: 'Chamados',
        title: `${t.code} · ${t.title}`,
        subtitle: `${cli?.name ?? 'Cliente'} · ${TICKET_STATUS_LABELS[t.status]} · ${PRIORITY_META[t.priority].short}`,
        badge: t.isMajorIncident ? 'MAJOR' : t.priority,
        icon: t.isMajorIncident ? Flame : Layers,
        onExecute: () => {
          onSelectTicket(t.id);
          onClose();
        },
      });
    }

    if (!isRequester) {
      for (const a of state.assets) {
        items.push({
          id: `ast-${a.id}`,
          group: 'Ativos CMDB',
          title: `${a.tag} · ${a.name}`,
          subtitle: `${a.ipOrEndpoint} · ${a.location}`,
          badge: a.criticality.toUpperCase(),
          icon: Server,
          onExecute: () => {
            onNavigateModule('monitoring');
            onClose();
          },
        });
      }

      for (const c of state.clients) {
        items.push({
          id: `cli-${c.id}`,
          group: 'Clientes & KB',
          title: `${c.code} · ${c.name}`,
          subtitle: `${c.segment} · ${c.serviceTier}`,
          badge: 'Cliente',
          icon: Building2,
          onExecute: () => {
            onNavigateModule('clients');
            onClose();
          },
        });
      }
    }

    for (const kb of state.articles) {
      items.push({
        id: `kb-${kb.id}`,
        group: 'Clientes & KB',
        title: `${kb.code} · ${kb.title}`,
        subtitle: kb.category,
        badge: 'KB',
        icon: BookOpen,
        onExecute: () => {
          onNavigateModule('knowledge');
          onClose();
        },
      });
    }

    return items;
  }, [
    isRequester,
    darkMode,
    navItems,
    state.tickets,
    state.clients,
    state.assets,
    state.articles,
    activeUser.id,
    activeUser.clientId,
    onOpenNewTicket,
    onClose,
    runBatchReachabilityProbe,
    onNavigateModule,
    onToggleDarkMode,
    onSelectTicket,
  ]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return allItems.slice(0, 14);
    }
    return allItems
      .filter((item) =>
        `${item.title} ${item.subtitle} ${item.group} ${item.badge ?? ''}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 18);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filteredItems.length === 0 ? 0 : (prev + 1) % filteredItems.length
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filteredItems.length === 0
            ? 0
            : (prev - 1 + filteredItems.length) % filteredItems.length
        );
      } else if (e.key === 'Enter' && filteredItems[activeIndex]) {
        e.preventDefault();
        filteredItems[activeIndex].onExecute();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, filteredItems, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 backdrop-blur-[2px] pt-16 px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Paleta global de comandos"
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3.5">
          <Search className="w-4 h-4 text-sky-600 dark:text-cyan-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ir para chamado (INC-), ativo CMDB, cliente, artigo KB ou ação..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar paleta de comandos"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {filteredItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum resultado encontrado para "{query}".
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const Icon = item.icon;
              const isHighlighted = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.onExecute}
                  className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isHighlighted
                      ? 'bg-sky-50/90 dark:bg-cyan-950/35'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 flex items-center justify-center shrink-0">
                      <Icon
                        className={`w-4 h-4 ${
                          item.badge === 'MAJOR'
                            ? 'text-rose-500'
                            : 'text-sky-600 dark:text-cyan-400'
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.group} · {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.badge && (
                      <span
                        className={`font-mono text-[10px] font-semibold ${
                          item.badge === 'MAJOR'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                    <ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600" />
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1 font-mono">
              <Command className="w-3 h-3" />K abrir paleta
            </span>
            <span className="font-mono">↑↓ navegar</span>
            <span className="font-mono">Enter abrir</span>
          </div>
          <span className="font-mono">ESC fechar</span>
        </div>
      </div>
    </div>
  );
}
