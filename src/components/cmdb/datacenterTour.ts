/**
 * Lógica pura da sala 3D: posições de câmera, paradas do tour guiado
 * e ajuste de enquadramento para telas estreitas. Fica fora do componente
 * para poder ser testada sem WebGL.
 */
import type { Asset, DatacenterRack } from '../../types/itsm';
import { ASSET_STATUS_LABELS } from '../../utils/itil';

export type Vec3 = readonly [number, number, number];

export interface PositionedRack {
  rack: DatacenterRack;
  x: number;
  z: number;
  rotY: number;
}

export interface CameraShot {
  pos: Vec3;
  target: Vec3;
}

export interface TourStop extends CameraShot {
  id: string;
  kicker: string;
  title: string;
  lines: string[];
  tone: 'neutral' | 'ok' | 'warn' | 'alert';
  /** Ativo destacado nesta parada (o resto da sala fica esmaecido). */
  assetId?: string;
  /** Rack destacado nesta parada. */
  rackId?: string;
}

export const RACK_HEIGHT_M = 2.08;
export const RACK_WIDTH_M = 0.64;
export const RACK_DEPTH_M = 1.04;
export const PLINTH_H = 0.08;
export const U_HEIGHT_M = 0.0445;

const ROW_TARGET: Vec3 = [0, 1.05, -0.45];

export function layoutRacks(racks: DatacenterRack[]): PositionedRack[] {
  if (racks.length === 0) return [];
  const spacingX = racks.length >= 5 ? 1.35 : 1.65;
  const totalSpan = (racks.length - 1) * spacingX;
  return racks.map((rack, idx) => ({
    rack,
    x: -totalSpan / 2 + idx * spacingX,
    z: -0.45,
    rotY: 0,
  }));
}

/** Altura do centro de um equipamento, em metros, a partir da posição U. */
export function deviceCenterY(asset: Pick<Asset, 'uPosition' | 'uHeight'>): number {
  const uPos = asset.uPosition ?? 1;
  const uHeight = asset.uHeight ?? 2;
  return PLINTH_H + 0.04 + (uPos - 1 + uHeight / 2) * U_HEIGHT_M;
}

export function coldAisleShot(rackCount: number): CameraShot {
  return { pos: [0, 1.78, rackCount >= 4 ? 4.15 : 3.45], target: ROW_TARGET };
}

export function overviewShot(): CameraShot {
  return { pos: [3.9, 2.9, 3.65], target: [0, 0.9, -0.45] };
}

export function entranceShot(rackCount: number): CameraShot {
  return { pos: [-3.2, 2.55, rackCount >= 4 ? 4.35 : 3.9], target: [0.2, 1.0, -0.45] };
}

export function rackShot(pr: Pick<PositionedRack, 'x' | 'z'>): CameraShot {
  return { pos: [pr.x + 0.35, 1.45, pr.z + 2.75], target: [pr.x, 1.08, pr.z] };
}

/** Câmera bem de frente para um equipamento, um pouco acima, para ler o painel. */
export function deviceShot(pr: Pick<PositionedRack, 'x' | 'z'>, centerY: number): CameraShot {
  const y = Math.min(Math.max(centerY, 0.35), 1.95);
  return {
    pos: [pr.x + 0.42, y + 0.16, pr.z + RACK_DEPTH_M / 2 + 1.15],
    // Alvo um pouco à direita: o equipamento fica à esquerda, livre da ficha
    target: [pr.x + 0.24, y, pr.z + RACK_DEPTH_M / 2 - 0.05],
  };
}

/** Limites internos da sala: a câmera nunca atravessa paredes nem o teto. */
export const ROOM_BOUNDS = { x: 5.3, z: 4.3, yMin: 0.3, yMax: 3.5 } as const;

/**
 * Em telas estreitas (retrato), afasta a câmera do alvo para que a mesma
 * composição caiba na largura, em vez de cortar os racks das pontas.
 * O recuo para antes das paredes; o resto é compensado pelo campo de visão.
 */
export function fitShotToAspect(shot: CameraShot, aspect: number): CameraShot {
  if (!(aspect > 0) || aspect >= 1.25) return shot;
  const wanted = Math.min(1.9, 1.25 / aspect);
  const [tx, ty, tz] = shot.target;
  const [px, py, pz] = shot.pos;
  const dx = px - tx;
  const dy = py - ty;
  const dz = pz - tz;
  // Maior fator que ainda mantém a câmera dentro da sala
  let maxFactor = wanted;
  const limit = (d: number, t: number, lo: number, hi: number) => {
    if (d > 0) maxFactor = Math.min(maxFactor, (hi - t) / d);
    else if (d < 0) maxFactor = Math.min(maxFactor, (lo - t) / d);
  };
  limit(dx, tx, -ROOM_BOUNDS.x, ROOM_BOUNDS.x);
  limit(dy, ty, ROOM_BOUNDS.yMin, ROOM_BOUNDS.yMax);
  limit(dz, tz, -ROOM_BOUNDS.z, ROOM_BOUNDS.z);
  const factor = Math.max(1, maxFactor);
  return {
    target: shot.target,
    pos: [tx + dx * factor, ty + dy * factor, tz + dz * factor],
  };
}

/** Campo de visão vertical: mais aberto em retrato para caber a fileira de racks. */
export function fovForAspect(aspect: number): number {
  if (aspect >= 1.25) return 50;
  return Math.min(78, 50 + (1.25 - aspect) * 45);
}

export function daysUntil(isoDate: string | null | undefined, now: Date): number | null {
  if (!isoDate) return null;
  const t = Date.parse(isoDate);
  if (Number.isNaN(t)) return null;
  return Math.floor((t - now.getTime()) / 86_400_000);
}

const STATUS_WEIGHT: Record<string, number> = { incident: 0, maintenance: 1 };

/**
 * Monta as paradas do tour guiado a partir dos dados reais do CMDB:
 * entrada, corredor frio, cada rack (ocupação e alertas), os ativos que
 * pedem atenção e um resumo final.
 */
export function buildTourStops(
  positioned: PositionedRack[],
  rackAssets: Asset[],
  clientNamesById: Record<string, string>,
  now: Date = new Date()
): TourStop[] {
  const stops: TourStop[] = [];
  const total = rackAssets.length;
  const incidents = rackAssets.filter((a) => a.status === 'incident');
  const maintenance = rackAssets.filter((a) => a.status === 'maintenance');
  const warrantySoon = rackAssets.filter((a) => {
    const d = daysUntil(a.warrantyUntil, now);
    return d !== null && d <= 90;
  });
  const totalKw =
    rackAssets.reduce((sum, a) => sum + (a.powerWatts ?? 0), 0) / 1000;

  stops.push({
    id: 'entrada',
    kicker: 'Entrada da sala',
    title: `${positioned.length} ${positioned.length === 1 ? 'rack' : 'racks'} · ${total} equipamentos`,
    lines: [
      totalKw > 0 ? `${totalKw.toFixed(1).replace('.', ',')} kW de carga medida nos equipamentos` : 'Carga elétrica ainda não informada',
      'Role, use as setas ou os botões para avançar',
    ],
    tone: 'neutral',
    ...entranceShot(positioned.length),
  });

  const attention = incidents.length + maintenance.length;
  stops.push({
    id: 'corredor',
    kicker: 'Corredor frio',
    title:
      attention === 0
        ? 'Todos os equipamentos em produção'
        : `${attention} ${attention === 1 ? 'equipamento pede' : 'equipamentos pedem'} atenção`,
    lines: [
      `${incidents.length} com incidente · ${maintenance.length} em manutenção`,
      warrantySoon.length > 0
        ? `${warrantySoon.length} com garantia vencendo em até 90 dias`
        : 'Nenhuma garantia vence nos próximos 90 dias',
    ],
    tone: incidents.length > 0 ? 'alert' : attention > 0 ? 'warn' : 'ok',
    ...coldAisleShot(positioned.length),
  });

  positioned.forEach((pr) => {
    const inRack = rackAssets.filter((a) => a.rackId === pr.rack.id);
    const usedU = inRack.reduce((sum, a) => sum + (a.uHeight ?? 1), 0);
    const totalU = pr.rack.totalU || 42;
    const pct = Math.round((usedU / totalU) * 100);
    const rackAlerts = inRack.filter((a) => a.status === 'incident' || a.status === 'maintenance');
    const owner = pr.rack.clientId
      ? clientNamesById[pr.rack.clientId] || pr.rack.name
      : 'Infraestrutura própria';
    stops.push({
      id: `rack-${pr.rack.id}`,
      kicker: `${pr.rack.code} · ${owner}`,
      title: `${usedU} de ${totalU}U ocupados (${pct}%)`,
      lines: [
        `${inRack.length} ${inRack.length === 1 ? 'equipamento' : 'equipamentos'}${pr.rack.powerCapacityKw ? ` · capacidade de ${pr.rack.powerCapacityKw} kW` : ''}`,
        rackAlerts.length > 0
          ? `${rackAlerts.length} com alerta: ${rackAlerts
              .slice(0, 2)
              .map((a) => a.tag)
              .join(', ')}${rackAlerts.length > 2 ? '…' : ''}`
          : 'Sem alertas neste rack',
      ],
      tone: rackAlerts.some((a) => a.status === 'incident')
        ? 'alert'
        : rackAlerts.length > 0
          ? 'warn'
          : 'ok',
      rackId: pr.rack.id,
      ...rackShot(pr),
    });
  });

  const rackById = new Map(positioned.map((pr) => [pr.rack.id, pr]));
  const spotlight = [...incidents, ...maintenance]
    .filter((a) => a.rackId && rackById.has(a.rackId))
    .sort(
      (a, b) =>
        (STATUS_WEIGHT[a.status] ?? 9) - (STATUS_WEIGHT[b.status] ?? 9) ||
        a.criticality.localeCompare(b.criticality)
    )
    .slice(0, 3);
  spotlight.forEach((asset) => {
    const pr = rackById.get(asset.rackId!)!;
    const days = daysUntil(asset.warrantyUntil, now);
    stops.push({
      id: `ativo-${asset.id}`,
      kicker: `${asset.tag} · ${pr.rack.code} U${asset.uPosition ?? '?'}`,
      title: asset.name,
      lines: [
        `${ASSET_STATUS_LABELS[asset.status]}${typeof asset.cpuPct === 'number' ? ` · CPU ${asset.cpuPct}%` : ''}${typeof asset.tempC === 'number' ? ` · ${asset.tempC}°C` : ''}`,
        days === null
          ? 'Garantia não informada'
          : days < 0
            ? 'Garantia vencida'
            : `Garantia válida por mais ${days} dias`,
      ],
      tone: asset.status === 'incident' ? 'alert' : 'warn',
      assetId: asset.id,
      rackId: pr.rack.id,
      ...deviceShot(pr, deviceCenterY(asset)),
    });
  });

  stops.push({
    id: 'resumo',
    kicker: 'Resumo',
    title: incidents.length > 0 ? 'Priorize os incidentes abertos' : 'Sala sob controle',
    lines: [
      `${total - attention} de ${total} equipamentos em produção`,
      'Clique em qualquer equipamento para abrir a ficha',
    ],
    tone: incidents.length > 0 ? 'alert' : 'ok',
    ...overviewShot(),
  });

  return stops;
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Câmera para um progresso contínuo do tour (0 = primeira parada,
 * stops.length - 1 = última). Entre duas paradas a transição desacelera
 * perto de cada uma, para o texto ficar parado enquanto é lido.
 */
export function sampleTour(stops: CameraShot[], progress: number): CameraShot {
  if (stops.length === 0) return overviewShot();
  const p = Math.min(Math.max(progress, 0), stops.length - 1);
  if (Number.isInteger(p)) return stops[p];
  const i = Math.min(Math.floor(p), stops.length - 2);
  if (i < 0) return stops[0];
  const t = smoothstep(Math.min(Math.max(p - i, 0), 1));
  return {
    pos: lerp3(stops[i].pos, stops[i + 1].pos, t),
    target: lerp3(stops[i].target, stops[i + 1].target, t),
  };
}

/** Opacidade do texto de uma parada: cheia na parada, some no meio do caminho. */
export function stopCaptionOpacity(progress: number, index: number): number {
  const d = Math.abs(progress - index);
  if (d >= 0.5) return 0;
  return Math.min(1, Math.max(0, 1 - (d - 0.12) / 0.38));
}
