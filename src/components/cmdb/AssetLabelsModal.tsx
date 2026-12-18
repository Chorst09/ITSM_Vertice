import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { Printer, X } from 'lucide-react';
import type { Asset, ClientCompany } from '../../types/itsm';

/** Link que a etiqueta abre: o sistema lê "#ativo=<id>" e abre a ficha. */
export function assetDeepLink(assetId: string): string {
  return `${window.location.origin}/#ativo=${encodeURIComponent(assetId)}`;
}

export function AssetQrCode({ assetId, size = 96 }: { assetId: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(assetDeepLink(assetId), { margin: 1, width: size * 2, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setSrc(null);
      });
    return () => {
      cancelled = true;
    };
  }, [assetId, size]);
  return src ? (
    <img src={src} width={size} height={size} alt={`QR code do ativo ${assetId}`} className="shrink-0 rounded bg-white" />
  ) : (
    <div style={{ width: size, height: size }} className="shrink-0 animate-pulse rounded bg-slate-100 dark:bg-white/10" />
  );
}

interface AssetLabelsModalProps {
  assets: Asset[];
  clients: ClientCompany[];
  onClose: () => void;
}

export function AssetLabelsModal({ assets, clients, onClose }: AssetLabelsModalProps) {
  const clientName = (id: string | null | undefined) =>
    id ? clients.find((c) => c.id === id)?.name ?? '' : 'Infraestrutura MSP';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const shown = assets.slice(0, 200);
  const labels = (
    <div className="asset-label-sheet grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {shown.map((a) => (
        <div key={a.id} className="asset-label flex items-center gap-3 rounded-lg border border-slate-300 bg-white p-3 text-slate-900">
          <AssetQrCode assetId={a.id} size={84} />
          <div className="min-w-0">
            <p className="font-mono text-[13px] font-bold leading-tight">{a.tag}</p>
            <p className="mt-0.5 line-clamp-2 text-[11px] font-medium leading-snug">{a.name}</p>
            <p className="mt-1 truncate text-[10px] text-slate-600">{clientName(a.clientId)}</p>
            {a.serialNumber && <p className="truncate font-mono text-[10px] text-slate-600">S/N {a.serialNumber}</p>}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 print:hidden" role="dialog" aria-modal="true" aria-label="Etiquetas com QR code">
        <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-slate-900/40 dark:bg-black/60" />
        <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-[#22325A] dark:bg-[#0E1830]">
          <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-[#22325A]">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Etiquetas com QR code</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {shown.length} etiqueta(s). O QR abre a ficha do ativo no sistema.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                disabled={assets.length === 0}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimir
              </button>
              <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5">
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>
          <div className="overflow-y-auto bg-slate-50 p-5 dark:bg-[#08101E]">
            {assets.length > 200 && (
              <p className="mb-3 text-xs text-amber-700 dark:text-amber-300">Mostrando as 200 primeiras. Filtre ou selecione menos ativos para imprimir o restante.</p>
            )}
            {labels}
          </div>
        </div>
      </div>
      {createPortal(<div className="asset-print-root hidden print:block">{labels}</div>, document.body)}
    </>
  );
}
