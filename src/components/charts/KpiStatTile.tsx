import React from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';

export interface KpiDelta {
  /** Texto já formatado, com sinal (ex.: "+12%", "−3 p.p."). */
  text: string;
  direction: 'up' | 'down' | 'flat';
  /** true = variação boa, false = ruim, null = neutra. */
  good: boolean | null;
}

/**
 * Calcula a variação entre o período atual e o anterior.
 * `mode: 'percent'` compara em %, `mode: 'points'` em pontos percentuais
 * (para indicadores que já são porcentagens) e `mode: 'absolute'` em unidades.
 */
export function computeKpiDelta(
  current: number | null,
  previous: number | null,
  opts: { higherIsBetter: boolean; mode: 'percent' | 'points' | 'absolute'; decimals?: number }
): KpiDelta | null {
  if (current === null || previous === null) return null;
  const diff = current - previous;
  if (Math.abs(diff) < 1e-9) return { text: 'estável', direction: 'flat', good: null };

  let text: string;
  if (opts.mode === 'percent') {
    if (previous === 0) return null;
    const pct = Math.round((diff / previous) * 100);
    if (pct === 0) return { text: 'estável', direction: 'flat', good: null };
    text = `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`;
  } else {
    const decimals = opts.decimals ?? 0;
    const abs = Math.abs(diff).toFixed(decimals).replace('.', ',');
    text = `${diff > 0 ? '+' : '−'}${abs}${opts.mode === 'points' ? ' p.p.' : ''}`;
  }
  const direction = diff > 0 ? 'up' : 'down';
  return { text, direction, good: diff > 0 === opts.higherIsBetter };
}

function Sparkline({ data, label }: { data: number[]; label: string }) {
  const width = 120;
  const height = 36;
  if (data.length < 2) return null;
  const max = Math.max(...data, 1);
  const pts = data.map((v, i) => ({
    x: 4 + (i / (data.length - 1)) * (width - 8),
    y: height - 4 - (v / max) * (height - 8),
  }));
  const last = pts[pts.length - 1];
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${label}: ${data.join(', ')}`}
      className="shrink-0 overflow-visible"
    >
      <polyline
        points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-slate-300 dark:text-slate-600"
      />
      <circle
        cx={last.x}
        cy={last.y}
        r={4}
        className="fill-emerald-500 stroke-white dark:fill-emerald-400 dark:stroke-[#0B1216]"
        strokeWidth={2}
      />
    </svg>
  );
}

export interface KpiStatTileProps {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  /** null = sem dados do período anterior; omitido = indicador sem comparação. */
  delta?: KpiDelta | null;
  /** Ex.: "vs. 7 dias anteriores". */
  comparisonLabel?: string;
  footnote?: string;
  trend?: number[];
  trendLabel?: string;
  onClick?: () => void;
}

export function KpiStatTile({
  label,
  value,
  icon: Icon,
  delta,
  comparisonLabel,
  footnote,
  trend,
  trendLabel,
  onClick,
}: KpiStatTileProps) {
  const DeltaIcon =
    delta?.direction === 'up' ? ArrowUpRight : delta?.direction === 'down' ? ArrowDownRight : ArrowRight;
  const deltaTone =
    delta?.good === true
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
      : delta?.good === false
        ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300'
        : 'bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300';

  const Wrapper = onClick ? 'button' : 'div';

  return (
    <Wrapper
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`group flex h-full flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-[#18262C] dark:bg-[#0B1216] ${
        onClick
          ? 'cursor-pointer transition-colors hover:border-emerald-300 dark:hover:border-emerald-500/40'
          : ''
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-medium text-slate-600 dark:text-slate-300">{label}</span>
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-500 group-hover:text-emerald-600 dark:bg-white/5 dark:text-slate-400 dark:group-hover:text-emerald-400">
          <Icon className="h-4 w-4" />
        </span>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-end justify-between gap-3">
          <div className="font-display text-[28px] font-semibold leading-none tracking-tight tabular-nums text-slate-900 dark:text-white">
            {value}
          </div>
          {trend && <Sparkline data={trend} label={trendLabel ?? label} />}
        </div>
        {delta !== undefined && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {delta ? (
            <span
              className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-semibold tabular-nums ${deltaTone}`}
            >
              <DeltaIcon className="h-3 w-3" aria-hidden="true" />
              {delta.text}
            </span>
          ) : (
            <span className="text-slate-400 dark:text-slate-500">sem dados do período anterior</span>
          )}
          {delta && comparisonLabel && <span className="text-slate-500 dark:text-slate-400">{comparisonLabel}</span>}
        </div>
        )}
        {footnote && (
          <div className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">{footnote}</div>
        )}
      </div>
    </Wrapper>
  );
}
