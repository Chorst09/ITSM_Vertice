import React, { useId, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import type { Asset } from '../../types/itsm';
import { buildDefaultMonitoringConfig, evaluateAssetHealth } from '../../utils/monitoring';

function useSafeSvgId(prefix: string): string {
  const raw = useId();
  return `${prefix}-${raw.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

function buildSmoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const curr = pts[i];
    const next = pts[i + 1];
    const cx = (curr.x + next.x) / 2;
    d += ` C ${cx.toFixed(1)} ${curr.y.toFixed(1)}, ${cx.toFixed(1)} ${next.y.toFixed(1)}, ${next.x.toFixed(1)} ${next.y.toFixed(1)}`;
  }
  return d;
}

/* -------------------------------------------------------------------------- */
/* 1. Série Temporal Luminosa de Telemetria da Frota (CPU, Latência, Temp)    */
/* -------------------------------------------------------------------------- */
export interface TelemetryTimelinePoint {
  label: string;
  avgCpu: number;
  avgLatencyMs: number;
  avgTempC: number;
  alertsCount: number;
}

export function FleetTelemetryAreaChart({
  data,
  chartMode = 'area',
  latencyThresholdMs = 120,
}: {
  data: TelemetryTimelinePoint[];
  chartMode?: 'area' | 'bar';
  latencyThresholdMs?: number;
}) {
  const uid = useSafeSvgId('fleet-trend');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showCpu, setShowCpu] = useState(true);
  const [showLatency, setShowLatency] = useState(true);
  const [showTemp, setShowTemp] = useState(true);

  const width = 680;
  const height = 250;
  const padL = 42;
  const padR = 22;
  const padT = 30;
  const padB = 34;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;

  // Normalize scale: CPU (0..100%), Temp (0..100°C), Latency scaled cleanly into chart height
  const maxLatencyScale = useMemo(() => {
    const highestLat = Math.max(
      ...data.map((d) => d.avgLatencyMs),
      latencyThresholdMs * 1.25,
      100
    );
    return Math.ceil(highestLat / 20) * 20;
  }, [data, latencyThresholdMs]);

  const coords = useMemo(() => {
    const count = Math.max(data.length, 1);
    return data.map((d, idx) => {
      const x =
        chartMode === 'bar'
          ? padL + ((idx + 0.5) / count) * chartW
          : padL + (idx / Math.max(data.length - 1, 1)) * chartW;
      const yCpu = padT + chartH - (Math.min(100, d.avgCpu) / 100) * chartH;
      const yTemp = padT + chartH - (Math.min(100, d.avgTempC) / 100) * chartH;
      const yLat =
        padT +
        chartH -
        (Math.min(maxLatencyScale, d.avgLatencyMs) / maxLatencyScale) * chartH;
      return { ...d, x, yCpu, yTemp, yLat };
    });
  }, [data, chartMode, chartW, chartH, maxLatencyScale]);

  const peakLatencyCoord = useMemo(() => {
    if (coords.length === 0) return null;
    return coords.reduce((best, cur) =>
      cur.avgLatencyMs >= best.avgLatencyMs ? cur : best
    );
  }, [coords]);

  const cpuPath = buildSmoothPath(coords.map((c) => ({ x: c.x, y: c.yCpu })));
  const latPath = buildSmoothPath(coords.map((c) => ({ x: c.x, y: c.yLat })));
  const tempPath = buildSmoothPath(coords.map((c) => ({ x: c.x, y: c.yTemp })));

  const latArea =
    coords.length > 0
      ? `${latPath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + chartH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + chartH).toFixed(1)} Z`
      : '';
  const cpuArea =
    coords.length > 0
      ? `${cpuPath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + chartH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + chartH).toFixed(1)} Z`
      : '';

  const thresholdY =
    padT +
    chartH -
    (Math.min(maxLatencyScale, latencyThresholdMs) / maxLatencyScale) * chartH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    pctLabel: `${Math.round(t * 100)}%`,
    latLabel: `${Math.round(maxLatencyScale * t)}ms`,
    y: padT + chartH - t * chartH,
  }));

  const hovered = hoverIdx !== null ? coords[hoverIdx] : null;
  const barSlotW = chartW / Math.max(coords.length, 1);
  const singleBarW = Math.min(20, Math.max(8, barSlotW * 0.24));

  return (
    <div className="relative select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Série temporal de telemetria de latência, CPU e temperatura"
      >
        <defs>
          <linearGradient id={`${uid}-area-lat`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.38" />
            <stop offset="65%" stopColor="#6366f1" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${uid}-area-cpu`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.34" />
            <stop offset="65%" stopColor="#0284c7" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${uid}-stroke-lat`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#a78bfa" />
            <stop offset="100%" stopColor="#6366f1" />
          </linearGradient>
          <linearGradient id={`${uid}-stroke-cpu`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#0ea5e9" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
          <linearGradient id={`${uid}-beam`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c4b5fd" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.05" />
          </linearGradient>
          <filter id={`${uid}-glow`} x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Grade Horizontal */}
        {yTicks.map((tk) => (
          <g key={tk.pctLabel}>
            <line
              x1={padL}
              y1={tk.y}
              x2={width - padR}
              y2={tk.y}
              stroke="currentColor"
              className="text-slate-200 dark:text-sky-950/90"
              strokeDasharray="3 3"
            />
            <text
              x={padL - 8}
              y={tk.y + 3}
              textAnchor="end"
              fontSize="9.5"
              className="fill-slate-400 font-mono tabular-nums"
            >
              {showLatency ? tk.latLabel : tk.pctLabel}
            </text>
          </g>
        ))}

        {/* Linha de Threshold de Latência */}
        {showLatency && (
          <g className="pointer-events-none">
            <line
              x1={padL}
              y1={thresholdY}
              x2={width - padR}
              y2={thresholdY}
              stroke="#f59e0b"
              strokeWidth="1.5"
              strokeDasharray="5 4"
              opacity={0.75}
            />
            <text
              x={width - padR}
              y={thresholdY - 5}
              textAnchor="end"
              fontSize="9"
              className="fill-amber-600 dark:fill-amber-400 font-mono font-semibold tabular-nums"
            >
              Limite Latência {latencyThresholdMs}ms
            </text>
          </g>
        )}

        {/* Feixe luminoso de pico de latência */}
        {peakLatencyCoord && chartMode === 'area' && showLatency && (
          <g className="pointer-events-none">
            <line
              x1={peakLatencyCoord.x}
              y1={peakLatencyCoord.yLat}
              x2={peakLatencyCoord.x}
              y2={padT + chartH}
              stroke={`url(#${uid}-beam)`}
              strokeWidth="2.2"
            />
            <circle
              cx={peakLatencyCoord.x}
              cy={peakLatencyCoord.yLat}
              r="5"
              fill="#ffffff"
              stroke="#a78bfa"
              strokeWidth="2.4"
              filter={`url(#${uid}-glow)`}
            />
            <text
              x={peakLatencyCoord.x}
              y={Math.max(13, peakLatencyCoord.yLat - 12)}
              textAnchor="middle"
              fontSize="9.5"
              fontWeight="700"
              className="fill-violet-600 dark:fill-violet-300 font-mono tabular-nums"
            >
              Pico {peakLatencyCoord.avgLatencyMs}ms
            </text>
          </g>
        )}

        {hovered && (
          <rect
            x={hovered.x - 16}
            y={padT}
            width={32}
            height={chartH}
            rx={6}
            className="fill-cyan-500/[0.08]"
          />
        )}

        {chartMode === 'area' ? (
          <>
            {showLatency && (
              <motion.path
                d={latArea}
                fill={`url(#${uid}-area-lat)`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.4 }}
              />
            )}
            {showCpu && (
              <motion.path
                d={cpuArea}
                fill={`url(#${uid}-area-cpu)`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5 }}
              />
            )}
            {showLatency && (
              <motion.path
                d={latPath}
                fill="none"
                stroke={`url(#${uid}-stroke-lat)`}
                strokeWidth="2.8"
                strokeLinecap="round"
                filter={`url(#${uid}-glow)`}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
              />
            )}
            {showCpu && (
              <motion.path
                d={cpuPath}
                fill="none"
                stroke={`url(#${uid}-stroke-cpu)`}
                strokeWidth="2.6"
                strokeLinecap="round"
                filter={`url(#${uid}-glow)`}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.7, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
              />
            )}
            {showTemp && (
              <motion.path
                d={tempPath}
                fill="none"
                stroke="#f59e0b"
                strokeWidth="2"
                strokeDasharray="4 3"
                strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.7, delay: 0.1 }}
              />
            )}
          </>
        ) : (
          <g>
            {coords.map((pt, idx) => {
              const latH = Math.max(2, padT + chartH - pt.yLat);
              const cpuH = Math.max(2, padT + chartH - pt.yCpu);
              const isHover = hoverIdx === idx;
              return (
                <g key={pt.label}>
                  {showLatency && (
                    <motion.rect
                      x={showCpu ? pt.x - singleBarW - 2 : pt.x - singleBarW / 2}
                      y={pt.yLat}
                      width={singleBarW}
                      height={latH}
                      rx={4}
                      fill={`url(#${uid}-stroke-lat)`}
                      filter={isHover ? `url(#${uid}-glow)` : undefined}
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      transition={{ duration: 0.4, delay: idx * 0.03 }}
                      style={{ transformOrigin: `${pt.x}px ${padT + chartH}px` }}
                      opacity={hoverIdx !== null && !isHover ? 0.5 : 1}
                    />
                  )}
                  {showCpu && (
                    <motion.rect
                      x={showLatency ? pt.x + 2 : pt.x - singleBarW / 2}
                      y={pt.yCpu}
                      width={singleBarW}
                      height={cpuH}
                      rx={4}
                      fill={`url(#${uid}-stroke-cpu)`}
                      filter={isHover ? `url(#${uid}-glow)` : undefined}
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      transition={{ duration: 0.4, delay: idx * 0.03 + 0.04 }}
                      style={{ transformOrigin: `${pt.x}px ${padT + chartH}px` }}
                      opacity={hoverIdx !== null && !isHover ? 0.5 : 1}
                    />
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* Crosshair interativo */}
        {hovered && (
          <g>
            <line
              x1={hovered.x}
              y1={padT}
              x2={hovered.x}
              y2={padT + chartH}
              stroke="#22d3ee"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            {showLatency && (
              <circle
                cx={hovered.x}
                cy={hovered.yLat}
                r="5"
                fill="#ffffff"
                stroke="#8b5cf6"
                strokeWidth="2.4"
                filter={`url(#${uid}-glow)`}
              />
            )}
            {showCpu && (
              <circle
                cx={hovered.x}
                cy={hovered.yCpu}
                r="5"
                fill="#ffffff"
                stroke="#22d3ee"
                strokeWidth="2.4"
                filter={`url(#${uid}-glow)`}
              />
            )}
            {showTemp && (
              <circle
                cx={hovered.x}
                cy={hovered.yTemp}
                r="4"
                fill="#f59e0b"
                className="stroke-white dark:stroke-[#0B1216]"
                strokeWidth="1.8"
              />
            )}
          </g>
        )}

        {/* Eixo X e zonas de hover */}
        {coords.map((pt, idx) => (
          <g key={pt.label}>
            <text
              x={pt.x}
              y={height - 8}
              textAnchor="middle"
              fontSize="10"
              className={`${
                hoverIdx === idx
                  ? 'fill-slate-900 dark:fill-cyan-300 font-semibold'
                  : 'fill-slate-400'
              } font-mono`}
            >
              {pt.label}
            </text>
            <rect
              x={
                chartMode === 'bar'
                  ? pt.x - barSlotW / 2
                  : pt.x - chartW / Math.max(coords.length * 2, 2)
              }
              y={padT}
              width={
                chartMode === 'bar'
                  ? barSlotW
                  : chartW / Math.max(coords.length - 1, 1)
              }
              height={chartH + 22}
              fill="transparent"
              className="cursor-crosshair"
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
            />
          </g>
        ))}
      </svg>

      {hovered && (
        <div
          className="pointer-events-none absolute top-2 z-10 rounded-xl border border-slate-200 dark:border-[#18262C] bg-white/95 px-3.5 py-2.5 text-xs text-slate-900 shadow-xl backdrop-blur-md dark:bg-[#0B1216]/95 dark:text-white"
          style={{
            left: `${Math.min(Math.max((hovered.x / width) * 100, 10), 70)}%`,
          }}
        >
          <div className="font-semibold text-slate-800 dark:text-cyan-300 mb-1.5 border-b border-slate-100 dark:border-slate-800 pb-1 font-mono">
            Janela {hovered.label}
          </div>
          <div className="space-y-0.5 tabular-nums">
            <div className="flex items-center justify-between gap-5">
              <span className="text-violet-600 dark:text-violet-300">Latência média:</span>
              <strong className="font-mono">{hovered.avgLatencyMs} ms</strong>
            </div>
            <div className="flex items-center justify-between gap-5">
              <span className="text-sky-700 dark:text-cyan-300">CPU média:</span>
              <strong className="font-mono">{hovered.avgCpu}%</strong>
            </div>
            <div className="flex items-center justify-between gap-5">
              <span className="text-amber-600 dark:text-amber-400">Temp média:</span>
              <strong className="font-mono">{hovered.avgTempC}°C</strong>
            </div>
            <div className="flex items-center justify-between gap-5">
              <span className="text-slate-500 dark:text-slate-400">Eventos:</span>
              <strong className="font-mono">{hovered.alertsCount}</strong>
            </div>
          </div>
        </div>
      )}

      {/* Rodapé interativo de séries */}
      <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-[#18262C] flex flex-wrap items-center justify-between gap-3 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setShowLatency((v) => !v || (!showCpu && !showTemp))}
            className={`inline-flex items-center gap-1.5 font-medium transition-opacity ${
              showLatency
                ? 'text-slate-700 dark:text-slate-200 opacity-100'
                : 'text-slate-400 opacity-50'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-xs bg-violet-500" />
            Latência (ms)
          </button>
          <button
            type="button"
            onClick={() => setShowCpu((v) => !v || (!showLatency && !showTemp))}
            className={`inline-flex items-center gap-1.5 font-medium transition-opacity ${
              showCpu
                ? 'text-slate-700 dark:text-slate-200 opacity-100'
                : 'text-slate-400 opacity-50'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-xs bg-cyan-400" />
            CPU (%)
          </button>
          <button
            type="button"
            onClick={() => setShowTemp((v) => !v || (!showCpu && !showLatency))}
            className={`inline-flex items-center gap-1.5 font-medium transition-opacity ${
              showTemp
                ? 'text-slate-700 dark:text-slate-200 opacity-100'
                : 'text-slate-400 opacity-50'
            }`}
          >
            <span className="w-3 h-0.5 bg-amber-400" />
            Temperatura (°C)
          </button>
        </div>
        <span className="font-mono font-semibold text-cyan-600 dark:text-cyan-300 tabular-nums">
          {peakLatencyCoord
            ? `Pico ${peakLatencyCoord.avgLatencyMs}ms (${peakLatencyCoord.label})`
            : 'Telemetria Contínua'}
        </span>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Colunas Verticais Luminosas CPU × RAM + Curva Térmica por Equipamento   */
/* -------------------------------------------------------------------------- */
export function EquipmentResourceColumnsChart({
  assets,
  onSelectAsset,
}: {
  assets: Asset[];
  onSelectAsset: (assetId: string) => void;
}) {
  const uid = useSafeSvgId('eq-cols');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const topItems = useMemo(() => {
    return [...assets]
      .sort((a, b) => {
        const sA = (a.cpuPct ?? 0) + (a.memoryPct ?? 0) * 0.7 + (a.tempC ?? 0);
        const sB = (b.cpuPct ?? 0) + (b.memoryPct ?? 0) * 0.7 + (b.tempC ?? 0);
        return sB - sA;
      })
      .slice(0, 8);
  }, [assets]);

  if (topItems.length === 0) {
    return (
      <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
        Nenhum equipamento disponível para comparação de carga.
      </div>
    );
  }

  const svgW = 580;
  const svgH = 236;
  const padL = 34;
  const padR = 14;
  const padT = 24;
  const padB = 42;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const slotW = plotW / Math.max(topItems.length, 1);
  const colW = Math.min(18, Math.max(9, slotW * 0.28));

  const tempPts = topItems.map((a, idx) => {
    const cx = padL + slotW * idx + slotW / 2;
    const tempRatio = Math.min(100, Math.max(0, a.tempC ?? 36)) / 100;
    const cy = padT + plotH - tempRatio * plotH;
    return { x: cx, y: cy };
  });
  const tempPath = buildSmoothPath(tempPts);
  const hoveredAsset = hoveredIdx !== null ? topItems[hoveredIdx] : null;
  const hoveredHealth = hoveredAsset ? evaluateAssetHealth(hoveredAsset) : null;

  return (
    <div className="relative space-y-2 select-none">
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Comparativo luminoso de CPU, memória e temperatura por equipamento"
      >
        <defs>
          <linearGradient id={`${uid}-cpu`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#22d3ee" />
            <stop offset="100%" stopColor="#0284c7" stopOpacity="0.28" />
          </linearGradient>
          <linearGradient id={`${uid}-cpu-crit`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#fb7185" />
            <stop offset="100%" stopColor="#e11d48" stopOpacity="0.32" />
          </linearGradient>
          <linearGradient id={`${uid}-ram`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#a78bfa" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0.26" />
          </linearGradient>
          <filter id={`${uid}-glow`} x="-35%" y="-35%" width="170%" height="170%">
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {[25, 50, 75, 100].map((pct) => {
          const y = padT + plotH - (pct / 100) * plotH;
          return (
            <g key={pct}>
              <line
                x1={padL}
                y1={y}
                x2={svgW - padR}
                y2={y}
                stroke="currentColor"
                strokeDasharray="3 4"
                className="text-slate-200 dark:text-[#18262C]"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="9.5"
                className="fill-slate-400 font-mono tabular-nums"
              >
                {pct}%
              </text>
            </g>
          );
        })}

        {/* Linha de alerta 85% */}
        <line
          x1={padL}
          y1={padT + plotH * 0.15}
          x2={svgW - padR}
          y2={padT + plotH * 0.15}
          stroke="#f43f5e"
          strokeWidth="1.2"
          strokeDasharray="4 4"
          opacity={0.55}
        />

        {topItems.map((asset, idx) => {
          const cfg = asset.monitoringConfig ?? buildDefaultMonitoringConfig(asset);
          const cpu = Math.min(100, Math.max(0, asset.cpuPct ?? 0));
          const ram = Math.min(100, Math.max(0, asset.memoryPct ?? 0));
          const cpuH = Math.max(6, (cpu / 100) * plotH);
          const ramH = Math.max(6, (ram / 100) * plotH);
          const centerX = padL + slotW * idx + slotW / 2;
          const xCpu = centerX - colW - 1.5;
          const xRam = centerX + 1.5;
          const yCpu = padT + plotH - cpuH;
          const yRam = padT + plotH - ramH;
          const isHover = hoveredIdx === idx;
          const isCpuCrit = cpu >= cfg.thresholds.cpuCriticalPct;

          return (
            <g
              key={asset.id}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => onSelectAsset(asset.id)}
              className="cursor-pointer"
              opacity={hoveredIdx !== null && !isHover ? 0.48 : 1}
            >
              {/* Fundo sutil de slot */}
              <rect
                x={centerX - colW - 5}
                y={padT}
                width={colW * 2 + 10}
                height={plotH}
                rx={7}
                className={
                  isHover
                    ? 'fill-cyan-500/[0.08]'
                    : 'fill-slate-100/50 dark:fill-[#101A1F]/65'
                }
              />

              {/* Barra CPU */}
              <motion.rect
                x={xCpu}
                y={yCpu}
                width={colW}
                height={cpuH}
                rx={4}
                fill={
                  isCpuCrit ? `url(#${uid}-cpu-crit)` : `url(#${uid}-cpu)`
                }
                filter={isHover ? `url(#${uid}-glow)` : undefined}
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ duration: 0.45, delay: idx * 0.04 }}
                style={{ transformOrigin: `${xCpu + colW / 2}px ${padT + plotH}px` }}
              />
              <rect
                x={xCpu + 1.5}
                y={yCpu}
                width={Math.max(colW - 3, 2)}
                height={2.5}
                rx={1}
                fill="#ffffff"
                fillOpacity={0.85}
              />

              {/* Barra RAM */}
              <motion.rect
                x={xRam}
                y={yRam}
                width={colW}
                height={ramH}
                rx={4}
                fill={`url(#${uid}-ram)`}
                filter={isHover ? `url(#${uid}-glow)` : undefined}
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ duration: 0.45, delay: idx * 0.04 + 0.05 }}
                style={{ transformOrigin: `${xRam + colW / 2}px ${padT + plotH}px` }}
              />

              {/* Valor CPU topo */}
              <text
                x={centerX}
                y={Math.min(yCpu, yRam) - 6}
                textAnchor="middle"
                fontSize="9.5"
                fontWeight="700"
                className="fill-slate-700 dark:fill-slate-200 font-mono tabular-nums"
              >
                {cpu}%
              </text>

              {/* Tag curta */}
              <text
                x={centerX}
                y={padT + plotH + 15}
                textAnchor="middle"
                fontSize="8.8"
                fontWeight="600"
                className={
                  isHover
                    ? 'fill-cyan-600 dark:fill-cyan-300 font-mono'
                    : 'fill-slate-600 dark:fill-slate-300 font-mono'
                }
              >
                {asset.tag.length > 10 ? asset.tag.slice(0, 10) : asset.tag}
              </text>
              <text
                x={centerX}
                y={padT + plotH + 28}
                textAnchor="middle"
                fontSize="8"
                className="fill-slate-400 font-mono tabular-nums"
              >
                {asset.tempC ?? 36}°C
              </text>
            </g>
          );
        })}

        {/* Curva sobreposta de Temperatura */}
        <motion.path
          d={tempPath}
          fill="none"
          stroke="#fbbf24"
          strokeWidth="2"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.7 }}
          className="pointer-events-none"
        />
        {tempPts.map((pt, idx) => (
          <circle
            key={topItems[idx].id}
            cx={pt.x}
            cy={pt.y}
            r={hoveredIdx === idx ? 4.5 : 3}
            fill="#fbbf24"
            className="stroke-white dark:stroke-[#0B1216] pointer-events-none"
            strokeWidth="1.5"
          />
        ))}
      </svg>

      {/* Detalhe interativo do equipamento focado */}
      <div className="pt-2 border-t border-slate-100 dark:border-[#18262C] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-cyan-400" />
            CPU %
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-violet-400" />
            RAM %
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
            Temperatura (°C)
          </span>
        </div>

        {hoveredAsset && hoveredHealth ? (
          <span className="font-mono font-semibold text-cyan-700 dark:text-cyan-300 tabular-nums">
            {hoveredAsset.tag} · CPU {hoveredAsset.cpuPct ?? 0}% · RAM{' '}
            {hoveredAsset.memoryPct ?? 0}% · {hoveredAsset.tempC ?? 36}°C ·{' '}
            {hoveredAsset.latencyMs ?? 0}ms
          </span>
        ) : (
          <span className="text-slate-400">
            Passe o mouse ou clique em um equipamento para abrir sua configuração
          </span>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Matriz de Dispersão: Carga de CPU (%) × Latência da Sonda (ms)          */
/* -------------------------------------------------------------------------- */
export function LatencyLoadScatterChart({
  assets,
  onSelectAsset,
}: {
  assets: Asset[];
  onSelectAsset: (assetId: string) => void;
}) {
  const uid = useSafeSvgId('scatter');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const width = 540;
  const height = 228;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxLat = useMemo(() => {
    const peak = Math.max(
      ...assets.map((a) => a.lastProbeResult?.latencyMs ?? a.latencyMs ?? 0),
      200
    );
    return Math.ceil((peak * 1.15) / 50) * 50;
  }, [assets]);

  const points = useMemo(() => {
    return assets.map((asset) => {
      const cpu = Math.min(100, Math.max(0, asset.cpuPct ?? 0));
      const lat = Math.min(
        maxLat,
        Math.max(1, asset.lastProbeResult?.latencyMs ?? asset.latencyMs ?? 5)
      );
      const health = evaluateAssetHealth(asset);
      const x = padL + (cpu / 100) * plotW;
      const y = padT + plotH - (lat / maxLat) * plotH;
      const radius =
        asset.criticality === 'tier1' ? 6.5 : asset.criticality === 'tier2' ? 5.2 : 4.2;
      const color =
        health.level === 'critical' || health.level === 'unreachable'
          ? '#f43f5e'
          : health.level === 'warning'
            ? '#f59e0b'
            : '#10b981';

      return { asset, cpu, lat, health, x, y, radius, color };
    });
  }, [assets, maxLat, plotW, plotH]);

  const hovered = points.find((p) => p.asset.id === hoveredId) ?? null;

  return (
    <div className="relative select-none space-y-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Correlação entre carga de CPU e latência de rede dos equipamentos"
      >
        <defs>
          <filter id={`${uid}-glow`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Zona Crítica (Alta CPU + Alta Latência) */}
        <rect
          x={padL + plotW * 0.75}
          y={padT}
          width={plotW * 0.25}
          height={plotH * 0.5}
          rx={6}
          className="fill-rose-500/[0.06]"
        />

        {/* Grade X (CPU %) */}
        {[0, 25, 50, 75, 100].map((cpuTick) => {
          const x = padL + (cpuTick / 100) * plotW;
          return (
            <g key={cpuTick}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={padT + plotH}
                stroke="currentColor"
                strokeDasharray="3 3"
                className="text-slate-200 dark:text-[#18262C]"
              />
              <text
                x={x}
                y={height - 10}
                textAnchor="middle"
                fontSize="9.5"
                className="fill-slate-400 font-mono tabular-nums"
              >
                {cpuTick}%
              </text>
            </g>
          );
        })}

        {/* Grade Y (Latência ms) */}
        {[0, 0.25, 0.5, 0.75, 1].map((r) => {
          const y = padT + plotH - r * plotH;
          const val = Math.round(maxLat * r);
          return (
            <g key={val}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="currentColor"
                strokeDasharray="3 3"
                className="text-slate-200 dark:text-[#18262C]"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="9.5"
                className="fill-slate-400 font-mono tabular-nums"
              >
                {val}ms
              </text>
            </g>
          );
        })}

        {/* Pontos de Equipamentos */}
        {points.map((pt, idx) => {
          const isHover = hoveredId === pt.asset.id;
          return (
            <g
              key={pt.asset.id}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredId(pt.asset.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => onSelectAsset(pt.asset.id)}
              opacity={hoveredId && !isHover ? 0.42 : 1}
            >
              <motion.circle
                cx={pt.x}
                cy={pt.y}
                r={isHover ? pt.radius + 3 : pt.radius}
                fill={pt.color}
                fillOpacity={0.85}
                stroke="#ffffff"
                strokeWidth={isHover ? 2 : 1.2}
                filter={isHover || pt.color !== '#10b981' ? `url(#${uid}-glow)` : undefined}
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ duration: 0.35, delay: idx * 0.015 }}
              />
              {(isHover || pt.health.level === 'critical' || pt.health.level === 'unreachable') && (
                <text
                  x={pt.x}
                  y={pt.y - pt.radius - 5}
                  textAnchor="middle"
                  fontSize="8.8"
                  fontWeight="700"
                  className="fill-slate-800 dark:fill-slate-100 font-mono pointer-events-none"
                >
                  {pt.asset.tag}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hovered && (
        <div
          className="pointer-events-none absolute top-2 z-10 rounded-xl border border-slate-200 dark:border-[#18262C] bg-white/95 px-3 py-2 text-xs text-slate-900 shadow-xl backdrop-blur-md dark:bg-[#0B1216]/95 dark:text-white"
          style={{
            left: `${Math.min(Math.max((hovered.x / width) * 100, 10), 66)}%`,
          }}
        >
          <div className="font-mono font-bold text-emerald-700 dark:text-[#34D399]">
            {hovered.asset.tag}
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
            {hovered.asset.name}
          </div>
          <div className="mt-1 font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-200">
            CPU {hovered.cpu}% · Latência {hovered.lat} ms · Temp {hovered.asset.tempC ?? 36}°C
          </div>
        </div>
      )}

      <div className="pt-2 border-t border-slate-100 dark:border-[#18262C] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            Nominal
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
            Alerta
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            Crítico / Queda
          </span>
        </div>
        <span className="font-mono tabular-nums">Eixo X: CPU % · Eixo Y: Latência (ms)</span>
      </div>
    </div>
  );
}
