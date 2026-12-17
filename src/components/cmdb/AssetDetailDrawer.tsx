import React, { useEffect, useMemo, useState } from 'react';
import { Check, Clock3, History, QrCode, Save, SlidersHorizontal, X } from 'lucide-react';
import type { Asset, AssetLifecycleStage, ClientCompany, UserProfile } from '../../types/itsm';
import {
  ASSET_CRITICALITY_LABELS,
  ASSET_STATUS_LABELS,
  ASSET_TYPE_LABELS,
  formatCurrencyBrl,
} from '../../utils/itil';
import {
  LIFECYCLE_LABELS,
  LIFECYCLE_SHORT_LABELS,
  LIFECYCLE_STAGES,
  WARRANTY_LABELS,
  computeDepreciation,
  getLifecycleStage,
  getUsefulLifeMonths,
  getWarrantyStatus,
} from '../../utils/assetLifecycle';
import { LifecycleBadge, WarrantyBadge } from './AssetInventoryPanel';
import { AssetQrCode } from './AssetLabelsModal';

interface AssetDetailDrawerProps {
  asset: Asset;
  clients: ClientCompany[];
  users: UserProfile[];
  nowMs: number;
  onClose: () => void;
  onUpdate: (patch: Partial<Asset>) => void;
  onOpenWorkbench: () => void;
  onPrintLabel: () => void;
}

interface PurchaseForm {
  purchaseDate: string;
  supplier: string;
  invoiceNumber: string;
  acquisitionCostBrl: string;
  usefulLifeMonths: string;
  warrantyUntil: string;
}

function toForm(asset: Asset): PurchaseForm {
  return {
    purchaseDate: asset.purchaseDate ?? '',
    supplier: asset.supplier ?? '',
    invoiceNumber: asset.invoiceNumber ?? '',
    acquisitionCostBrl: asset.acquisitionCostBrl ? String(asset.acquisitionCostBrl) : '',
    usefulLifeMonths: asset.usefulLifeMonths ? String(asset.usefulLifeMonths) : '',
    warrantyUntil: asset.warrantyUntil ?? '',
  };
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatDateShort(value: string | null | undefined): string {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

export function AssetDetailDrawer({
  asset,
  clients,
  users,
  nowMs,
  onClose,
  onUpdate,
  onOpenWorkbench,
  onPrintLabel,
}: AssetDetailDrawerProps) {
  const [form, setForm] = useState<PurchaseForm>(() => toForm(asset));
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    setForm(toForm(asset));
    setSavedAt(null);
    // só reinicia o formulário ao trocar de ativo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const clientName = asset.clientId ? clients.find((c) => c.id === asset.clientId)?.name ?? '—' : 'Infraestrutura MSP';
  const assignedName = asset.assignedUserId ? users.find((u) => u.id === asset.assignedUserId)?.name : null;
  const stage = getLifecycleStage(asset);
  const warranty = getWarrantyStatus(asset, nowMs);
  const depreciation = computeDepreciation(asset, nowMs);

  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(asset));

  const savePurchase = (e: React.FormEvent) => {
    e.preventDefault();
    const num = (v: string) => {
      const n = Number(v.replace(',', '.'));
      return v.trim() && Number.isFinite(n) && n > 0 ? n : null;
    };
    onUpdate({
      purchaseDate: form.purchaseDate || null,
      supplier: form.supplier.trim(),
      invoiceNumber: form.invoiceNumber.trim(),
      acquisitionCostBrl: num(form.acquisitionCostBrl),
      usefulLifeMonths: num(form.usefulLifeMonths),
      warrantyUntil: form.warrantyUntil,
    });
    setSavedAt(Date.now());
  };

  // Converte ids de cliente e usuário em nomes no histórico.
  const describeValue = useMemo(() => {
    const clientById = new Map(clients.map((c) => [c.id, c.name]));
    const userById = new Map(users.map((u) => [u.id, u.name]));
    return (field: string, value: string | null): string => {
      if (value === null) return '(vazio)';
      if (field === 'clientId') return clientById.get(value) ?? value;
      if (field === 'assignedUserId') return userById.get(value) ?? value;
      if (field === 'status') return ASSET_STATUS_LABELS[value as Asset['status']] ?? value;
      if (field === 'lifecycleStage') return LIFECYCLE_SHORT_LABELS[value as AssetLifecycleStage] ?? value;
      if (field === 'criticality') return ASSET_CRITICALITY_LABELS[value as Asset['criticality']] ?? value;
      if (field === 'type') return ASSET_TYPE_LABELS[value as Asset['type']] ?? value;
      if (field === 'purchaseDate' || field === 'warrantyUntil') return formatDateShort(value);
      if (field === 'acquisitionCostBrl' || field === 'costMonthlyBrl') {
        const n = Number(value);
        return Number.isFinite(n) ? formatCurrencyBrl(n) : value;
      }
      return value;
    };
  }, [clients, users]);

  const history = asset.history ?? [];

  const inputCls =
    'h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-[#18262C] dark:bg-[#071014] dark:text-slate-100';
  const labelCls = 'mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400';

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`Ficha do ativo ${asset.tag}`}>
      <button type="button" aria-label="Fechar ficha" onClick={onClose} className="absolute inset-0 bg-slate-900/30 backdrop-blur-[1px] dark:bg-black/50" />
      <aside className="relative flex h-full w-full max-w-xl flex-col overflow-hidden border-l border-slate-200 bg-white shadow-2xl dark:border-[#18262C] dark:bg-[#0B1216]">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-[#18262C]">
          <div className="min-w-0">
            <p className="font-mono text-[12px] font-semibold text-emerald-700 dark:text-emerald-400">{asset.tag}</p>
            <h2 className="truncate text-base font-semibold text-slate-900 dark:text-white">{asset.name}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {ASSET_TYPE_LABELS[asset.type]} · {clientName}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-white/5 dark:hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpenWorkbench}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#18262C] dark:text-slate-200 dark:hover:bg-white/5"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Ficha técnica e rede
            </button>
            <button
              type="button"
              onClick={onPrintLabel}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#18262C] dark:text-slate-200 dark:hover:bg-white/5"
            >
              <QrCode className="h-3.5 w-3.5" />
              Imprimir etiqueta
            </button>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
            {[
              ['Status', ASSET_STATUS_LABELS[asset.status]],
              ['Criticidade', ASSET_CRITICALITY_LABELS[asset.criticality]],
              ['Local', asset.location || '—'],
              ['Responsável', assignedName ?? (asset.custodianName || '—')],
              ['Nº de série', asset.serialNumber || '—'],
              ['IP / endereço', asset.ipOrEndpoint || '—'],
              ['Modelo', asset.hardwareModel || '—'],
              ['Custo mensal', formatCurrencyBrl(asset.costMonthlyBrl ?? 0)],
            ].map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-[11px] text-slate-500 dark:text-slate-400">{k}</dt>
                <dd className="truncate font-medium text-slate-800 dark:text-slate-100" title={v}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>

          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Ciclo de vida</h3>
              <LifecycleBadge stage={stage} />
            </div>
            <ol className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {LIFECYCLE_STAGES.map((s, idx) => {
                const current = s === stage;
                const passed = LIFECYCLE_STAGES.indexOf(stage) > idx && stage !== 'in_repair' && stage !== 'returned';
                return (
                  <li key={s}>
                    <button
                      type="button"
                      onClick={() => s !== stage && onUpdate({ lifecycleStage: s })}
                      aria-pressed={current}
                      title={LIFECYCLE_LABELS[s]}
                      className={`flex w-full flex-col items-start gap-1 rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium transition-colors ${
                        current
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:border-emerald-500/60 dark:bg-emerald-500/10 dark:text-emerald-200'
                          : 'border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50 dark:border-[#18262C] dark:text-slate-300 dark:hover:bg-white/5'
                      }`}
                    >
                      <span className={`h-1 w-full rounded-full ${current ? 'bg-emerald-500' : passed ? 'bg-emerald-200 dark:bg-emerald-500/30' : 'bg-slate-200 dark:bg-white/10'}`} />
                      {LIFECYCLE_SHORT_LABELS[s]}
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">Clique numa etapa para mudar. A mudança fica no histórico.</p>
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-3.5 dark:border-[#18262C]">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Garantia</p>
              <p className="mt-1 text-sm font-semibold">
                <WarrantyBadge asset={asset} nowMs={nowMs} />
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{WARRANTY_LABELS[warranty.state]}</p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3.5 dark:border-[#18262C]">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Valor contábil</p>
              {depreciation ? (
                <>
                  <p className="mt-1 text-sm font-semibold tabular-nums text-slate-900 dark:text-white">{formatCurrencyBrl(depreciation.bookValue)}</p>
                  <div
                    className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-white/10"
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={depreciation.depreciatedPct}
                    aria-label="Percentual depreciado"
                  >
                    <div className="h-full rounded-full bg-slate-400 dark:bg-slate-500" style={{ width: `${depreciation.depreciatedPct}%` }} />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {depreciation.depreciatedPct}% depreciado · {depreciation.monthsElapsed} de {depreciation.usefulLifeMonths} meses · compra {formatCurrencyBrl(depreciation.acquisitionCost)}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Informe data e valor de compra abaixo para calcular a depreciação.</p>
              )}
            </div>
          </section>

          <form onSubmit={savePurchase} className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Compra e garantia</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label>
                <span className={labelCls}>Data de compra</span>
                <input type="date" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} className={inputCls} />
              </label>
              <label>
                <span className={labelCls}>Garantia até</span>
                <input type="date" value={form.warrantyUntil} onChange={(e) => setForm({ ...form, warrantyUntil: e.target.value })} className={inputCls} />
              </label>
              <label>
                <span className={labelCls}>Fornecedor</span>
                <input value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} className={inputCls} placeholder="Ex.: Dell Brasil" />
              </label>
              <label>
                <span className={labelCls}>Nota fiscal</span>
                <input value={form.invoiceNumber} onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })} className={inputCls} placeholder="Ex.: NF 004512" />
              </label>
              <label>
                <span className={labelCls}>Valor de aquisição (R$)</span>
                <input inputMode="decimal" value={form.acquisitionCostBrl} onChange={(e) => setForm({ ...form, acquisitionCostBrl: e.target.value })} className={inputCls} placeholder="0,00" />
              </label>
              <label>
                <span className={labelCls}>Vida útil (meses)</span>
                <input
                  inputMode="numeric"
                  value={form.usefulLifeMonths}
                  onChange={(e) => setForm({ ...form, usefulLifeMonths: e.target.value })}
                  className={inputCls}
                  placeholder={`Padrão: ${getUsefulLifeMonths({ type: asset.type, usefulLifeMonths: null })}`}
                />
              </label>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={!dirty}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                Salvar
              </button>
              {savedAt && !dirty && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" />
                  Salvo
                </span>
              )}
            </div>
          </form>

          <section>
            <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <History className="h-3.5 w-3.5" />
              Histórico
            </h3>
            {history.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-[11px] text-slate-500 dark:border-[#18262C] dark:text-slate-400">
                Nenhuma alteração registrada ainda. A partir de agora, toda mudança neste ativo aparece aqui com autor e horário.
              </p>
            ) : (
              <ol className="relative space-y-4 border-l border-slate-200 pl-4 dark:border-[#18262C]">
                {history.map((entry) => (
                  <li key={entry.id} className="relative">
                    <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500 dark:border-[#0B1216]" />
                    <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                      {entry.action === 'created' ? 'Ativo cadastrado' : entry.action === 'imported' ? 'Ativo importado' : 'Alteração'}
                      <span className="font-normal text-slate-500 dark:text-slate-400"> por {entry.actorName}</span>
                    </p>
                    <p className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <Clock3 className="h-3 w-3" />
                      {formatDateTime(entry.at)}
                    </p>
                    {entry.changes.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {entry.changes.map((c) => (
                          <li key={c.field}>
                            <span className="font-medium">{c.label}:</span>{' '}
                            <span className="text-slate-500 line-through decoration-slate-300 dark:text-slate-400">{describeValue(c.field, c.from)}</span>
                            {' → '}
                            <span>{describeValue(c.field, c.to)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="flex items-center gap-4 rounded-xl border border-slate-200 p-3.5 dark:border-[#18262C]">
            <AssetQrCode assetId={asset.id} size={88} />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Escaneie para abrir esta ficha no celular. Quem escanear precisa estar logado e ter acesso a este cliente.
            </p>
          </section>
        </div>
      </aside>
    </div>
  );
}
