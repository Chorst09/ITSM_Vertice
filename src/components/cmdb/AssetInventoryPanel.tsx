import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  Download,
  Printer,
  QrCode,
  Search,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import type { Asset, AssetCriticality, AssetStatus, AssetType, ClientCompany, UserProfile } from '../../types/itsm';
import {
  ASSET_CRITICALITY_LABELS,
  ASSET_STATUS_LABELS,
  ASSET_TYPE_LABELS,
  formatCurrencyBrl,
} from '../../utils/itil';
import {
  LIFECYCLE_SHORT_LABELS,
  LIFECYCLE_STAGES,
  assetsToCsv,
  computeDepreciation,
  getLifecycleStage,
  getWarrantyStatus,
  isWarrantyRelevant,
  type WarrantyState,
} from '../../utils/assetLifecycle';
import type { AssetLifecycleStage } from '../../types/itsm';

type ColumnId =
  | 'tag'
  | 'name'
  | 'type'
  | 'client'
  | 'lifecycle'
  | 'status'
  | 'criticality'
  | 'location'
  | 'assigned'
  | 'serial'
  | 'warranty'
  | 'purchase'
  | 'bookValue'
  | 'cost';

interface ColumnDef {
  id: ColumnId;
  label: string;
  align?: 'right';
  defaultVisible: boolean;
}

const COLUMNS: ColumnDef[] = [
  { id: 'tag', label: 'Tag', defaultVisible: true },
  { id: 'name', label: 'Ativo', defaultVisible: true },
  { id: 'type', label: 'Tipo', defaultVisible: false },
  { id: 'client', label: 'Cliente', defaultVisible: true },
  { id: 'lifecycle', label: 'Ciclo de vida', defaultVisible: true },
  { id: 'status', label: 'Status', defaultVisible: true },
  { id: 'criticality', label: 'Criticidade', defaultVisible: false },
  { id: 'location', label: 'Local', defaultVisible: false },
  { id: 'assigned', label: 'Responsável', defaultVisible: false },
  { id: 'serial', label: 'Nº de série', defaultVisible: false },
  { id: 'warranty', label: 'Garantia', defaultVisible: true },
  { id: 'purchase', label: 'Compra', defaultVisible: false },
  { id: 'bookValue', label: 'Valor contábil', align: 'right', defaultVisible: false },
  { id: 'cost', label: 'Custo mensal', align: 'right', defaultVisible: true },
];

const COLUMNS_STORAGE_KEY = 'vertice.cmdb.inventoryColumns';

type WarrantyFilter = 'all' | 'expired' | 'd30' | 'd60' | 'd90';

export const WARRANTY_FILTER_LABELS: Record<WarrantyFilter, string> = {
  all: 'Qualquer garantia',
  expired: 'Garantia vencida',
  d30: 'Vence em até 30 dias',
  d60: 'Vence em 31 a 60 dias',
  d90: 'Vence em 61 a 90 dias',
};

function loadVisibleColumns(): Set<ColumnId> {
  try {
    const raw = window.localStorage.getItem(COLUMNS_STORAGE_KEY);
    if (raw) {
      const ids = JSON.parse(raw) as ColumnId[];
      const valid = ids.filter((id) => COLUMNS.some((c) => c.id === id));
      if (valid.length > 0) return new Set(valid);
    }
  } catch {
    // ignora preferências corrompidas
  }
  return new Set(COLUMNS.filter((c) => c.defaultVisible).map((c) => c.id));
}

function formatDateShort(value: string | null | undefined): string {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

const LIFECYCLE_TONE: Record<AssetLifecycleStage, string> = {
  ordered: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/20',
  in_stock: 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-white/5 dark:text-slate-300 dark:ring-white/10',
  in_use: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/20',
  in_repair: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/20',
  returned: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-500/20',
  disposed: 'bg-slate-100 text-slate-500 ring-slate-200 dark:bg-white/5 dark:text-slate-400 dark:ring-white/10',
};

export function LifecycleBadge({ stage }: { stage: AssetLifecycleStage }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap ${LIFECYCLE_TONE[stage]}`}>
      {LIFECYCLE_SHORT_LABELS[stage]}
    </span>
  );
}

export function WarrantyBadge({ asset, nowMs }: { asset: Asset; nowMs: number }) {
  const { state, daysLeft } = getWarrantyStatus(asset, nowMs);
  if (state === 'unknown') return <span className="text-slate-400">—</span>;
  const relevant = isWarrantyRelevant(asset);
  const tone: Record<WarrantyState, string> = {
    expired: 'text-rose-700 dark:text-rose-300',
    d30: 'text-rose-700 dark:text-rose-300',
    d60: 'text-amber-700 dark:text-amber-300',
    d90: 'text-amber-700 dark:text-amber-300',
    ok: 'text-slate-600 dark:text-slate-300',
    unknown: 'text-slate-400',
  };
  const hint =
    state === 'expired'
      ? `vencida há ${Math.abs(daysLeft ?? 0)} d`
      : state === 'ok'
        ? null
        : `em ${daysLeft} d`;
  return (
    <span className={`whitespace-nowrap ${relevant ? tone[state] : 'text-slate-500'}`}>
      {formatDateShort(asset.warrantyUntil)}
      {hint && relevant && <span className="ml-1 text-[11px] font-semibold">({hint})</span>}
    </span>
  );
}

interface AssetInventoryPanelProps {
  assets: Asset[];
  clients: ClientCompany[];
  users: UserProfile[];
  nowMs: number;
  selectedAssetId: string | null;
  warrantyFilter: WarrantyFilter;
  onWarrantyFilterChange: (value: WarrantyFilter) => void;
  onOpenAsset: (assetId: string) => void;
  onImport: () => void;
  onPrintLabels: (assetIds: string[]) => void;
}

export type { WarrantyFilter };

export function AssetInventoryPanel({
  assets,
  clients,
  users,
  nowMs,
  selectedAssetId,
  warrantyFilter,
  onWarrantyFilterChange,
  onOpenAsset,
  onImport,
  onPrintLabels,
}: AssetInventoryPanelProps) {
  const [query, setQuery] = useState('');
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<AssetType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<AssetStatus | 'all'>('all');
  const [lifecycleFilter, setLifecycleFilter] = useState<AssetLifecycleStage | 'all'>('all');
  const [criticalityFilter, setCriticalityFilter] = useState<AssetCriticality | 'all'>('all');
  const [visibleColumns, setVisibleColumns] = useState<Set<ColumnId>>(loadVisibleColumns);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [sort, setSort] = useState<{ col: ColumnId; dir: 'asc' | 'desc' }>({ col: 'tag', dir: 'asc' });
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    try {
      window.localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify([...visibleColumns]));
    } catch {
      // sem localStorage (modo privado): só não persiste
    }
  }, [visibleColumns]);

  const clientNameById = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients]);
  const userNameById = useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);
  const clientName = (id: string | null | undefined) => (id ? clientNameById.get(id) ?? '—' : 'Infraestrutura MSP');

  const typesPresent = useMemo(
    () => [...new Set(assets.map((a) => a.type))].sort((a, b) => ASSET_TYPE_LABELS[a].localeCompare(ASSET_TYPE_LABELS[b])),
    [assets]
  );
  const clientsPresent = useMemo(() => {
    const ids = new Set(assets.map((a) => a.clientId ?? ''));
    return clients.filter((c) => ids.has(c.id));
  }, [assets, clients]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((a) => {
      if (clientFilter !== 'all' && (a.clientId ?? '') !== clientFilter) return false;
      if (typeFilter !== 'all' && a.type !== typeFilter) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (lifecycleFilter !== 'all' && getLifecycleStage(a) !== lifecycleFilter) return false;
      if (criticalityFilter !== 'all' && a.criticality !== criticalityFilter) return false;
      if (warrantyFilter !== 'all') {
        if (!isWarrantyRelevant(a)) return false;
        if (getWarrantyStatus(a, nowMs).state !== warrantyFilter) return false;
      }
      if (q) {
        const hay = [
          a.tag,
          a.name,
          a.hostname,
          a.ipOrEndpoint,
          a.serialNumber,
          a.hardwareModel,
          a.location,
          a.supplier,
          a.invoiceNumber,
          a.custodianName,
          a.assignedUserId ? userNameById.get(a.assignedUserId) : '',
          a.clientId ? clientNameById.get(a.clientId) : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assets, query, clientFilter, typeFilter, statusFilter, lifecycleFilter, criticalityFilter, warrantyFilter, nowMs, userNameById, clientNameById]);

  const sorted = useMemo(() => {
    const key = (a: Asset): string | number => {
      switch (sort.col) {
        case 'tag':
          return a.tag.toLowerCase();
        case 'name':
          return a.name.toLowerCase();
        case 'type':
          return ASSET_TYPE_LABELS[a.type];
        case 'client':
          return clientName(a.clientId).toLowerCase();
        case 'lifecycle':
          return LIFECYCLE_STAGES.indexOf(getLifecycleStage(a));
        case 'status':
          return ASSET_STATUS_LABELS[a.status];
        case 'criticality':
          return a.criticality;
        case 'location':
          return (a.location ?? '').toLowerCase();
        case 'assigned':
          return (a.assignedUserId ? userNameById.get(a.assignedUserId) ?? '' : '').toLowerCase();
        case 'serial':
          return a.serialNumber ?? '';
        case 'warranty':
          return a.warrantyUntil || '9999';
        case 'purchase':
          return a.purchaseDate || '9999';
        case 'bookValue':
          return computeDepreciation(a, nowMs)?.bookValue ?? -1;
        case 'cost':
          return a.costMonthlyBrl ?? 0;
      }
    };
    const out = [...filtered].sort((x, y) => {
      const a = key(x);
      const b = key(y);
      const cmp = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return out;
    // clientName depende de clientNameById
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, nowMs, userNameById, clientNameById]);

  const activeFilterCount =
    (clientFilter !== 'all' ? 1 : 0) +
    (typeFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (lifecycleFilter !== 'all' ? 1 : 0) +
    (criticalityFilter !== 'all' ? 1 : 0) +
    (warrantyFilter !== 'all' ? 1 : 0) +
    (query.trim() ? 1 : 0);

  const clearFilters = () => {
    setQuery('');
    setClientFilter('all');
    setTypeFilter('all');
    setStatusFilter('all');
    setLifecycleFilter('all');
    setCriticalityFilter('all');
    onWarrantyFilterChange('all');
  };

  const toggleSort = (col: ColumnId) =>
    setSort((prev) => (prev.col === col ? { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));

  const allVisibleSelected = sorted.length > 0 && sorted.every((a) => selected.has(a.id));
  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) sorted.forEach((a) => next.delete(a.id));
      else sorted.forEach((a) => next.add(a.id));
      return next;
    });

  const selectedInView = sorted.filter((a) => selected.has(a.id));

  const exportCsv = () => {
    const rows = selectedInView.length > 0 ? selectedInView : sorted;
    const csv = assetsToCsv(rows, {
      clientName: (id) => (id ? clientNameById.get(id) ?? '' : ''),
      typeLabel: (t) => ASSET_TYPE_LABELS[t],
      statusLabel: (s) => ASSET_STATUS_LABELS[s],
      criticalityLabel: (c) => ASSET_CRITICALITY_LABELS[c],
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `inventario-ativos-${new Date(nowMs).toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const cols = COLUMNS.filter((c) => visibleColumns.has(c.id));

  const renderCell = (asset: Asset, col: ColumnId) => {
    switch (col) {
      case 'tag':
        return <span className="whitespace-nowrap font-mono text-[12px] font-semibold text-slate-800 dark:text-slate-100">{asset.tag}</span>;
      case 'name':
        return (
          <div className="min-w-[180px]">
            <div className="font-medium text-slate-900 dark:text-white">{asset.name}</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {ASSET_TYPE_LABELS[asset.type]}
              {asset.hardwareModel ? ` · ${asset.hardwareModel}` : ''}
            </div>
          </div>
        );
      case 'type':
        return ASSET_TYPE_LABELS[asset.type];
      case 'client':
        return <span className="whitespace-nowrap">{clientName(asset.clientId)}</span>;
      case 'lifecycle':
        return <LifecycleBadge stage={getLifecycleStage(asset)} />;
      case 'status':
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              aria-hidden
              className={`h-1.5 w-1.5 rounded-full ${
                asset.status === 'incident'
                  ? 'bg-rose-500'
                  : asset.status === 'maintenance'
                    ? 'bg-amber-500'
                    : asset.status === 'decommissioned'
                      ? 'bg-slate-400'
                      : 'bg-emerald-500'
              }`}
            />
            {ASSET_STATUS_LABELS[asset.status]}
          </span>
        );
      case 'criticality':
        return <span className="whitespace-nowrap">{ASSET_CRITICALITY_LABELS[asset.criticality]}</span>;
      case 'location':
        return <span className="block max-w-[220px] truncate">{asset.location || '—'}</span>;
      case 'assigned':
        return asset.assignedUserId ? userNameById.get(asset.assignedUserId) ?? '—' : asset.custodianName || '—';
      case 'serial':
        return <span className="font-mono text-[11px]">{asset.serialNumber || '—'}</span>;
      case 'warranty':
        return <WarrantyBadge asset={asset} nowMs={nowMs} />;
      case 'purchase':
        return <span className="whitespace-nowrap">{formatDateShort(asset.purchaseDate)}</span>;
      case 'bookValue': {
        const dep = computeDepreciation(asset, nowMs);
        return dep ? formatCurrencyBrl(dep.bookValue) : <span className="text-slate-400">—</span>;
      }
      case 'cost':
        return <span className="tabular-nums whitespace-nowrap">{formatCurrencyBrl(asset.costMonthlyBrl ?? 0)}</span>;
    }
  };

  const selectCls =
    'h-9 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-[#18262C] dark:bg-[#0B1216] dark:text-slate-200';

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-[#18262C] dark:bg-[#0B1216]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 dark:border-[#18262C] sm:px-5">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Inventário de ativos</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {sorted.length === assets.length
              ? `${assets.length} ativos`
              : `${sorted.length} de ${assets.length} ativos`}
            {selectedInView.length > 0 && ` · ${selectedInView.length} selecionado(s)`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onImport}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#18262C] dark:bg-[#0B1216] dark:text-slate-200 dark:hover:bg-white/5"
          >
            <Upload className="h-3.5 w-3.5" />
            Importar planilha
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#18262C] dark:bg-[#0B1216] dark:text-slate-200 dark:hover:bg-white/5"
          >
            <Download className="h-3.5 w-3.5" />
            {selectedInView.length > 0 ? `Exportar ${selectedInView.length}` : 'Exportar'}
          </button>
          <button
            type="button"
            onClick={() => onPrintLabels((selectedInView.length > 0 ? selectedInView : sorted).map((a) => a.id))}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <QrCode className="h-3.5 w-3.5" />
            {selectedInView.length > 0 ? `Etiquetas (${selectedInView.length})` : 'Etiquetas QR'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
        <label className="relative min-w-[200px] flex-1">
          <span className="sr-only">Buscar ativos</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por tag, nome, série, IP, fornecedor, NF…"
            className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-[#18262C] dark:bg-[#0B1216] dark:text-slate-100"
          />
        </label>
        {clientsPresent.length > 1 && (
          <select aria-label="Filtrar por cliente" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)} className={selectCls}>
            <option value="all">Todos os clientes</option>
            {clientsPresent.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <select aria-label="Filtrar por tipo" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as AssetType | 'all')} className={selectCls}>
          <option value="all">Todos os tipos</option>
          {typesPresent.map((t) => (
            <option key={t} value={t}>
              {ASSET_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <select aria-label="Filtrar por ciclo de vida" value={lifecycleFilter} onChange={(e) => setLifecycleFilter(e.target.value as AssetLifecycleStage | 'all')} className={selectCls}>
          <option value="all">Todo o ciclo de vida</option>
          {LIFECYCLE_STAGES.map((s) => (
            <option key={s} value={s}>
              {LIFECYCLE_SHORT_LABELS[s]}
            </option>
          ))}
        </select>
        <select aria-label="Filtrar por status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as AssetStatus | 'all')} className={selectCls}>
          <option value="all">Todos os status</option>
          {(Object.keys(ASSET_STATUS_LABELS) as AssetStatus[]).map((s) => (
            <option key={s} value={s}>
              {ASSET_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <select aria-label="Filtrar por criticidade" value={criticalityFilter} onChange={(e) => setCriticalityFilter(e.target.value as AssetCriticality | 'all')} className={selectCls}>
          <option value="all">Toda criticidade</option>
          {(Object.keys(ASSET_CRITICALITY_LABELS) as AssetCriticality[]).map((c) => (
            <option key={c} value={c}>
              {ASSET_CRITICALITY_LABELS[c]}
            </option>
          ))}
        </select>
        <select aria-label="Filtrar por garantia" value={warrantyFilter} onChange={(e) => onWarrantyFilterChange(e.target.value as WarrantyFilter)} className={selectCls}>
          {(Object.keys(WARRANTY_FILTER_LABELS) as WarrantyFilter[]).map((w) => (
            <option key={w} value={w}>
              {WARRANTY_FILTER_LABELS[w]}
            </option>
          ))}
        </select>
        <div className="relative">
          <button
            type="button"
            aria-expanded={columnsOpen}
            onClick={() => setColumnsOpen((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#18262C] dark:bg-[#0B1216] dark:text-slate-200 dark:hover:bg-white/5"
          >
            <Columns3 className="h-3.5 w-3.5" />
            Colunas
          </button>
          {columnsOpen && (
            <>
              <button type="button" aria-label="Fechar seleção de colunas" className="fixed inset-0 z-20 cursor-default" onClick={() => setColumnsOpen(false)} />
              <div className="absolute right-0 z-30 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:border-[#18262C] dark:bg-[#0B1216]">
                <p className="px-2 pb-1.5 pt-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">Colunas visíveis</p>
                {COLUMNS.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-white/5">
                    <input
                      type="checkbox"
                      checked={visibleColumns.has(c.id)}
                      disabled={c.id === 'tag'}
                      onChange={() =>
                        setVisibleColumns((prev) => {
                          const next = new Set(prev);
                          if (next.has(c.id)) next.delete(c.id);
                          else next.add(c.id);
                          return next;
                        })
                      }
                      className="h-3.5 w-3.5 accent-emerald-600"
                    />
                    {c.label}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
        {activeFilterCount > 0 && (
          <button type="button" onClick={clearFilters} className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white">
            <X className="h-3.5 w-3.5" />
            Limpar filtros
          </button>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-y border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500 dark:border-[#18262C] dark:bg-white/[0.02] dark:text-slate-400">
              <th className="w-10 py-2.5 pl-4 pr-1 sm:pl-5">
                <input type="checkbox" aria-label="Selecionar todos" checked={allVisibleSelected} onChange={toggleAll} className="h-3.5 w-3.5 accent-emerald-600" />
              </th>
              {cols.map((c) => (
                <th key={c.id} className={`px-3 py-2.5 ${c.align === 'right' ? 'text-right' : ''}`}>
                  <button type="button" onClick={() => toggleSort(c.id)} className="inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-800 dark:hover:text-white">
                    {c.label}
                    {sort.col === c.id && (sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#18262C]">
            {sorted.map((asset) => (
              <tr
                key={asset.id}
                onClick={() => onOpenAsset(asset.id)}
                className={`cursor-pointer text-slate-600 transition-colors dark:text-slate-300 ${
                  selectedAssetId === asset.id ? 'bg-emerald-50/60 dark:bg-emerald-500/5' : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]'
                }`}
              >
                <td className="py-2.5 pl-4 pr-1 sm:pl-5" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`Selecionar ${asset.tag}`}
                    checked={selected.has(asset.id)}
                    onChange={() =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (next.has(asset.id)) next.delete(asset.id);
                        else next.add(asset.id);
                        return next;
                      })
                    }
                    className="h-3.5 w-3.5 accent-emerald-600"
                  />
                </td>
                {cols.map((c) => (
                  <td key={c.id} className={`px-3 py-2.5 ${c.align === 'right' ? 'text-right' : ''}`}>
                    {renderCell(asset, c.id)}
                  </td>
                ))}
              </tr>
            ))}
            {sorted.length === 0 && (
              <tr>
                <td colSpan={cols.length + 1} className="px-5 py-12 text-center">
                  <ShieldAlert className="mx-auto mb-2 h-5 w-5 text-slate-300 dark:text-slate-600" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">Nenhum ativo com esses filtros</p>
                  {activeFilterCount > 0 && (
                    <button type="button" onClick={clearFilters} className="mt-2 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
                      Limpar filtros
                    </button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="flex items-center gap-1.5 border-t border-slate-200 px-4 py-2.5 text-[11px] text-slate-500 dark:border-[#18262C] dark:text-slate-400 sm:px-5">
        <Printer className="h-3 w-3" />
        Marque linhas para exportar ou imprimir etiquetas só dos selecionados.
      </p>
    </section>
  );
}
