import React, { useId } from 'react';

/**
 * Medidores (gauges) de SLA.
 * - `SlaNeedleGauge`: arco em gradiente vermelho → laranja → amarelo → verde com ponteiro.
 * - `SlaThresholdGauge`: estilo painel de monitoramento, com anel externo de faixas
 *   (vermelho / laranja / verde) e preenchimento na cor da faixa atingida.
 */

/** Paleta de status no estilo de painéis de monitoramento (tons sóbrios). */
export const GAUGE_COLORS = {
  green: '#73BF69',
  yellow: '#FADE2A',
  orange: '#FF9830',
  red: '#F2495C',
  gray: '#8E8E8E',
  blue: '#5794F2',
  track: 'rgba(148,163,184,0.18)',
} as const;

export interface GaugeThresholds {
  /** Abaixo deste valor: vermelho. */
  red: number;
  /** Abaixo deste valor (e acima de `red`): laranja. Acima: verde. */
  orange: number;
}

export const DEFAULT_SLA_THRESHOLDS: GaugeThresholds = { red: 60, orange: 80 };

export function thresholdColor(value: number, t: GaugeThresholds = DEFAULT_SLA_THRESHOLDS): string {
  if (value < t.red) return GAUGE_COLORS.red;
  if (value < t.orange) return GAUGE_COLORS.orange;
  return GAUGE_COLORS.green;
}

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  // 0° = topo, sentido horário
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const s = polar(cx, cy, r, startDeg);
  const e = polar(cx, cy, r, endDeg);
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

const clamp = (v: number) => Math.max(0, Math.min(100, v));

interface BaseGaugeProps {
  value: number | null;
  label: string;
  sublabel?: string;
  /** Texto exibido no lugar do número (ex.: "N/A"). */
  display?: string;
}

/* -------------------------------------------------------------------------- */
/* Medidor com ponteiro e arco em gradiente                                    */
/* -------------------------------------------------------------------------- */
export function SlaNeedleGauge({ value, label, sublabel, display }: BaseGaugeProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const sweep = 200;
  const start = -sweep / 2;
  const end = sweep / 2;
  const cx = 120;
  const cy = 112;
  const r = 86;
  const v = value === null ? 0 : clamp(value);
  const angle = start + (sweep * v) / 100;
  const tip = polar(cx, cy, r - 12, angle);
  const baseL = polar(cx, cy, r - 30, angle - 5);
  const baseR = polar(cx, cy, r - 30, angle + 5);
  const color = value === null ? GAUGE_COLORS.gray : thresholdColor(v);
  const ticks = [0, 25, 50, 75, 100];

  return (
    <figure className="flex flex-col items-center" aria-label={`${label}: ${display ?? (value === null ? 'sem dados' : `${v}%`)}`}>
      <svg viewBox="0 0 240 140" className="w-full max-w-[260px]" role="img">
        <defs>
          <linearGradient id={`g-${id}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={GAUGE_COLORS.red} />
            <stop offset="35%" stopColor={GAUGE_COLORS.orange} />
            <stop offset="60%" stopColor={GAUGE_COLORS.yellow} />
            <stop offset="80%" stopColor={GAUGE_COLORS.green} />
            <stop offset="100%" stopColor="#37872D" />
          </linearGradient>
          <filter id={`s-${id}`} x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodOpacity="0.45" />
          </filter>
        </defs>

        {/* faixa em gradiente */}
        <path d={arcPath(cx, cy, r, start, end)} fill="none" stroke={`url(#g-${id})`} strokeWidth="20" strokeLinecap="butt" />
        {/* trilho interno */}
        <path d={arcPath(cx, cy, r - 17, start, end)} fill="none" stroke={GAUGE_COLORS.track} strokeWidth="5" />
        <path d={arcPath(cx, cy, r - 17, start, angle)} fill="none" stroke={color} strokeWidth="5" />

        {/* marcas */}
        {ticks.map((t) => {
          const a = start + (sweep * t) / 100;
          const p1 = polar(cx, cy, r + 11, a);
          const p2 = polar(cx, cy, r + 4, a);
          const pl = polar(cx, cy, r + 21, a);
          return (
            <g key={t}>
              <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} className="stroke-slate-400 dark:stroke-slate-500" strokeWidth="1.5" />
              <text x={pl.x} y={pl.y + 3} textAnchor="middle" className="fill-slate-400 dark:fill-slate-500" fontSize="8">
                {t}
              </text>
            </g>
          );
        })}

        {/* marcador (triângulo apontando para o arco) */}
        {value !== null && (
          <polygon
            points={`${tip.x},${tip.y} ${baseL.x},${baseL.y} ${baseR.x},${baseR.y}`}
            className="fill-slate-800 dark:fill-white"
            filter={`url(#s-${id})`}
          />
        )}

        <text x={cx} y={cy + 6} textAnchor="middle" className="fill-slate-900 dark:fill-white" fontSize="34" fontWeight="700">
          {display ?? (value === null ? '—' : `${v}%`)}
        </text>
      </svg>
      <figcaption className="-mt-1 text-center">
        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">{label}</div>
        {sublabel && <div className="text-[10px] text-slate-500 dark:text-slate-400">{sublabel}</div>}
      </figcaption>
    </figure>
  );
}

/* -------------------------------------------------------------------------- */
/* Medidor de faixas (anel externo de limites + preenchimento)                 */
/* -------------------------------------------------------------------------- */
export function SlaThresholdGauge({
  value,
  label,
  sublabel,
  display,
  thresholds = DEFAULT_SLA_THRESHOLDS,
  title,
}: BaseGaugeProps & { thresholds?: GaugeThresholds; title?: string }) {
  const sweep = 240;
  const start = -sweep / 2;
  const end = sweep / 2;
  const cx = 100;
  const cy = 92;
  const r = 62;
  const v = value === null ? 0 : clamp(value);
  const angle = start + (sweep * v) / 100;
  const color = value === null ? GAUGE_COLORS.gray : thresholdColor(v, thresholds);
  const at = (p: number) => start + (sweep * p) / 100;

  return (
    <figure
      className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50/60 px-2 pb-3 pt-2 dark:border-[#22325A] dark:bg-[#0B1428]"
      title={title}
      aria-label={`${label}: ${display ?? (value === null ? 'sem dados' : `${v}%`)}`}
    >
      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">{label}</div>
      <svg viewBox="0 0 200 135" className="w-full max-w-[200px]" role="img">
        {/* anel externo de limites */}
        <path d={arcPath(cx, cy, r + 13, at(0), at(thresholds.red))} fill="none" stroke={GAUGE_COLORS.red} strokeWidth="4" />
        <path d={arcPath(cx, cy, r + 13, at(thresholds.red), at(thresholds.orange))} fill="none" stroke={GAUGE_COLORS.orange} strokeWidth="4" />
        <path d={arcPath(cx, cy, r + 13, at(thresholds.orange), at(100))} fill="none" stroke={GAUGE_COLORS.green} strokeWidth="4" />
        {/* trilho + valor */}
        <path d={arcPath(cx, cy, r, start, end)} fill="none" stroke={GAUGE_COLORS.track} strokeWidth="18" />
        {value !== null && v > 0 && (
          <path
            d={arcPath(cx, cy, r, start, angle)}
            fill="none"
            stroke={color}
            strokeWidth="18"
            style={{ transition: 'stroke 0.4s' }}
          />
        )}
        <text x={cx} y={cy + 12} textAnchor="middle" className="fill-slate-900 dark:fill-white" fontSize="28" fontWeight="700">
          {display ?? (value === null ? 'N/A' : `${v}%`)}
        </text>
      </svg>
      {sublabel && <div className="-mt-3 text-center text-[10px] leading-tight text-slate-500 dark:text-slate-400">{sublabel}</div>}
    </figure>
  );
}
