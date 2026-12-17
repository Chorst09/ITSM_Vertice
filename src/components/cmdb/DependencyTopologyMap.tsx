import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  Layers,
  Maximize2,
  Server,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  Asset,
  AssetType,
  DatacenterRack,
  Ticket,
} from '../../types/itsm';
import { formatCurrencyBrl } from '../../utils/itil';
import {
  HardwareVisualThumbnail,
  RackCabinetThumbnail,
} from './hardwareVisuals';

type TopologyCategoryFilter =
  | 'all'
  | 'compute'
  | 'network'
  | 'storage'
  | 'security'
  | 'edge';

type TopologyLayoutMode = 'layers' | 'racks';

interface PositionedNode {
  asset: Asset;
  x: number;
  y: number;
  layerIndex: number;
}

const NODE_W = 228;
const NODE_H = 84;
const COL_GAP = 26;
const ROW_GAP = 54;
const PAD_X = 28;
const PAD_Y = 44;

const LAYER_TITLES = [
  'Camada 1 · Aplicações & Serviços',
  'Camada 2 · Computação & Servidores',
  'Camada 3 · Armazenamento SAN / NVMe',
  'Camada 4 · Switching L2/L3 & Malha',
  'Camada 5 · Perímetro, Wi-Fi & Borda',
];

function getArchitecturalLayerIndex(type: AssetType): number {
  switch (type) {
    case 'software':
    case 'cloud':
    case 'database':
      return 0;
    case 'server':
      return 1;
    case 'storage':
      return 2;
    case 'switch':
    case 'network':
      return 3;
    case 'firewall':
    case 'access_point':
    case 'desktop':
    case 'notebook':
    case 'workstation':
    case 'tablet':
    case 'monitor':
    case 'printer':
    default:
      return 4;
  }
}

function matchesTopologyFilter(
  type: AssetType,
  filter: TopologyCategoryFilter
): boolean {
  if (filter === 'all') return true;
  if (filter === 'compute') return type === 'server' || type === 'cloud';
  if (filter === 'network') return type === 'switch' || type === 'network';
  if (filter === 'storage') return type === 'storage' || type === 'database';
  if (filter === 'security') return type === 'firewall';
  if (filter === 'edge') {
    return (
      type === 'access_point' ||
      type === 'desktop' ||
      type === 'notebook' ||
      type === 'workstation' ||
      type === 'tablet' ||
      type === 'monitor' ||
      type === 'printer'
    );
  }
  return true;
}

export function DependencyTopologyMap({
  assets,
  allAssets,
  racks,
  tickets,
  selectedAsset,
  simulateOutage,
  onToggleSimulateOutage,
  onSelectAsset,
  onOpenWorkbench,
}: {
  assets: Asset[];
  allAssets: Asset[];
  racks: DatacenterRack[];
  tickets: Ticket[];
  selectedAsset: Asset | null;
  simulateOutage: boolean;
  onToggleSimulateOutage: () => void;
  onSelectAsset: (assetId: string) => void;
  onOpenWorkbench: (assetId: string) => void;
}) {
  const [categoryFilter, setCategoryFilter] =
    useState<TopologyCategoryFilter>('all');
  const [layoutMode, setLayoutMode] = useState<TopologyLayoutMode>('layers');
  const [focusedRackId, setFocusedRackId] = useState<string | null>(null);
  const [hoveredAssetId, setHoveredAssetId] = useState<string | null>(null);
  const [zoomPct, setZoomPct] = useState<number>(100);

  // Calcula ondas em cascata (BFS downstream) a partir do ativo selecionado ou sob hover
  const activeRootId = hoveredAssetId ?? selectedAsset?.id ?? null;

  const { cascadeWaves, upstreamIds } = useMemo(() => {
    const waves = new Map<string, number>();
    const upstream = new Set<string>();
    if (!activeRootId) return { cascadeWaves: waves, upstreamIds: upstream };

    const assetMap = new Map(allAssets.map((a) => [a.id, a]));
    const root = assetMap.get(activeRootId);
    if (root) {
      root.dependsOnIds.forEach((d) => upstream.add(d));
      if (root.uplinkAssetId) upstream.add(root.uplinkAssetId);
    }

    const queue: Array<{ id: string; depth: number }> = [
      { id: activeRootId, depth: 0 },
    ];
    const visited = new Set<string>([activeRootId]);

    while (queue.length > 0) {
      const current = queue.shift()!;
      allAssets.forEach((candidate) => {
        const dependsOnCurrent =
          candidate.dependsOnIds.includes(current.id) ||
          candidate.uplinkAssetId === current.id;
        if (dependsOnCurrent && !visited.has(candidate.id)) {
          visited.add(candidate.id);
          waves.set(candidate.id, current.depth + 1);
          queue.push({ id: candidate.id, depth: current.depth + 1 });
        }
      });
    }

    return { cascadeWaves: waves, upstreamIds: upstream };
  }, [activeRootId, allAssets]);

  const visibleAssets = useMemo(() => {
    const base = assets.filter((a) => {
      if (focusedRackId && a.rackId !== focusedRackId) return false;
      return matchesTopologyFilter(a.type, categoryFilter);
    });

    // Mantém também o nó selecionado visível quando possível
    if (
      selectedAsset &&
      !focusedRackId &&
      categoryFilter === 'all' &&
      !base.some((a) => a.id === selectedAsset.id)
    ) {
      return [selectedAsset, ...base].slice(0, 24);
    }
    return base.slice(0, 24);
  }, [assets, focusedRackId, categoryFilter, selectedAsset]);

  // Posicionamento limpo sem sobreposição (Camadas ou Agrupado por Rack)
  const { nodes, canvasWidth, canvasHeight, sectionBands } = useMemo(() => {
    if (visibleAssets.length === 0) {
      return {
        nodes: [] as PositionedNode[],
        canvasWidth: 760,
        canvasHeight: 360,
        sectionBands: [] as Array<{
          label: string;
          sublabel?: string;
          x: number;
          y: number;
          w: number;
          h: number;
          rack?: DatacenterRack;
        }>,
      };
    }

    if (layoutMode === 'racks') {
      const rackCols = new Map<string, Asset[]>();
      const edgeKey = '__EDGE_AND_CLOUD__';

      visibleAssets.forEach((asset) => {
        const key = asset.rackId ?? edgeKey;
        const list = rackCols.get(key) ?? [];
        list.push(asset);
        rackCols.set(key, list);
      });

      const orderedKeys = [
        ...racks.map((r) => r.id).filter((id) => rackCols.has(id)),
        ...[...rackCols.keys()].filter(
          (k) => k !== edgeKey && !racks.some((r) => r.id === k)
        ),
        ...(rackCols.has(edgeKey) ? [edgeKey] : []),
      ];

      const colSpacing = NODE_W + 44;
      const placed: PositionedNode[] = [];
      const bands: Array<{
        label: string;
        sublabel?: string;
        x: number;
        y: number;
        w: number;
        h: number;
        rack?: DatacenterRack;
      }> = [];

      let maxRows = 1;
      orderedKeys.forEach((colKey, colIdx) => {
        const list = [...(rackCols.get(colKey) ?? [])].sort((a, b) => {
          const ua = a.uPosition ?? -1;
          const ub = b.uPosition ?? -1;
          if (ua !== ub) return ub - ua;
          return (
            getArchitecturalLayerIndex(a.type) -
            getArchitecturalLayerIndex(b.type)
          );
        });
        maxRows = Math.max(maxRows, list.length);
        const colX = PAD_X + colIdx * colSpacing;
        const rackObj = racks.find((r) => r.id === colKey);

        bands.push({
          label: rackObj ? `${rackObj.code} · ${rackObj.name}` : 'Borda, Wi-Fi & Nuvem',
          sublabel: rackObj
            ? `${rackObj.datacenterLocation} · ${rackObj.totalU}U`
            : 'Estações, APs e Serviços',
          x: colX - 10,
          y: 14,
          w: NODE_W + 20,
          h: Math.max(list.length, 1) * (NODE_H + 22) + 64,
          rack: rackObj,
        });

        list.forEach((asset, rowIdx) => {
          placed.push({
            asset,
            x: colX,
            y: 66 + rowIdx * (NODE_H + 22),
            layerIndex: getArchitecturalLayerIndex(asset.type),
          });
        });
      });

      return {
        nodes: placed,
        canvasWidth: Math.max(760, PAD_X * 2 + orderedKeys.length * colSpacing),
        canvasHeight: Math.max(420, 88 + maxRows * (NODE_H + 22) + 28),
        sectionBands: bands,
      };
    }

    // Modo padrão: Camadas Arquiteturais (Top -> Bottom)
    const buckets: Asset[][] = [[], [], [], [], []];
    visibleAssets.forEach((asset) => {
      buckets[getArchitecturalLayerIndex(asset.type)].push(asset);
    });

    const nonEmptyLayers = buckets
      .map((items, idx) => ({ items, idx }))
      .filter((b) => b.items.length > 0);

    const maxColsInLayer = Math.max(
      ...nonEmptyLayers.map((l) => Math.min(l.items.length, 4)),
      3
    );
    const totalW = Math.max(
      760,
      PAD_X * 2 + maxColsInLayer * NODE_W + (maxColsInLayer - 1) * COL_GAP
    );

    const placed: PositionedNode[] = [];
    const bands: Array<{
      label: string;
      sublabel?: string;
      x: number;
      y: number;
      w: number;
      h: number;
      rack?: DatacenterRack;
    }> = [];

    let cursorY = PAD_Y;
    nonEmptyLayers.forEach(({ items, idx }) => {
      const cols = Math.min(Math.max(items.length, 1), 4);
      const rows = Math.ceil(items.length / cols);
      const bandTop = cursorY - 24;

      items.forEach((asset, itemIdx) => {
        const row = Math.floor(itemIdx / cols);
        const itemsInThisRow =
          row === rows - 1 ? items.length - row * cols : cols;
        const rowContentW =
          itemsInThisRow * NODE_W + (itemsInThisRow - 1) * COL_GAP;
        const rowStartX = (totalW - rowContentW) / 2;
        const colInRow = itemIdx % cols;

        placed.push({
          asset,
          x: rowStartX + colInRow * (NODE_W + COL_GAP),
          y: cursorY + row * (NODE_H + 20),
          layerIndex: idx,
        });
      });

      const layerHeight = rows * NODE_H + (rows - 1) * 20;
      bands.push({
        label: LAYER_TITLES[idx],
        sublabel: `${items.length} ativo(s)`,
        x: 14,
        y: bandTop,
        w: totalW - 28,
        h: layerHeight + 36,
      });

      cursorY += layerHeight + ROW_GAP;
    });

    return {
      nodes: placed,
      canvasWidth: totalW,
      canvasHeight: Math.max(460, cursorY + 12),
      sectionBands: bands,
    };
  }, [visibleAssets, layoutMode, racks]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    nodes.forEach((n) => map.set(n.asset.id, n));
    return map;
  }, [nodes]);

  // Arestas (dependsOnIds + uplinkAssetId deduplicado)
  const edges = useMemo(() => {
    const result: Array<{
      key: string;
      from: PositionedNode;
      to: PositionedNode;
      isCascade: boolean;
      isUpstream: boolean;
    }> = [];

    nodes.forEach((node) => {
      const depSet = new Set<string>(node.asset.dependsOnIds);
      if (node.asset.uplinkAssetId) depSet.add(node.asset.uplinkAssetId);

      depSet.forEach((targetId) => {
        const target = nodeMap.get(targetId);
        if (!target || target.asset.id === node.asset.id) return;

        const isTargetActiveOrCascading =
          target.asset.id === activeRootId || cascadeWaves.has(target.asset.id);
        const isSourceCascading = cascadeWaves.has(node.asset.id);

        const isCascade =
          Boolean(activeRootId) &&
          isSourceCascading &&
          isTargetActiveOrCascading &&
          (simulateOutage || hoveredAssetId !== null);

        const isUpstream =
          Boolean(activeRootId) &&
          node.asset.id === activeRootId &&
          upstreamIds.has(target.asset.id);

        result.push({
          key: `${node.asset.id}->${target.asset.id}`,
          from: node,
          to: target,
          isCascade,
          isUpstream,
        });
      });
    });

    return result;
  }, [nodes, nodeMap, activeRootId, cascadeWaves, simulateOutage, hoveredAssetId, upstreamIds]);

  // Resumo de impacto em cascata para a barra inferior
  const cascadeSummary = useMemo(() => {
    const wave1: Asset[] = [];
    const wave2Plus: Asset[] = [];

    allAssets.forEach((a) => {
      const depth = cascadeWaves.get(a.id);
      if (depth === 1) wave1.push(a);
      else if (depth && depth >= 2) wave2Plus.push(a);
    });

    const impactedAll = [...wave1, ...wave2Plus];
    const impactedIds = new Set(impactedAll.map((a) => a.id));
    if (activeRootId) impactedIds.add(activeRootId);

    const openTicketsCount = tickets.filter(
      (t) =>
        t.status !== 'resolved' &&
        t.status !== 'closed' &&
        t.assetId &&
        impactedIds.has(t.assetId)
    ).length;

    const totalMonthlyExposure = impactedAll.reduce(
      (sum, a) => sum + a.costMonthlyBrl,
      0
    );

    return {
      wave1,
      wave2Plus,
      impactedAll,
      openTicketsCount,
      totalMonthlyExposure,
    };
  }, [allAssets, cascadeWaves, activeRootId, tickets]);

  const scale = zoomPct / 100;

  return (
    <div className="luminous-card luminous-slate p-5 space-y-4">
      {/* Cabeçalho & Controles do Mapa */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#10B981]" />
            Mapa de Dependências e Impacto em Cascata
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Visualize racks físicos, switches, servidores, storages e firewalls conectados em tempo real com simulação de ondas de impacto.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Toggle Simular Impacto */}
          <button
            type="button"
            onClick={onToggleSimulateOutage}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              simulateOutage
                ? 'border-rose-500/70 bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                : 'border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] text-slate-700 dark:text-slate-200 hover:border-emerald-500/60'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            {simulateOutage ? 'Simulação Cascata Ativa' : 'Simular Cascata'}
          </button>

          {/* Modo Camadas vs Racks */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50 dark:bg-[#080E11] p-0.5">
            <button
              type="button"
              onClick={() => setLayoutMode('layers')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                layoutMode === 'layers'
                  ? 'bg-[#10B981] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Camadas ITIL
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('racks')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                layoutMode === 'racks'
                  ? 'bg-[#10B981] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Por Rack Físico
            </button>
          </div>

          {/* Controles de Zoom */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#080E11] px-1.5 py-1">
            <button
              type="button"
              onClick={() => setZoomPct((z) => Math.max(70, z - 10))}
              aria-label="Reduzir zoom da topologia"
              className="rounded p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-700 dark:text-slate-200 min-w-[36px] text-center">
              {zoomPct}%
            </span>
            <button
              type="button"
              onClick={() => setZoomPct((z) => Math.min(130, z + 10))}
              aria-label="Aumentar zoom da topologia"
              className="rounded p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomPct(100)}
              aria-label="Resetar zoom para 100%"
              className="rounded p-1 text-slate-500 hover:text-[#10B981] dark:text-slate-400"
              title="Restaurar 100%"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Filtro por Camada de Hardware */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#080E11] border border-slate-200 dark:border-[#18262C]">
          {(
            [
              { id: 'all', label: 'Todos os Nós' },
              { id: 'compute', label: 'Servidores & Cloud' },
              { id: 'network', label: 'Switches & Rede' },
              { id: 'storage', label: 'Storage & Bancos' },
              { id: 'security', label: 'Firewalls' },
              { id: 'edge', label: 'Wi-Fi & Borda' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setCategoryFilter(f.id)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                categoryFilter === f.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#101A1F] dark:text-[#34D399]'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-[#10B981]" />
            Origem / Dependência
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-rose-500" />
            Propagação em Cascata
          </span>
        </div>
      </div>

      {/* Faixa de Racks Físicos com Fotos dos Gabinetes */}
      {racks.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-[#10B981]" />
              Gabinetes & Racks Físicos no Escopo ({racks.length})
            </span>
            {focusedRackId && (
              <button
                type="button"
                onClick={() => setFocusedRackId(null)}
                className="font-semibold text-[#10B981] hover:underline"
              >
                Mostrar todos os racks
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {racks.slice(0, 4).map((rack) => {
              const rackAssets = assets.filter((a) => a.rackId === rack.id);
              const usedU = rackAssets.reduce(
                (acc, a) => acc + (a.uHeight ?? 2),
                0
              );
              const hasImpactedInside =
                simulateOutage &&
                rackAssets.some(
                  (a) => a.id === activeRootId || cascadeWaves.has(a.id)
                );
              const isFocused = focusedRackId === rack.id;

              return (
                <button
                  key={rack.id}
                  type="button"
                  onClick={() => {
                    const next = isFocused ? null : rack.id;
                    setFocusedRackId(next);
                    if (next && rackAssets[0]) {
                      onSelectAsset(rackAssets[0].id);
                    }
                  }}
                  className={`flex items-center gap-3 rounded-xl border p-2.5 text-left transition-colors ${
                    isFocused
                      ? 'border-[#10B981] bg-emerald-50/70 dark:bg-[#101A1F]'
                      : hasImpactedInside
                        ? 'border-rose-500/60 bg-rose-50/50 dark:bg-rose-950/25'
                        : 'border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#080E11] hover:border-emerald-500/40'
                  }`}
                >
                  <RackCabinetThumbnail
                    rackCode={rack.code}
                    accentHex={rack.accentHex}
                    isHighlighted={isFocused}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-[#34D399] truncate">
                        {rack.code}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                        {usedU}/{rack.totalU}U
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                      {rack.name}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                      {rackAssets.length} ativo(s) · {rack.datacenterLocation}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Canvas Interativo com Conexões SVG Bézier + Cartões de Hardware com Imagens */}
      {nodes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#22353D] bg-slate-50/80 dark:bg-[#080E11] py-14 px-6 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Nenhum equipamento corresponde a este filtro na topologia.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Limpe o filtro de rack ou camada para visualizar toda a árvore de dependências.
          </p>
          <button
            type="button"
            onClick={() => {
              setFocusedRackId(null);
              setCategoryFilter('all');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] px-3.5 py-2 text-xs font-semibold text-white transition-colors"
          >
            Restaurar Mapa Completo
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-slate-50/90 dark:bg-[#060A0D] overflow-auto max-h-[640px]">
          <div
            style={{
              width: `${canvasWidth * scale}px`,
              height: `${canvasHeight * scale}px`,
            }}
          >
            <div
              className="relative origin-top-left select-none"
              style={{
                width: `${canvasWidth}px`,
                height: `${canvasHeight}px`,
                transform: `scale(${scale})`,
              }}
            >
              {/* Faixas de Camada ou Colunas de Rack */}
              {sectionBands.map((band) => (
                <div
                  key={band.label}
                  style={{
                    left: `${band.x}px`,
                    top: `${band.y}px`,
                    width: `${band.w}px`,
                    height: `${band.h}px`,
                  }}
                  className="pointer-events-none absolute rounded-xl border border-slate-200/80 dark:border-[#18262C] bg-white/45 dark:bg-[#0B1216]/65 px-3 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
                      {band.label}
                    </span>
                    {band.sublabel && (
                      <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate">
                        {band.sublabel}
                      </span>
                    )}
                  </div>
                </div>
              ))}

              {/* Camada SVG de Conexões Bézier */}
              <svg
                width={canvasWidth}
                height={canvasHeight}
                className="pointer-events-none absolute inset-0"
                aria-hidden="true"
              >
                <defs>
                  <marker
                    id="topo-arrow-idle"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="5.5"
                    markerHeight="5.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
                  </marker>
                  <marker
                    id="topo-arrow-emerald"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#10B981" />
                  </marker>
                  <marker
                    id="topo-arrow-cascade"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#F43F5E" />
                  </marker>
                </defs>

                {edges.map(({ key, from, to, isCascade, isUpstream }) => {
                  const x1 = from.x + NODE_W / 2;
                  const y1 =
                    from.y <= to.y ? from.y + NODE_H : from.y;
                  const x2 = to.x + NODE_W / 2;
                  const y2 =
                    from.y <= to.y ? to.y : to.y + NODE_H;
                  const midY = (y1 + y2) / 2;
                  const d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;

                  const strokeClass = isCascade
                    ? 'stroke-rose-500'
                    : isUpstream
                      ? 'stroke-[#10B981]'
                      : 'stroke-slate-300 dark:stroke-[#22353D]';

                  return (
                    <path
                      key={key}
                      d={d}
                      fill="none"
                      className={strokeClass}
                      strokeWidth={isCascade ? 2.4 : isUpstream ? 2.2 : 1.4}
                      strokeDasharray={isCascade ? '6 4' : undefined}
                      markerEnd={
                        isCascade
                          ? 'url(#topo-arrow-cascade)'
                          : isUpstream
                            ? 'url(#topo-arrow-emerald)'
                            : 'url(#topo-arrow-idle)'
                      }
                    />
                  );
                })}
              </svg>

              {/* Camada de Nós com Fotografias de Hardware */}
              {nodes.map(({ asset, x, y }) => {
                const isSelected = selectedAsset?.id === asset.id;
                const waveDepth = cascadeWaves.get(asset.id);
                const isCascadeActive =
                  Boolean(waveDepth) &&
                  (simulateOutage || hoveredAssetId !== null);
                const isIncident = asset.status === 'incident';

                const impactVisualState:
                  | 'normal'
                  | 'selected'
                  | 'impacted'
                  | 'incident' = isSelected
                  ? 'selected'
                  : isCascadeActive
                    ? 'impacted'
                    : isIncident
                      ? 'incident'
                      : 'normal';

                return (
                  <div
                    key={asset.id}
                    style={{
                      left: `${x}px`,
                      top: `${y}px`,
                      width: `${NODE_W}px`,
                      height: `${NODE_H}px`,
                    }}
                    className="absolute"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectAsset(asset.id)}
                      onDoubleClick={() => onOpenWorkbench(asset.id)}
                      onMouseEnter={() => setHoveredAssetId(asset.id)}
                      onMouseLeave={() => setHoveredAssetId(null)}
                      className={`w-full h-full rounded-xl border p-2.5 text-left flex items-center gap-2.5 transition-all shadow-xs ${
                        isSelected
                          ? 'border-[#10B981] bg-emerald-50/90 dark:bg-[#0D1E19] ring-2 ring-[#10B981]/35'
                          : isCascadeActive
                            ? 'border-rose-500 bg-rose-50/90 dark:bg-[#231015]'
                            : isIncident
                              ? 'border-amber-500/80 bg-amber-50/80 dark:bg-[#1D160C]'
                              : 'border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] hover:border-emerald-500/50 dark:hover:bg-[#101A1F]'
                      }`}
                    >
                      <HardwareVisualThumbnail
                        type={asset.type}
                        title={asset.hardwareModel ?? asset.name}
                        size="md"
                        impactState={impactVisualState}
                      />

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums">
                          <span
                            className={`font-bold truncate ${
                              isCascadeActive || isIncident
                                ? 'text-rose-600 dark:text-rose-400'
                                : isSelected
                                  ? 'text-emerald-700 dark:text-[#34D399]'
                                  : 'text-slate-600 dark:text-[#34D399]'
                            }`}
                          >
                            {asset.tag}
                          </span>
                          <span className="text-slate-400 dark:text-slate-400 shrink-0">
                            {asset.rackId
                              ? `${asset.rackId}${asset.uPosition ? `·U${asset.uPosition}` : ''}`
                              : asset.criticality.toUpperCase()}
                          </span>
                        </div>

                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {asset.name}
                        </div>

                        <div className="flex items-center justify-between gap-1 text-[10px] tabular-nums">
                          {isSelected ? (
                            <span className="font-semibold text-emerald-700 dark:text-[#34D399] truncate">
                              Nó Origem
                            </span>
                          ) : isCascadeActive && waveDepth ? (
                            <span className="font-semibold text-rose-600 dark:text-rose-400 truncate">
                              {waveDepth === 1
                                ? 'Onda 1 · Direto'
                                : `Onda ${waveDepth} · Cascata`}
                            </span>
                          ) : isIncident ? (
                            <span className="font-semibold text-amber-700 dark:text-amber-400 truncate">
                              Em Incidente
                            </span>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400 truncate">
                              {asset.hardwareModel || asset.osOrVersion}
                            </span>
                          )}

                          {typeof asset.cpuPct === 'number' && asset.cpuPct > 0 && (
                            <span className="font-mono text-slate-400 shrink-0">
                              {asset.cpuPct}%
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Resumo Analítico de Ondas de Impacto em Cascata */}
      {selectedAsset && (
        <div className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-slate-50/80 dark:bg-[#080E11] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400">Origem:</span>{' '}
                <strong className="font-mono text-slate-900 dark:text-[#34D399]">
                  {selectedAsset.tag}
                </strong>
              </div>
              <div className="tabular-nums">
                <span className="text-slate-500 dark:text-slate-400">Onda 1 (Direto):</span>{' '}
                <strong className="font-mono text-slate-900 dark:text-white">
                  {cascadeSummary.wave1.length}
                </strong>
              </div>
              <div className="tabular-nums">
                <span className="text-slate-500 dark:text-slate-400">Onda 2+ (Cascata):</span>{' '}
                <strong className="font-mono text-slate-900 dark:text-white">
                  {cascadeSummary.wave2Plus.length}
                </strong>
              </div>
              <div className="tabular-nums">
                <span className="text-slate-500 dark:text-slate-400">Chamados na Rota:</span>{' '}
                <strong className="font-mono text-slate-900 dark:text-white">
                  {cascadeSummary.openTicketsCount}
                </strong>
              </div>
              <div className="tabular-nums">
                <span className="text-slate-500 dark:text-slate-400">Exposição/mês:</span>{' '}
                <strong className="font-mono text-slate-900 dark:text-white">
                  {formatCurrencyBrl(cascadeSummary.totalMonthlyExposure)}
                </strong>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenWorkbench(selectedAsset.id)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#10B981] hover:underline whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Abrir Engenharia de {selectedAsset.tag}
            </button>
          </div>

          {cascadeSummary.impactedAll.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70 dark:border-[#18262C]">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 mr-1">
                <ArrowDownRight className="w-3.5 h-3.5 text-rose-500" />
                Impactados downstream:
              </span>
              {cascadeSummary.impactedAll.slice(0, 8).map((dep) => (
                <button
                  key={dep.id}
                  type="button"
                  onClick={() => onSelectAsset(dep.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#22353D] bg-white dark:bg-[#0B1216] px-2 py-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-[#10B981]"
                >
                  <span className="font-bold text-rose-600 dark:text-rose-400">
                    O{cascadeWaves.get(dep.id) ?? 1}
                  </span>
                  <span>·</span>
                  <span>{dep.tag}</span>
                </button>
              ))}
              {cascadeSummary.impactedAll.length > 8 && (
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  +{cascadeSummary.impactedAll.length - 8} nós
                </span>
              )}
            </div>
          ) : (
            <div className="pt-2 border-t border-slate-200/70 dark:border-[#18262C] text-[11px] text-slate-500 dark:text-slate-400">
              Nenhuma dependência downstream cadastrada para este ativo — folha terminal da árvore.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
