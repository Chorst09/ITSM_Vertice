import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Building2,
  Eye,
  ImagePlus,
  Link2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ClientCompany } from '../types/itsm';
import {
  sanitizeSafeImageSrc,
  stripDangerousSvgContent,
} from '../utils/safeUrl';

function getCompanyInitials(name?: string): string {
  if (!name) return 'EM';
  const words = name
    .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !['de', 'da', 'do', 'e', 'grupo'].includes(w.toLowerCase()));
  if (words.length === 0) return name.slice(0, 2).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function resolveCompanyLogoSrc(
  company: Pick<ClientCompany, 'id' | 'logoUrl' | 'parentClientId'> | null | undefined,
  allClients: Pick<ClientCompany, 'id' | 'logoUrl'>[] = []
): string | undefined {
  if (!company) return undefined;
  const own = sanitizeSafeImageSrc(company.logoUrl);
  if (own) return own;
  if (company.parentClientId) {
    const parent = allClients.find((c) => c.id === company.parentClientId);
    const parentLogo = sanitizeSafeImageSrc(parent?.logoUrl);
    if (parentLogo) return parentLogo;
  }
  return undefined;
}

interface CompanyLogoMarkProps {
  company?: Pick<ClientCompany, 'name' | 'code' | 'logoUrl' | 'companyType'> | null;
  logoSrc?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  variant?: 'surface' | 'sidebar_lockup';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<CompanyLogoMarkProps['size']>, string> = {
  xs: 'w-6 h-6 rounded-md text-[10px]',
  sm: 'w-7 h-7 rounded-lg text-[11px]',
  md: 'w-10 h-10 rounded-xl text-xs',
  lg: 'w-12 h-12 rounded-xl text-sm',
};

export function CompanyLogoMark({
  company,
  logoSrc,
  size = 'sm',
  variant = 'surface',
  className = '',
}: CompanyLogoMarkProps) {
  const effectiveSrc =
    sanitizeSafeImageSrc(logoSrc) ?? sanitizeSafeImageSrc(company?.logoUrl) ?? '';
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [effectiveSrc]);

  const sizeCls = SIZE_CLASSES[size];
  const initials = getCompanyInitials(company?.name);

  if (effectiveSrc && !imgError) {
    return (
      <div
        title={company?.name ? `Logo de ${company.name}` : 'Logo da empresa'}
        className={`${sizeCls} shrink-0 overflow-hidden flex items-center justify-center p-0.5 ${
          variant === 'sidebar_lockup'
            ? 'bg-white ring-1 ring-white/25 shadow-sm'
            : 'bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700'
        } ${className}`}
      >
        <img
          src={effectiveSrc}
          alt={company?.name ? `Logo ${company.name}` : 'Logo da empresa'}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-contain"
        />
      </div>
    );
  }

  return (
    <div
      title={company?.name ?? 'Empresa'}
      className={`${sizeCls} shrink-0 flex items-center justify-center font-display font-bold tracking-tight ${
        variant === 'sidebar_lockup'
          ? 'bg-white/10 text-cyan-200 border border-cyan-400/30'
          : 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/70'
      } ${className}`}
    >
      {company ? initials : <Building2 className="w-3.5 h-3.5" />}
    </div>
  );
}

const MAX_SVG_BYTES = 120 * 1024;
const MAX_RASTER_BYTES = 5 * 1024 * 1024;

function sanitizeSvg(svgText: string): string {
  return stripDangerousSvgContent(svgText);
}

async function processCompanyLogoFile(file: File): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  const isSvg = mime === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');

  if (isSvg) {
    if (file.size > MAX_SVG_BYTES) {
      throw new Error('Arquivo SVG acima do limite de 120 KB.');
    }
    const rawText = await file.text();
    const cleaned = sanitizeSvg(rawText);
    if (!cleaned.toLowerCase().includes('<svg')) {
      throw new Error('O arquivo SVG selecionado não é válido.');
    }
    const encoded = btoa(unescape(encodeURIComponent(cleaned)));
    return `data:image/svg+xml;base64,${encoded}`;
  }

  if (!mime.startsWith('image/')) {
    throw new Error('Selecione uma imagem PNG, JPG, WebP ou SVG.');
  }
  if (file.size > MAX_RASTER_BYTES) {
    throw new Error('A imagem deve ter no máximo 5 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível decodificar a imagem.'));
      el.src = objectUrl;
    });

    const maxSide = 240;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Falha ao processar imagem no navegador.');
    }
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const preferPng = mime === 'image/png' || mime === 'image/webp' || mime === 'image/gif';
    return preferPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.9);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface CompanyLogoUploaderProps {
  companyName: string;
  companyCode?: string;
  value?: string;
  inheritedLogoUrl?: string;
  inheritedFromName?: string;
  onChange: (nextLogoUrl: string | undefined) => void;
  onActivateInHeader?: () => void;
  isActiveInHeader?: boolean;
}

export function CompanyLogoUploader({
  companyName,
  companyCode,
  value,
  inheritedLogoUrl,
  inheritedFromName,
  onChange,
  onActivateInHeader,
  isActiveInHeader,
}: CompanyLogoUploaderProps) {
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [urlDraft, setUrlDraft] = useState(
    value && !value.startsWith('data:') ? value : ''
  );
  const [showUrlInput, setShowUrlInput] = useState(
    Boolean(value && !value.startsWith('data:'))
  );
  const [dragOver, setDragOver] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (value && !value.startsWith('data:')) {
      setUrlDraft(value);
    } else if (!value) {
      setUrlDraft('');
    }
  }, [value]);

  const effectivePreviewLogo = (value || inheritedLogoUrl || '').trim() || undefined;
  const displayCompanyName = companyName.trim() || 'Nova Empresa';

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    setProcessing(true);
    try {
      const dataUrl = await processCompanyLogoFile(files[0]);
      onChange(dataUrl);
      setShowUrlInput(false);
      setUrlDraft('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao processar imagem.'
      );
    } finally {
      setProcessing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleApplyUrl = () => {
    const clean = urlDraft.trim();
    if (!clean) {
      onChange(undefined);
      return;
    }
    const validated = sanitizeSafeImageSrc(clean);
    if (!validated) {
      setErrorMsg('Informe uma URL segura (https://, http:// ou /) ou imagem válida.');
      return;
    }
    setErrorMsg('');
    onChange(validated);
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/45 p-4 space-y-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <ImagePlus className="w-3.5 h-3.5 text-sky-600 dark:text-cyan-400" />
            Identidade Visual · Logo da Empresa
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Exibido automaticamente ao lado do logo do sistema quando a empresa estiver ativa ou logada
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onActivateInHeader && (
            <button
              type="button"
              onClick={onActivateInHeader}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                isActiveInHeader
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Eye className="w-3 h-3" />
              {isActiveInHeader
                ? 'Ativa no Cabeçalho'
                : 'Visualizar no Cabeçalho'}
            </button>
          )}
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange(undefined);
                setUrlDraft('');
                setErrorMsg('');
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/50 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
            >
              <Trash2 className="w-3 h-3" />
              Remover Logo
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-stretch">
        {/* Dropzone + Botão Upload */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`md:col-span-7 rounded-xl border-2 border-dashed p-3.5 transition-colors flex flex-col justify-between gap-2.5 ${
            dragOver
              ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
          }`}
        >
          <div className="flex items-center gap-3">
            <CompanyLogoMark
              company={{
                name: displayCompanyName,
                code: companyCode || 'EMP',
                logoUrl: effectivePreviewLogo,
              }}
              logoSrc={effectivePreviewLogo}
              size="lg"
            />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-slate-800 dark:text-slate-100 truncate">
                {value
                  ? 'Logo próprio configurado'
                  : inheritedLogoUrl
                    ? `Herdando logo da Matriz (${inheritedFromName ?? 'Matriz'})`
                    : 'Nenhum logo enviado ainda'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                PNG transparente, JPG, WebP ou SVG (redimensionamento automático para exibição nítida)
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <input
              ref={fileInputRef}
              id={inputId}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="sr-only"
              onChange={(e) => void handleFiles(e.target.files)}
            />
            <label
              htmlFor={inputId}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-700 cursor-pointer transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              {processing ? 'Processando...' : value ? 'Trocar Imagem' : 'Enviar Logo'}
            </label>

            <button
              type="button"
              onClick={() => setShowUrlInput((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Link2 className="w-3.5 h-3.5" />
              {showUrlInput ? 'Ocultar URL' : 'Usar URL da Imagem'}
            </button>
          </div>

          {showUrlInput && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="url"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder="https://empresa.com.br/logo.png"
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-[11px] font-mono"
              />
              <button
                type="button"
                onClick={handleApplyUrl}
                className="rounded-lg bg-slate-900 dark:bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
              >
                Aplicar
              </button>
            </div>
          )}
        </div>

        {/* Prévia Ao Vivo: Logo do Sistema + Logo da Empresa */}
        <div className="md:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex flex-col justify-between gap-2.5">
          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Prévia ao Lado do Logo do Sistema
          </div>

          <div className="rounded-xl border border-[#18262C] bg-[#080E11] px-3 py-2.5 flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#34D399] to-[#059669] flex items-center justify-center text-white font-display font-bold text-sm shrink-0">
              V
            </div>
            <span className="h-5 w-px bg-white/15 shrink-0" aria-hidden="true" />
            <CompanyLogoMark
              company={{
                name: displayCompanyName,
                code: companyCode || 'EMP',
                logoUrl: effectivePreviewLogo,
              }}
              logoSrc={effectivePreviewLogo}
              size="sm"
              variant="sidebar_lockup"
            />
            <div className="min-w-0 flex-1">
              <div className="font-display text-xs font-bold tracking-tight text-white truncate">
                Vértice ITSM
              </div>
              <div className="text-[10px] text-slate-400 truncate">
                {displayCompanyName}
              </div>
            </div>
          </div>

          <div className="text-[10px] text-slate-400 dark:text-slate-500 leading-relaxed">
            Exibição combinada na barra lateral e no cabeçalho do sistema.
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          {errorMsg}
        </div>
      )}
    </div>
  );
}
