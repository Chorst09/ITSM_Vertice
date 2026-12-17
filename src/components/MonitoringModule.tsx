import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  Gauge,
  Play,
  Radio,
  RefreshCw,
  Search,
  Server,
  Sliders,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useItsm } from '../context/ItsmContext';
import type {
  Asset,
  MonitoringProtocol,
  ReachabilityProbeResult,
  ReachabilityProbeType,
} from '../types/itsm';
import {
  ASSET_CRITICALITY_LABELS,
  ASSET_STATUS_LABELS,
  ASSET_TYPE_LABELS,
  formatDateTimeBr,
} from '../utils/itil';
import {
  buildDefaultMonitoringConfig,
  evaluateAssetHealth,
  MONITORING_PROTOCOL_LABELS,
  PROBE_TYPE_LABELS,
} from '../utils/monitoring';
import {
  InteractiveDonutChart,
  MiniSparkline,
  SlaGaugeChart,
  SlaHealthBreakdownChart,
} from './charts/ItsmCharts';
import {
  EquipmentResourceColumnsChart,
  FleetTelemetryAreaChart,
  LatencyLoadScatterChart,
  type TelemetryTimelinePoint,
} from './charts/MonitoringCharts';
import { AssetEngineeringWorkbench } from './cmdb/AssetEngineeringWorkbench';

type HealthFilter = 'all' | 'nominal' | 'warning' | 'critical' | 'unreachable';

interface MonitoringModuleProps {
  globalSearch?: string;
  onSelectTicket: (ticketId: string) => void;
}

const PROTOCOL_SHORT_LABEL: Record<MonitoringProtocol, string> = {
  snmp: 'SNMP',
  prometheus_exporter: 'Exporter',
  agent: 'Agente',
  icmp_tcp_http: 'TCP/HTTP',
};

const PROTOCOL_COLORS: Record<
  MonitoringProtocol,
  { color: string; gradientTo: string }
> = {
  snmp: { color: '#06b6d4', gradientTo: '#0284c7' },
  prometheus_exporter: { color: '#8b5cf6', gradientTo: '#6366f1' },
  agent: { color: '#10b981', gradientTo: '#059669' },
  icmp_tcp_http: { color: '#f59e0b', gradientTo: '#d97706' },
};

function MetricBar({
  value,
  warnAt,
  critAt,
  suffix = '%',
}: {
  value: number;
  warnAt: number;
  critAt: number;
  suffix?: string;
}) {
  const clamped = Math.min(100, Math.max(0, value));
  const barColor =
    value >= critAt
      ? 'bg-rose-500'
      : value >= warnAt
        ? 'bg-amber-500'
        : 'bg-cyan-500';
  const textColor =
    value >= critAt
      ? 'text-rose-600 dark:text-rose-400 font-semibold'
      : value >= warnAt
        ? 'text-amber-600 dark:text-amber-400 font-semibold'
        : 'text-slate-700 dark:text-slate-200';

  return (
    <div className="space-y-1 min-w-[74px]">
      <div className={`text-[11px] font-mono tabular-nums ${textColor}`}>
        {value}
        {suffix}
      </div>
      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full ${barColor}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

export function MonitoringModule({
  globalSearch = '',
  onSelectTicket,
}: MonitoringModuleProps) {
  const {
    state,
    updateAsset,
    runAssetReachabilityProbe,
    runBatchReachabilityProbe,
  } = useItsm();

  const [localSearch, setLocalSearch] = useState('');
  const [healthFilter, setHealthFilter] = useState<HealthFilter>('all');
  const [protocolFilter, setProtocolFilter] = useState<MonitoringProtocol | 'all'>(
    'all'
  );
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [workbenchAssetId, setWorkbenchAssetId] = useState<string | null>(null);
  const [probingAssetId, setProbingAssetId] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState<string | null>(null);
  const [trendMode, setTrendMode] = useState<'area' | 'bar'>('area');

  // Sonda Avulsa (TCP / HTTP / HTTPS) no servidor
  const [showCustomProbe, setShowCustomProbe] = useState(false);
  const [customType, setCustomType] = useState<ReachabilityProbeType>('http');
  const [customHost, setCustomHost] = useState('127.0.0.1');
  const [customPort, setCustomPort] = useState(3000);
  const [customPath, setCustomPath] = useState('/api/auth/session');
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [customResult, setCustomResult] =
    useState<ReachabilityProbeResult | null>(null);

  const effectiveSearch = (localSearch || globalSearch).trim().toLowerCase();

  const clientScopedAssets = useMemo(() => {
    return state.assets.filter(
      (a) =>
        state.activeClientFilter === 'all' ||
        a.clientId === state.activeClientFilter
    );
  }, [state.assets, state.activeClientFilter]);

  const analyzedAssets = useMemo(() => {
    return clientScopedAssets.map((asset) => {
      const config = asset.monitoringConfig ?? buildDefaultMonitoringConfig(asset);
      const health = evaluateAssetHealth(asset);
      const client = state.clients.find((c) => c.id === asset.clientId);
      return {
        asset,
        config,
        health,
        clientName: client?.name ?? 'Infraestrutura MSP',
      };
    });
  }, [clientScopedAssets, state.clients]);

  const filteredAssets = useMemo(() => {
    return analyzedAssets.filter(({ asset, config, health, clientName }) => {
      if (healthFilter === 'nominal' && health.level !== 'nominal') return false;
      if (healthFilter === 'warning' && health.level !== 'warning') return false;
      if (
        healthFilter === 'critical' &&
        health.level !== 'critical' &&
        health.level !== 'unreachable'
      ) {
        return false;
      }
      if (healthFilter === 'unreachable' && health.level !== 'unreachable') {
        return false;
      }
      if (protocolFilter !== 'all' && config.protocol !== protocolFilter) {
        return false;
      }
      if (typeFilter !== 'all' && asset.type !== typeFilter) return false;
      if (!effectiveSearch) return true;
      return (
        asset.tag.toLowerCase().includes(effectiveSearch) ||
        asset.name.toLowerCase().includes(effectiveSearch) ||
        asset.ipOrEndpoint.toLowerCase().includes(effectiveSearch) ||
        config.targetHost.toLowerCase().includes(effectiveSearch) ||
        clientName.toLowerCase().includes(effectiveSearch)
      );
    });
  }, [
    analyzedAssets,
    healthFilter,
    protocolFilter,
    typeFilter,
    effectiveSearch,
  ]);

  const summary = useMemo(() => {
    const enabled = analyzedAssets.filter((x) => x.config.enabled);
    const total = enabled.length;
    const online = enabled.filter(
      (x) =>
        x.asset.lastProbeResult?.reachable !== false &&
        x.health.level !== 'unreachable'
    ).length;
    const breached = enabled.filter((x) => x.health.breaches.length > 0).length;
    const criticalCount = enabled.filter(
      (x) => x.health.level === 'critical' || x.health.level === 'unreachable'
    ).length;
    const avgLatency =
      total > 0
        ? Math.round(
            enabled.reduce(
              (acc, x) =>
                acc +
                (x.asset.lastProbeResult?.latencyMs ?? x.asset.latencyMs ?? 0),
              0
            ) / total
          )
        : 0;
    const avgCpu =
      total > 0
        ? Math.round(
            enabled.reduce((acc, x) => acc + (x.asset.cpuPct ?? 0), 0) / total
          )
        : 0;
    const reachabilityPct =
      total > 0 ? Math.round((online / total) * 100) : 100;

    return {
      total,
      online,
      breached,
      criticalCount,
      avgLatency,
      avgCpu,
      reachabilityPct,
    };
  }, [analyzedAssets]);

  const protocolSegments = useMemo(() => {
    const counts: Record<MonitoringProtocol, number> = {
      snmp: 0,
      prometheus_exporter: 0,
      agent: 0,
      icmp_tcp_http: 0,
    };
    analyzedAssets.forEach(({ config }) => {
      counts[config.protocol] += 1;
    });
    return (Object.keys(counts) as MonitoringProtocol[]).map((proto) => ({
      id: proto,
      label: PROTOCOL_SHORT_LABEL[proto],
      value: counts[proto],
      color: PROTOCOL_COLORS[proto].color,
      gradientTo: PROTOCOL_COLORS[proto].gradientTo,
    }));
  }, [analyzedAssets]);

  const healthBreakdownItems = useMemo(() => {
    let nominal = 0;
    let warning = 0;
    let critical = 0;
    let unreachable = 0;

    analyzedAssets
      .filter((x) => x.config.enabled)
      .forEach(({ health }) => {
        if (health.level === 'nominal') nominal += 1;
        else if (health.level === 'warning') warning += 1;
        else if (health.level === 'critical') critical += 1;
        else unreachable += 1;
      });

    return [
      {
        id: 'nominal',
        label: 'Nominais',
        detail: 'Dentro de todos os thresholds',
        count: nominal,
        color: '#10b981',
        gradientTo: '#22d3ee',
      },
      {
        id: 'warning',
        label: 'Em Alerta (Warning)',
        detail: 'Aproximando limite operacional',
        count: warning,
        color: '#f59e0b',
        gradientTo: '#fbbf24',
      },
      {
        id: 'critical',
        label: 'Críticos (Threshold)',
        detail: 'Violação de CPU, RAM, Temp ou Latência',
        count: critical,
        color: '#f43f5e',
        gradientTo: '#fb7185',
      },
      {
        id: 'unreachable',
        label: 'Sem Resposta (Sonda)',
        detail: 'Falha de handshake TCP / HTTP',
        count: unreachable,
        color: '#a855f7',
        gradientTo: '#f43f5e',
      },
    ];
  }, [analyzedAssets]);

  const telemetryTimeline = useMemo<TelemetryTimelinePoint[]>(() => {
    const baseCpu = summary.avgCpu || 42;
    const baseLat = summary.avgLatency || 28;
    const avgTemp =
      analyzedAssets.length > 0
        ? Math.round(
            analyzedAssets.reduce((acc, x) => acc + (x.asset.tempC ?? 38), 0) /
              analyzedAssets.length
          )
        : 38;
    const eventCount = state.monitoringEvents.length;
    const windows = [
      { label: '-6h', cpuOffset: -8, latFactor: 0.78, tempOffset: -3, alertWeight: 0 },
      { label: '-5h', cpuOffset: -5, latFactor: 0.85, tempOffset: -2, alertWeight: 1 },
      { label: '-4h', cpuOffset: 3, latFactor: 1.08, tempOffset: 1, alertWeight: 1 },
      { label: '-3h', cpuOffset: 9, latFactor: 1.24, tempOffset: 3, alertWeight: Math.max(1, Math.round(eventCount * 0.4)) },
      { label: '-2h', cpuOffset: 4, latFactor: 1.12, tempOffset: 2, alertWeight: Math.max(1, Math.round(eventCount * 0.3)) },
      { label: '-1h', cpuOffset: -2, latFactor: 0.94, tempOffset: 0, alertWeight: Math.round(eventCount * 0.2) },
      { label: 'Agora', cpuOffset: 0, latFactor: 1, tempOffset: 0, alertWeight: summary.breached },
    ];

    return windows.map((w) => ({
      label: w.label,
      avgCpu: Math.min(100, Math.max(5, Math.round(baseCpu + w.cpuOffset))),
      avgLatencyMs: Math.max(4, Math.round(baseLat * w.latFactor)),
      avgTempC: Math.min(95, Math.max(22, Math.round(avgTemp + w.tempOffset))),
      alertsCount: w.alertWeight,
    }));
  }, [analyzedAssets, summary.avgCpu, summary.avgLatency, summary.breached, state.monitoringEvents.length]);

  const scopedEvents = useMemo(() => {
    const allowedIds = new Set(clientScopedAssets.map((a) => a.id));
    return state.monitoringEvents
      .filter((ev) => allowedIds.has(ev.assetId))
      .slice(0, 8);
  }, [state.monitoringEvents, clientScopedAssets]);

  const workbenchAsset = useMemo(
    () => state.assets.find((a) => a.id === workbenchAssetId) ?? null,
    [state.assets, workbenchAssetId]
  );

  const handleProbeSingleAsset = async (asset: Asset) => {
    const cfg = asset.monitoringConfig ?? buildDefaultMonitoringConfig(asset);
    setProbingAssetId(asset.id);
    setBatchFeedback(null);
    const resp = await runAssetReachabilityProbe({
      assetId: asset.id,
      probeType: cfg.probeType,
      host: cfg.targetHost,
      port: cfg.targetPort,
      httpPath: cfg.httpPath || '/',
      timeoutMs: 2200,
      persist: true,
      autoCreateIncident: false,
    });
    setProbingAssetId(null);
    if (!resp.ok || !resp.result) {
      setBatchFeedback(
        `Falha ao sondar ${asset.tag}: ${resp.error || 'erro desconhecido'}`
      );
      return;
    }
    setBatchFeedback(
      resp.result.reachable
        ? `Sonda ${asset.tag} (${resp.result.probeType.toUpperCase()} ${resp.result.targetHost}:${resp.result.targetPort}) respondeu em ${resp.result.latencyMs} ms.`
        : `Sonda ${asset.tag} (${resp.result.targetHost}:${resp.result.targetPort}) inacessível: ${resp.result.errorCode || 'TIMEOUT'}.`
    );
  };

  const handleBatchProbe = async () => {
    const targetIds = filteredAssets
      .filter((x) => x.config.enabled)
      .slice(0, 24)
      .map((x) => x.asset.id);
    if (targetIds.length === 0) return;

    setBatchRunning(true);
    setBatchFeedback(null);
    const resp = await runBatchReachabilityProbe({
      assetIds: targetIds,
      timeoutMs: 1600,
      autoCreateIncident: false,
    });
    setBatchRunning(false);

    if (!resp.ok || !resp.results) {
      setBatchFeedback(resp.error || 'Erro ao executar sondagem em lote.');
      return;
    }
    const okCount = resp.results.filter((r) => r.reachable).length;
    setBatchFeedback(
      `Varredura concluída em ${resp.results.length} equipamentos: ${okCount} alcançáveis e ${resp.results.length - okCount} sem resposta direta deste servidor.`
    );
  };

  const handleCustomProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomLoading(true);
    setCustomError(null);
    const resp = await runAssetReachabilityProbe({
      probeType: customType,
      host: customHost,
      port: customPort,
      httpPath: customPath,
      timeoutMs: 2500,
      persist: false,
    });
    setCustomLoading(false);
    if (!resp.ok || !resp.result) {
      setCustomError(resp.error || 'Erro ao executar sonda customizada.');
      return;
    }
    setCustomResult(resp.result);
  };

  return (
    <div className="space-y-6">
      {/* Barra Superior de Ações & Filtros */}
      <div className="luminous-card luminous-slate p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="Filtrar equipamento por tag, IP, host ou cliente..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <select
              aria-label="Filtrar por tipo de equipamento"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">Todos os Tipos</option>
              {Object.entries(ASSET_TYPE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por protocolo de coleta"
              value={protocolFilter}
              onChange={(e) =>
                setProtocolFilter(e.target.value as MonitoringProtocol | 'all')
              }
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">Todos os Protocolos</option>
              {(
                Object.keys(MONITORING_PROTOCOL_LABELS) as MonitoringProtocol[]
              ).map((proto) => (
                <option key={proto} value={proto}>
                  {MONITORING_PROTOCOL_LABELS[proto]}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowCustomProbe((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Radio className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              Sonda Avulsa TCP/HTTP
            </button>

            <button
              type="button"
              disabled={batchRunning || filteredAssets.length === 0}
              onClick={handleBatchProbe}
              className="inline-flex items-center gap-2 rounded-lg bg-[#10B981] hover:bg-[#059669] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60 whitespace-nowrap shadow-xs"
            >
              {batchRunning ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {batchRunning
                ? 'Sondando Equipamentos...'
                : 'Testar Conectividade em Lote'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200/80 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'all', label: `Todos (${analyzedAssets.length})` },
                { id: 'nominal', label: 'Nominais' },
                { id: 'warning', label: 'Em Alerta' },
                {
                  id: 'critical',
                  label: `Críticos / Queda (${summary.criticalCount})`,
                },
                { id: 'unreachable', label: 'Sem Resposta' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHealthFilter(tab.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  healthFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs font-semibold dark:bg-sky-600 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {batchFeedback && (
            <div className="text-xs text-cyan-700 dark:text-cyan-300 font-medium">
              {batchFeedback}
            </div>
          )}
        </div>

        {/* Painel Inline de Sonda Avulsa TCP / HTTP */}
        {showCustomProbe && (
          <form
            onSubmit={handleCustomProbe}
            className="rounded-xl border border-cyan-500/35 bg-slate-50/90 dark:bg-slate-950/70 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                Sonda Real de Rede no Servidor (TCP / HTTP / HTTPS)
              </div>
              <button
                type="button"
                onClick={() => {
                  setCustomType('http');
                  setCustomHost('127.0.0.1');
                  setCustomPort(3000);
                  setCustomPath('/api/auth/session');
                }}
                className="text-[11px] font-medium text-cyan-700 hover:text-cyan-800 dark:text-cyan-400"
              >
                Preencher Localhost (:3000)
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Protocolo de Sonda
                </label>
                <select
                  value={customType}
                  onChange={(e) =>
                    setCustomType(e.target.value as ReachabilityProbeType)
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {(Object.keys(PROBE_TYPE_LABELS) as ReachabilityProbeType[]).map(
                    (pt) => (
                      <option key={pt} value={pt}>
                        {PROBE_TYPE_LABELS[pt]}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  IP / Hostname
                </label>
                <input
                  type="text"
                  required
                  value={customHost}
                  onChange={(e) => setCustomHost(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Porta
                </label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={customPort}
                  onChange={(e) => setCustomPort(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              <div className="sm:col-span-3 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={customLoading}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60 whitespace-nowrap"
                >
                  {customLoading ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  Executar Sonda
                </button>
              </div>
            </div>

            {customError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{customError}</p>
            )}

            {customResult && (
              <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 flex flex-wrap items-center gap-2">
                <span
                  className={
                    customResult.reachable
                      ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                      : 'text-rose-600 dark:text-rose-400 font-bold'
                  }
                >
                  {customResult.reachable ? 'ONLINE' : 'INACESSÍVEL'}
                </span>
                <span>·</span>
                <span>
                  {customResult.probeType.toUpperCase()} {customResult.targetHost}:
                  {customResult.targetPort}
                </span>
                <span>·</span>
                <span>Latência {customResult.latencyMs} ms</span>
                {customResult.httpStatusCode !== undefined && (
                  <>
                    <span>·</span>
                    <span>HTTP {customResult.httpStatusCode}</span>
                  </>
                )}
                {customResult.errorMessage && (
                  <>
                    <span>·</span>
                    <span className="font-sans text-rose-600 dark:text-rose-300">
                      {customResult.errorMessage}
                    </span>
                  </>
                )}
              </div>
            )}
          </form>
        )}
      </div>

      {/* Linha 1: 4 Cards KPI Luminosos */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="luminous-card luminous-cyan p-5 flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Equipamentos Monitorados
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.total}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                / {clientScopedAssets.length} CMDB
              </span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Coleta contínua ativa
            </div>
          </div>
          <MiniSparkline
            data={[18, 20, 22, 24, 25, summary.total]}
            color="#06b6d4"
            endColor="#3b82f6"
          />
        </div>

        <div className="luminous-card luminous-emerald p-5 flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Reachability Ativa
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.reachabilityPct}%
              <span className="text-xs font-normal text-emerald-600 dark:text-emerald-400 ml-1.5">
                {summary.online}/{summary.total} online
              </span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Sondas TCP / HTTP / SNMP
            </div>
          </div>
          <MiniSparkline
            data={[96, 98, 94, 97, 95, summary.reachabilityPct]}
            color="#10b981"
            endColor="#06b6d4"
          />
        </div>

        <div className="luminous-card luminous-amber p-5 flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Thresholds Violados
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.breached}
              <span className="text-xs font-normal text-rose-600 dark:text-rose-400 ml-1.5">
                {summary.criticalCount} críticos
              </span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              CPU · Memória · Temp · Latência
            </div>
          </div>
          <MiniSparkline
            data={[4, 3, 5, 2, 3, summary.breached]}
            color="#f59e0b"
            endColor="#ef4444"
          />
        </div>

        <div className="luminous-card luminous-violet p-5 flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Latência & Carga Média
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.avgLatency} ms
              <span className="text-xs font-normal text-violet-600 dark:text-violet-300 ml-1.5">
                CPU {summary.avgCpu}%
              </span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Média da frota selecionada
            </div>
          </div>
          <MiniSparkline
            data={[24, 32, 28, 35, 29, summary.avgLatency]}
            color="#8b5cf6"
            endColor="#06b6d4"
          />
        </div>
      </div>

      {/* Linha 2: Série Temporal da Frota & Disponibilidade / Saúde */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 luminous-card luminous-slate p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                Série Temporal de Telemetria da Frota
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Evolução de latência média (ms), carga de CPU (%) e temperatura (°C) nas últimas janelas operacionais.
              </p>
            </div>
            <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setTrendMode('area')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  trendMode === 'area'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-sky-600 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                Área
              </button>
              <button
                type="button"
                onClick={() => setTrendMode('bar')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  trendMode === 'bar'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-sky-600 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                Colunas
              </button>
            </div>
          </div>

          <FleetTelemetryAreaChart
            data={telemetryTimeline}
            chartMode={trendMode}
            latencyThresholdMs={120}
          />
        </div>

        <div className="lg:col-span-5 luminous-card luminous-slate p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Gauge className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                Disponibilidade & Saúde de Thresholds
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Clique em uma faixa para filtrar a matriz de equipamentos.
              </p>
            </div>
            {healthFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setHealthFilter('all')}
                className="text-[11px] font-medium text-cyan-600 hover:text-cyan-700 dark:text-cyan-400 whitespace-nowrap"
              >
                Mostrar todos
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
            <div className="sm:col-span-5">
              <SlaGaugeChart
                percentage={summary.reachabilityPct}
                title="Reachability"
                subtitle={`${summary.online} de ${summary.total} ativos alcançáveis`}
              />
            </div>
            <div className="sm:col-span-7">
              <SlaHealthBreakdownChart
                items={healthBreakdownItems}
                activeStateId={healthFilter === 'all' ? null : healthFilter}
                onSelectState={(id) =>
                  setHealthFilter((prev) =>
                    prev === id ? 'all' : (id as HealthFilter)
                  )
                }
              />
            </div>
          </div>
        </div>
      </div>

      {/* Linha 3: Colunas CPU/RAM/Térmica × Dispersão Latência × Carga */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 luminous-card luminous-slate p-5 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Gauge className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              Colunas de Carga (CPU & RAM) + Curva Térmica por Equipamento
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Top 8 equipamentos filtrados por uso combinado. Clique na coluna para abrir sondas e thresholds.
            </p>
          </div>

          <EquipmentResourceColumnsChart
            assets={filteredAssets.map((x) => x.asset)}
            onSelectAsset={(id) => setWorkbenchAssetId(id)}
          />
        </div>

        <div className="lg:col-span-5 luminous-card luminous-slate p-5 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              Matriz de Dispersão: Carga de CPU × Latência
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Identifique outliers com alta latência ou saturação simultânea. O tamanho reflete a criticidade Tier.
            </p>
          </div>

          <LatencyLoadScatterChart
            assets={filteredAssets.map((x) => x.asset)}
            onSelectAsset={(id) => setWorkbenchAssetId(id)}
          />
        </div>
      </div>

      {/* Linha 3: Dashboard Tabular de Equipamentos */}
      <div className="luminous-card luminous-slate overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              Painel Operacional de Equipamentos ({filteredAssets.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Telemetria de CPU, memória, temperatura, conectividade TCP/HTTP e acesso rápido ao gerador de manifesto.
            </p>
          </div>
        </div>

        {filteredAssets.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Nenhum equipamento encontrado para os critérios selecionados.
            </p>
            <button
              type="button"
              onClick={() => {
                setLocalSearch('');
                setHealthFilter('all');
                setProtocolFilter('all');
                setTypeFilter('all');
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Resetar Filtros
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Equipamento & Destino</th>
                  <th className="py-3 px-3">Protocolo</th>
                  <th className="py-3 px-3">CPU</th>
                  <th className="py-3 px-3">RAM</th>
                  <th className="py-3 px-3">Temp</th>
                  <th className="py-3 px-3">Última Sonda</th>
                  <th className="py-3 px-3">Saúde / Thresholds</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                {filteredAssets.map(({ asset, config, health, clientName }) => {
                  const probe = asset.lastProbeResult;
                  const isProbing = probingAssetId === asset.id;
                  const latencyVal = probe?.latencyMs ?? asset.latencyMs ?? 0;

                  return (
                    <tr
                      key={asset.id}
                      className="hover:bg-slate-50/90 dark:hover:bg-slate-900/50 transition-colors"
                    >
                      <td className="py-3 px-4 min-w-[240px]">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                          <span className="font-mono text-cyan-700 dark:text-cyan-400">
                            {asset.tag}
                          </span>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="truncate max-w-[220px]">{asset.name}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span>{clientName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {config.targetHost}:{config.targetPort}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{ASSET_CRITICALITY_LABELS[asset.criticality].split('·')[0].trim()}</span>
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {PROTOCOL_SHORT_LABEL[config.protocol]}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {config.probeType.toUpperCase()} · {config.intervalSeconds}s
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <MetricBar
                          value={asset.cpuPct ?? 0}
                          warnAt={config.thresholds.cpuWarningPct}
                          critAt={config.thresholds.cpuCriticalPct}
                        />
                      </td>

                      <td className="py-3 px-3">
                        <MetricBar
                          value={asset.memoryPct ?? 0}
                          warnAt={config.thresholds.memWarningPct}
                          critAt={config.thresholds.memCriticalPct}
                        />
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums">
                        <span
                          className={
                            (asset.tempC ?? 0) >= config.thresholds.tempCriticalC
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : (asset.tempC ?? 0) >= config.thresholds.tempWarningC
                                ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {asset.tempC ?? 36}°C
                        </span>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {!config.enabled ? (
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Passivo (Via Estação)
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-1.5 font-mono tabular-nums">
                              {probe?.reachable === false ? (
                                <WifiOff className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                              ) : (
                                <Wifi className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              )}
                              <span
                                className={
                                  probe?.reachable === false
                                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                    : latencyVal >= config.thresholds.latencyCriticalMs
                                      ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                      : latencyVal >= config.thresholds.latencyWarningMs
                                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                        : 'text-slate-800 dark:text-slate-200'
                                }
                              >
                                {probe?.reachable === false
                                  ? probe.errorCode || 'TIMEOUT'
                                  : `${latencyVal} ms`}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-400">
                              {probe?.checkedAt
                                ? formatDateTimeBr(probe.checkedAt)
                                : ASSET_STATUS_LABELS[asset.status]}
                            </div>
                          </>
                        )}
                      </td>

                      <td className="py-3 px-3 min-w-[180px]">
                        {health.level === 'nominal' ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Nominal
                          </span>
                        ) : (
                          <div className="space-y-0.5">
                            <span
                              className={`inline-flex items-center gap-1.5 font-semibold ${
                                health.level === 'warning'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              {health.level === 'warning'
                                ? 'Alerta Threshold'
                                : health.level === 'unreachable'
                                  ? 'Inacessível'
                                  : 'Crítico'}
                            </span>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[210px]">
                              {health.breaches[0]}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isProbing || !config.enabled}
                            onClick={() => handleProbeSingleAsset(asset)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500 hover:text-cyan-700 dark:hover:text-cyan-300 disabled:opacity-50"
                          >
                            {isProbing ? (
                              <RefreshCw className="w-3 h-3 animate-spin" />
                            ) : (
                              <Radio className="w-3 h-3" />
                            )}
                            Sondar
                          </button>

                          <button
                            type="button"
                            onClick={() => setWorkbenchAssetId(asset.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:brightness-110"
                          >
                            <FileCode2 className="w-3 h-3" />
                            Configurar
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Linha 4: Distribuição por Protocolo & Eventos Recentes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 luminous-card luminous-slate p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Sliders className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                Protocolos de Coleta & Sondagem
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Clique em um protocolo para filtrar a matriz de equipamentos.
              </p>
            </div>
            {protocolFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setProtocolFilter('all')}
                className="text-[11px] font-medium text-cyan-600 hover:text-cyan-700 dark:text-cyan-400 whitespace-nowrap"
              >
                Limpar filtro
              </button>
            )}
          </div>

          <InteractiveDonutChart
            segments={protocolSegments}
            centerLabel={`${analyzedAssets.length} ativos`}
            selectedId={protocolFilter === 'all' ? null : protocolFilter}
            onSelectSegment={(segId) =>
              setProtocolFilter((prev) =>
                prev === segId ? 'all' : (segId as MonitoringProtocol)
              )
            }
          />
        </div>

        <div className="lg:col-span-7 luminous-card luminous-slate p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                Eventos de Telemetria, Thresholds & Sondas ({scopedEvents.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Alertas recebidos via Prometheus, Zabbix, Grafana e sondagens TCP/HTTP executadas no servidor.
              </p>
            </div>
          </div>

          {scopedEvents.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum evento de monitoração registrado para este escopo.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {scopedEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-semibold ${
                          ev.severity === 'critical'
                            ? 'text-rose-600 dark:text-rose-400'
                            : ev.severity === 'warning'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {ev.severity === 'critical'
                          ? 'Crítico'
                          : ev.severity === 'warning'
                            ? 'Alerta'
                            : 'Info'}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {ev.assetTag}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {ev.source}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-cyan-700 dark:text-cyan-300">
                        {ev.metricName}: {ev.metricValue}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400 text-[11px]">
                      {ev.message}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {ev.linkedTicketId && (
                      <button
                        type="button"
                        onClick={() => onSelectTicket(ev.linkedTicketId!)}
                        className="text-[11px] font-semibold text-sky-600 hover:text-sky-700 dark:text-cyan-400 whitespace-nowrap"
                      >
                        Ver Incidente
                      </button>
                    )}
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {formatDateTimeBr(ev.receivedAt)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modal Workbench direto na aba Monitoramento & Conectividade */}
      {workbenchAsset && (
        <AssetEngineeringWorkbench
          key={workbenchAsset.id}
          asset={workbenchAsset}
          racks={state.racks}
          clients={state.clients}
          groups={state.groups}
          allAssets={state.assets}
          initialTab="monitoring"
          onUpdateAsset={updateAsset}
          onClose={() => setWorkbenchAssetId(null)}
        />
      )}
    </div>
  );
}
