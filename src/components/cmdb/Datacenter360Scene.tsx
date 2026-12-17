import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Accessibility,
  Camera,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  DoorOpen,
  Eye,
  EyeOff,
  Route,
  RotateCw,
  Server,
  ShieldAlert,
  Siren,
  X,
} from 'lucide-react';
import type { Asset, DatacenterRack } from '../../types/itsm';
import {
  ASSET_CRITICALITY_LABELS,
  ASSET_STATUS_LABELS,
  ASSET_TYPE_LABELS,
} from '../../utils/itil';
import {
  PLINTH_H,
  RACK_DEPTH_M,
  RACK_HEIGHT_M,
  RACK_WIDTH_M,
  U_HEIGHT_M,
  buildTourStops,
  coldAisleShot,
  daysUntil,
  deviceCenterY,
  deviceShot,
  fitShotToAspect,
  fovForAspect,
  ROOM_BOUNDS,
  layoutRacks,
  overviewShot,
  rackShot,
  sampleTour,
  stopCaptionOpacity,
  type CameraShot,
  type PositionedRack,
  type TourStop,
} from './datacenterTour';

type CameraPresetId = 'orbit360' | 'coldAisle' | 'overview' | string;

interface Datacenter360SceneProps {
  racks: DatacenterRack[];
  assets: Asset[];
  clientNamesById?: Record<string, string>;
  selectedAssetId: string;
  impactedAssetIds: Set<string>;
  simulateOutage: boolean;
  onSelectAsset: (assetId: string) => void;
  onToggleSimulateOutage: () => void;
}

const REDUCED_MOTION_KEY = 'vertice.sala3d.movimentoReduzido';
/** Pixels de rolagem do mouse para ir de uma parada do tour à seguinte. */
const WHEEL_PX_PER_STOP = 420;

function useReducedMotion(): [boolean, boolean, (v: boolean) => void] {
  const query = '(prefers-reduced-motion: reduce)';
  const [systemPref, setSystemPref] = useState<boolean>(
    () => typeof window !== 'undefined' && window.matchMedia?.(query).matches === true
  );
  const [userPref, setUserPref] = useState<boolean | null>(() => {
    try {
      const raw = window.localStorage.getItem(REDUCED_MOTION_KEY);
      return raw === null ? null : raw === '1';
    } catch {
      return null;
    }
  });
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const onChange = () => setSystemPref(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const set = useCallback((v: boolean) => {
    setUserPref(v);
    try {
      window.localStorage.setItem(REDUCED_MOTION_KEY, v ? '1' : '0');
    } catch {
      /* armazenamento indisponível: vale só para esta sessão */
    }
  }, []);
  return [userPref ?? systemPref, systemPref, set];
}

function statusHexFor(asset: Asset, outage: boolean): string {
  if (asset.status === 'incident' || outage) return '#ef4444';
  if (asset.status === 'maintenance') return '#f59e0b';
  return '#10b981';
}

interface AssetVisual {
  asset: Asset;
  beaconMat: THREE.MeshStandardMaterial;
  faceMat: THREE.MeshStandardMaterial;
  selectionFrame: THREE.LineSegments;
  rackId: string;
}

interface SceneApi {
  invalidate: () => void;
  visuals: Map<string, AssetVisual>;
  aspect: () => number;
}

const TONE_STYLES: Record<TourStop['tone'], string> = {
  neutral: 'border-cyan-400/50 text-cyan-300',
  ok: 'border-emerald-400/50 text-emerald-300',
  warn: 'border-amber-400/60 text-amber-300',
  alert: 'border-red-400/60 text-red-300',
};

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
      : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(renderer);
  } catch {
    return true;
  }
}

function createRaisedFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0d1a30';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle metallic floor tile sheen
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, 'rgba(30, 58, 102, 0.25)');
  grad.addColorStop(1, 'rgba(7, 17, 36, 0.35)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // 2x2 tile seams
  ctx.strokeStyle = '#1e3a5f';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 252);
  ctx.strokeRect(258, 2, 252, 252);
  ctx.strokeRect(2, 258, 252, 252);
  ctx.strokeRect(258, 258, 252, 252);

  // Perforated cooling holes on diagonal tiles
  ctx.fillStyle = '#050b16';
  for (let tx = 0; tx < 2; tx++) {
    for (let ty = 0; ty < 2; ty++) {
      if ((tx + ty) % 2 === 0) {
        const ox = tx * 256 + 34;
        const oy = ty * 256 + 34;
        for (let r = 0; r < 10; r++) {
          for (let c = 0; c < 10; c++) {
            ctx.fillRect(ox + c * 19, oy + r * 19, 8, 8);
          }
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 8);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

function createRackLabelTexture(
  title: string,
  subtitle: string,
  accentHex: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#061126';
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 512, 8);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
  ctx.fillText(title, 20, 46);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 18px ui-monospace, monospace';
  ctx.fillText(subtitle, 20, 76);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDeviceFaceplateTexture(
  asset: Asset,
  statusColor: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = (asset.uHeight ?? 2) >= 4 ? 256 : 128;
  const h = canvas.height;
  const ctx = canvas.getContext('2d')!;

  // Anodized dark brushed bezel base
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#1e293b');
  bg.addColorStop(0.5, '#0f172a');
  bg.addColorStop(1, '#09111f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, h);

  // Outer frame highlight
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 508, h - 4);

  if (asset.type === 'switch' || asset.type === 'network') {
    // High-density 24/48 RJ45 + SFP+ port grid
    ctx.fillStyle = '#020617';
    ctx.fillRect(58, 16, 310, h - 32);
    const cols = 16;
    const rows = 2;
    const pw = 15;
    const ph = Math.floor((h - 46) / 2);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = 66 + c * 18.8;
        const py = 22 + r * (ph + 6);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(px, py, pw, ph);
        ctx.fillStyle = (c + r) % 5 === 0 ? '#38bdf8' : '#10b981';
        ctx.fillRect(px + 2, py + 2, 4, 4);
      }
    }
    // 4x 100G QSFP+ fiber uplinks on right
    ctx.fillStyle = '#020617';
    ctx.fillRect(380, 16, 114, h - 32);
    for (let q = 0; q < 4; q++) {
      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(390 + q * 24, h * 0.34, 18, h * 0.32);
      ctx.fillStyle = '#22d3ee';
      ctx.fillRect(393 + q * 24, h * 0.24, 6, 6);
    }
  } else if (asset.type === 'firewall') {
    // Enterprise NGFW front bezel with LCD OLED display + HA LEDs + SFP cages
    ctx.fillStyle = '#0b1930';
    ctx.fillRect(22, 16, 130, h - 32);
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 2;
    ctx.strokeRect(22, 16, 130, h - 32);
    ctx.fillStyle = '#22d3ee';
    ctx.font = 'bold 16px ui-monospace, monospace';
    ctx.fillText('NGFW ACTIVE', 32, 42);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px ui-monospace, monospace';
    ctx.fillText(`CPU ${asset.cpuPct ?? 35}% · HA`, 32, 68);
    ctx.fillStyle = statusColor;
    ctx.fillRect(32, 82, 92, 6);

    // 12x 10G SFP+ security zones
    for (let c = 0; c < 10; c++) {
      const px = 172 + c * 28;
      ctx.fillStyle = '#020617';
      ctx.fillRect(px, 24, 22, 34);
      ctx.fillStyle = c < 7 ? '#22d3ee' : '#f59e0b';
      ctx.fillRect(px + 4, 28, 6, 5);
      ctx.fillStyle = '#020617';
      ctx.fillRect(px, 68, 22, 34);
    }
  } else if (asset.type === 'storage') {
    // High-density 4U 24-bay All-Flash NVMe / SAS disk array
    const cols = 6;
    const rows = 4;
    const bw = 68;
    const bh = 44;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const bx = 42 + c * 74;
        const by = 22 + r * 54;
        ctx.fillStyle = '#162238';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 2;
        ctx.strokeRect(bx, by, bw, bh);
        // Drive release latch
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(bx + 6, by + 12, 10, 20);
        // Drive activity LED
        ctx.fillStyle = (c + r) % 4 === 0 ? '#22d3ee' : '#10b981';
        ctx.fillRect(bx + bw - 12, by + 8, 6, 6);
      }
    }
  } else {
    // Compute Server / Hypervisor / DB Host (8-10 hot-swap bays + telemetry badge)
    for (let c = 0; c < 8; c++) {
      const bx = 34 + c * 46;
      ctx.fillStyle = '#172338';
      ctx.fillRect(bx, 20, 40, h - 40);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, 20, 40, h - 40);
      // Airflow vents
      ctx.fillStyle = '#050b16';
      for (let v = 0; v < 4; v++) {
        ctx.fillRect(bx + 6, 30 + v * 14, 22, 6);
      }
      ctx.fillStyle = '#10b981';
      ctx.fillRect(bx + 30, 28, 5, 5);
    }
    // Right-hand telemetry OLED panel
    ctx.fillStyle = '#050f20';
    ctx.fillRect(412, 20, 84, h - 40);
    ctx.fillStyle = statusColor;
    ctx.fillRect(420, 30, 68, 8);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 14px ui-monospace, monospace';
    ctx.fillText(asset.tag.slice(0, 10), 418, 66);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`${asset.tempC ?? 40}°C`, 420, 90);
  }

  // Left rack ear + status bar
  ctx.fillStyle = '#475569';
  ctx.fillRect(4, 6, 14, h - 12);
  ctx.fillRect(494, 6, 14, h - 12);
  ctx.fillStyle = statusColor;
  ctx.fillRect(7, 16, 8, h - 32);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

export function Datacenter360Scene({
  racks,
  assets,
  clientNamesById = {},
  selectedAssetId,
  impactedAssetIds,
  simulateOutage,
  onSelectAsset,
  onToggleSimulateOutage,
}: Datacenter360SceneProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const captionRef = useRef<HTMLDivElement | null>(null);
  const sceneApiRef = useRef<SceneApi | null>(null);

  const [preset, setPreset] = useState<CameraPresetId>('coldAisle');
  const [doorsOpen, setDoorsOpen] = useState<boolean>(true);
  const [orbiting, setOrbiting] = useState<boolean>(false);
  const [controlsOpen, setControlsOpen] = useState<boolean>(
    () => typeof window === 'undefined' || window.matchMedia?.('(min-width: 640px)').matches !== false
  );
  const [hoveredAssetId, setHoveredAssetId] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [focusedAssetId, setFocusedAssetId] = useState<string | null>(null);
  const [tourActive, setTourActive] = useState<boolean>(false);
  const [tourIndex, setTourIndex] = useState<number>(0);
  const [reducedMotion, systemReducedMotion, setReducedMotion] = useReducedMotion();

  const positionedRacks = useMemo<PositionedRack[]>(() => layoutRacks(racks), [racks]);

  const rackAssets = useMemo(
    () =>
      assets.filter(
        (a) => a.rackId && typeof a.uPosition === 'number' && (a.uHeight ?? 1) > 0
      ),
    [assets]
  );
  const rackIds = useMemo(() => new Set(positionedRacks.map((p) => p.rack.id)), [positionedRacks]);
  const visibleRackAssets = useMemo(
    () => rackAssets.filter((a) => rackIds.has(a.rackId!)),
    [rackAssets, rackIds]
  );

  const tourStops = useMemo(
    () => buildTourStops(positionedRacks, visibleRackAssets, clientNamesById),
    [positionedRacks, visibleRackAssets, clientNamesById]
  );

  const alertAssets = useMemo(
    () =>
      visibleRackAssets
        .filter((a) => a.status === 'incident' || a.status === 'maintenance')
        .sort((a, b) => (a.status === b.status ? a.tag.localeCompare(b.tag) : a.status === 'incident' ? -1 : 1)),
    [visibleRackAssets]
  );

  // Refs lidos pelo laço de renderização (evita recriar a cena)
  const onSelectRef = useRef(onSelectAsset);
  const doorsOpenRef = useRef(doorsOpen);
  const orbitingRef = useRef(orbiting);
  const reducedRef = useRef(reducedMotion);
  const tourActiveRef = useRef(tourActive);
  const tourStopsRef = useRef(tourStops);
  const tourTargetRef = useRef(0);
  const tourProgressRef = useRef(0);
  const tourIndexRef = useRef(0);
  const cameraGoalRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3; active: boolean }>({
    pos: new THREE.Vector3(...coldAisleShot(racks.length).pos),
    target: new THREE.Vector3(...coldAisleShot(racks.length).target),
    active: false,
  });

  onSelectRef.current = onSelectAsset;
  doorsOpenRef.current = doorsOpen;
  orbitingRef.current = orbiting;
  reducedRef.current = reducedMotion;
  tourActiveRef.current = tourActive;
  tourStopsRef.current = tourStops;

  const invalidate = useCallback(() => sceneApiRef.current?.invalidate(), []);

  const flyTo = useCallback(
    (shot: CameraShot) => {
      const aspect = sceneApiRef.current?.aspect() ?? 16 / 9;
      const fitted = fitShotToAspect(shot, aspect);
      cameraGoalRef.current = {
        pos: new THREE.Vector3(...fitted.pos),
        target: new THREE.Vector3(...fitted.target),
        active: true,
      };
      invalidate();
    },
    [invalidate]
  );

  const exitTour = useCallback(() => {
    setTourActive(false);
  }, []);

  const applyCameraPreset = (nextPreset: CameraPresetId) => {
    setPreset(nextPreset);
    setFocusedAssetId(null);
    setTourActive(false);
    if (nextPreset === 'orbit360') {
      setOrbiting(true);
      flyTo({ pos: [3.6, 2.05, 3.4], target: [0, 1.05, -0.45] });
      return;
    }
    setOrbiting(false);
    if (nextPreset === 'coldAisle') {
      flyTo(coldAisleShot(positionedRacks.length));
    } else if (nextPreset === 'overview') {
      flyTo(overviewShot());
    } else {
      const found = positionedRacks.find((pr) => pr.rack.id === nextPreset);
      if (found) {
        setDoorsOpen(true);
        flyTo(rackShot(found));
      }
    }
  };

  const focusAsset = useCallback(
    (assetId: string) => {
      const asset = visibleRackAssets.find((a) => a.id === assetId);
      const pr = asset ? positionedRacks.find((p) => p.rack.id === asset.rackId) : undefined;
      if (!asset || !pr) return;
      setOrbiting(false);
      setTourActive(false);
      setDoorsOpen(true);
      setPreset(pr.rack.id);
      setFocusedAssetId(assetId);
      onSelectRef.current(assetId);
      flyTo(deviceShot(pr, deviceCenterY(asset)));
    },
    [visibleRackAssets, positionedRacks, flyTo]
  );
  const focusAssetRef = useRef(focusAsset);
  focusAssetRef.current = focusAsset;

  const leaveFocus = useCallback(() => {
    setFocusedAssetId(null);
    setPreset('coldAisle');
    flyTo(coldAisleShot(positionedRacks.length));
  }, [flyTo, positionedRacks.length]);

  const startTour = () => {
    setOrbiting(false);
    setFocusedAssetId(null);
    setDoorsOpen(true);
    tourTargetRef.current = 0;
    tourIndexRef.current = 0;
    setTourIndex(0);
    // Começa a partir de onde a câmera está, sem salto
    cameraGoalRef.current.active = false;
    tourProgressRef.current = 0;
    setTourActive(true);
    invalidate();
    rootRef.current?.focus({ preventScroll: true });
  };

  const goToStop = useCallback(
    (index: number) => {
      const max = tourStopsRef.current.length - 1;
      tourTargetRef.current = Math.min(Math.max(index, 0), max);
      invalidate();
    },
    [invalidate]
  );

  // A seleção feita fora da cena (lista, inventário) encerra o foco atual
  useEffect(() => {
    if (focusedAssetId && selectedAssetId && selectedAssetId !== focusedAssetId) {
      setFocusedAssetId(null);
    }
  }, [selectedAssetId, focusedAssetId]);

  // Se o ativo em foco sumir do filtro, volta para a sala
  useEffect(() => {
    if (focusedAssetId && !visibleRackAssets.some((a) => a.id === focusedAssetId)) {
      setFocusedAssetId(null);
    }
  }, [focusedAssetId, visibleRackAssets]);

  // Movimento reduzido desliga o giro automático
  useEffect(() => {
    if (reducedMotion && orbiting) setOrbiting(false);
    invalidate();
  }, [reducedMotion, orbiting, invalidate]);

  useEffect(() => {
    invalidate();
  }, [doorsOpen, orbiting, tourActive, invalidate]);

  // Teclado: H mostra/oculta a barra; no tour, setas avançam; Esc sai
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const inside = rootRef.current?.contains(document.activeElement) ?? false;
      if (e.key === 'h' || e.key === 'H') {
        setControlsOpen((v) => !v);
        return;
      }
      if (!inside) return;
      if (tourActiveRef.current) {
        if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) {
          e.preventDefault();
          goToStop(Math.round(tourTargetRef.current) + 1);
        } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) {
          e.preventDefault();
          goToStop(Math.round(tourTargetRef.current) - 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          goToStop(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          goToStop(tourStopsRef.current.length - 1);
        } else if (e.key === 'Escape') {
          setTourActive(false);
        }
      } else if (e.key === 'Escape') {
        setFocusedAssetId((cur) => {
          if (cur) {
            setPreset('coldAisle');
            const aspect = sceneApiRef.current?.aspect() ?? 16 / 9;
            const shot = fitShotToAspect(coldAisleShot(positionedRacks.length), aspect);
            cameraGoalRef.current = {
              pos: new THREE.Vector3(...shot.pos),
              target: new THREE.Vector3(...shot.target),
              active: true,
            };
            sceneApiRef.current?.invalidate();
          }
          return null;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goToStop, positionedRacks.length]);

  // Tour: a rolagem do mouse e o arrastar no celular movem a câmera entre as paradas
  useEffect(() => {
    const el = mountRef.current;
    if (!el || !tourActive) return;
    let snapTimer = 0;
    const scheduleSnap = () => {
      window.clearTimeout(snapTimer);
      snapTimer = window.setTimeout(() => {
        tourTargetRef.current = Math.round(tourTargetRef.current);
        sceneApiRef.current?.invalidate();
      }, 220);
    };
    const advance = (deltaStops: number): boolean => {
      const max = tourStopsRef.current.length - 1;
      const cur = tourTargetRef.current;
      // Nas pontas, deixa a página rolar normalmente
      if ((cur <= 0 && deltaStops < 0) || (cur >= max && deltaStops > 0)) return false;
      if (reducedRef.current) {
        tourTargetRef.current = Math.min(Math.max(Math.round(cur) + Math.sign(deltaStops), 0), max);
      } else {
        tourTargetRef.current = Math.min(Math.max(cur + deltaStops, 0), max);
        scheduleSnap();
      }
      sceneApiRef.current?.invalidate();
      return true;
    };

    let wheelLock = 0;
    const onWheel = (e: WheelEvent) => {
      const px = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY;
      if (reducedRef.current) {
        // Um passo por gesto
        const now = performance.now();
        if (now < wheelLock) {
          e.preventDefault();
          return;
        }
        if (Math.abs(px) < 4) return;
        if (advance(Math.sign(px))) {
          wheelLock = now + 450;
          e.preventDefault();
        }
        return;
      }
      if (advance(px / WHEEL_PX_PER_STOP)) e.preventDefault();
    };

    let touchY: number | null = null;
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches.length === 1 ? e.touches[0].clientY : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (touchY === null || e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      const dy = touchY - y;
      touchY = y;
      if (reducedRef.current) return;
      if (advance(dy / 260)) e.preventDefault();
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (reducedRef.current && touchY !== null && e.changedTouches[0]) {
        /* no modo reduzido o deslizar é tratado pelos botões */
      }
      touchY = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    return () => {
      window.clearTimeout(snapTimer);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [tourActive]);

  // Monta a cena 3D. Só é recriada quando racks ou ativos mudam:
  // seleção, foco, simulação de queda e tour atualizam materiais e câmera.
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const disposables: {
      geometries: THREE.BufferGeometry[];
      materials: THREE.Material[];
      textures: THREE.Texture[];
    } = { geometries: [], materials: [], textures: [] };

    const geoCache = new Map<string, THREE.BufferGeometry>();
    /** Geometria compartilhada: peças iguais em racks diferentes usam a mesma. */
    const geo = <T extends THREE.BufferGeometry>(key: string, make: () => T): T => {
      const hit = geoCache.get(key);
      if (hit) return hit as T;
      const g = make();
      geoCache.set(key, g);
      disposables.geometries.push(g);
      return g;
    };
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      disposables.geometries.push(g);
      return g;
    };
    const box = (w: number, h: number, d: number) =>
      geo(`box:${w.toFixed(4)}:${h.toFixed(4)}:${d.toFixed(4)}`, () => new THREE.BoxGeometry(w, h, d));
    const trackMat = <T extends THREE.Material>(m: T): T => {
      disposables.materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      disposables.textures.push(t);
      return t;
    };

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('Não foi possível inicializar o motor 3D WebGL neste navegador.');
      return;
    }
    setWebglError(null);

    const initW = Math.max(container.clientWidth, 320);
    const initH = Math.max(container.clientHeight, 320);
    const maxDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(maxDpr);
    renderer.setSize(initW, initH);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // A cena é quase toda estática: a sombra é calculada só quando algo muda
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('aria-label', 'Sala do datacenter em 3D');
    renderer.domElement.setAttribute('role', 'img');

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#040c1e');
    scene.fog = new THREE.FogExp2('#040c1e', 0.042);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const aspectOf = (w: number, h: number) => w / Math.max(h, 1);
    let currentAspect = aspectOf(initW, initH);
    const camera = new THREE.PerspectiveCamera(fovForAspect(currentAspect), currentAspect, 0.1, 45);
    {
      const start = fitShotToAspect(coldAisleShot(positionedRacks.length), currentAspect);
      camera.position.set(...start.pos);
      cameraGoalRef.current.pos.set(...start.pos);
      cameraGoalRef.current.target.set(...start.target);
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(cameraGoalRef.current.target);
    controls.enableDamping = !reducedRef.current;
    controls.dampingFactor = 0.06;
    controls.minDistance = 0.75;
    controls.maxDistance = 6.5;
    controls.maxPolarAngle = Math.PI * 0.492;
    controls.minPolarAngle = Math.PI * 0.12;
    controls.update();

    // 3-point + Datacenter cold aisle atmospheric lighting
    const hemiLight = new THREE.HemisphereLight('#bae6fd', '#081226', 0.75);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#f8fafc', 1.9);
    keyLight.position.set(2.5, 4.2, 3.8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 14;
      keyLight.shadow.camera.left = -4.5;
      keyLight.shadow.camera.right = 4.5;
      keyLight.shadow.camera.top = 4.5;
      keyLight.shadow.camera.bottom = -4.5;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#38bdf8', 0.9);
    fillLight.position.set(-4, 2.6, -2.5);
    scene.add(fillLight);

    const coldAisleLight = new THREE.PointLight('#22d3ee', 2.2, 8, 1.5);
    coldAisleLight.position.set(0, 2.75, 1.15);
    scene.add(coldAisleLight);

    // -------------------------------------------------------------
    // 1. Sala: piso, paredes, teto, iluminação e bandejas
    // -------------------------------------------------------------
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const floorTex = trackTex(createRaisedFloorTexture(maxAniso));
    const floorMat = trackMat(
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.52, metalness: 0.28 })
    );
    const floor = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(11.5, 9.6)), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = !isSoftwareGl;
    scene.add(floor);

    const floorStripMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0ea5e9',
        emissive: '#06b6d4',
        emissiveIntensity: 1.35,
        roughness: 0.3,
      })
    );
    for (const zStrip of [0.42, 1.45]) {
      const strip = new THREE.Mesh(box(6.4, 0.008, 0.035), floorStripMat);
      strip.position.set(0, 0.004, zStrip);
      scene.add(strip);
    }

    const wallMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#0a162d', roughness: 0.72, metalness: 0.25 })
    );
    const wallTrimMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#163159', roughness: 0.45, metalness: 0.6 })
    );
    const wallConfigs = [
      { pos: [0, 1.9, -4.6] as const, size: [11.5, 3.8, 0.16] as const },
      { pos: [0, 1.9, 4.6] as const, size: [11.5, 3.8, 0.16] as const },
      { pos: [-5.65, 1.9, 0] as const, size: [0.16, 3.8, 9.4] as const },
      { pos: [5.65, 1.9, 0] as const, size: [0.16, 3.8, 9.4] as const },
    ];
    wallConfigs.forEach((w) => {
      const wall = new THREE.Mesh(box(w.size[0], w.size[1], w.size[2]), wallMat);
      wall.position.set(w.pos[0], w.pos[1], w.pos[2]);
      scene.add(wall);
    });

    [0.22, 2.88].forEach((dy) => {
      const nTrim = new THREE.Mesh(box(11.3, 0.05, 0.04), floorStripMat);
      nTrim.position.set(0, dy, -4.5);
      scene.add(nTrim);
      const sTrim = new THREE.Mesh(box(11.3, 0.05, 0.04), floorStripMat);
      sTrim.position.set(0, dy, 4.5);
      scene.add(sTrim);
      const wTrim = new THREE.Mesh(box(0.04, 0.05, 9.1), floorStripMat);
      wTrim.position.set(-5.55, dy, 0);
      scene.add(wTrim);
      const eTrim = new THREE.Mesh(box(0.04, 0.05, 9.1), floorStripMat);
      eTrim.position.set(5.55, dy, 0);
      scene.add(eTrim);
    });

    const ceilingMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#060e20', roughness: 0.85, metalness: 0.2 })
    );
    const ceiling = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(11.5, 9.6)), ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = 3.78;
    scene.add(ceiling);

    const ledTrofferMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e0f2fe',
        emissive: '#7dd3fc',
        emissiveIntensity: 1.9,
        roughness: 0.2,
      })
    );
    for (const lx of [-2.4, 0, 2.4]) {
      for (const lz of [-2.1, 1.35]) {
        const troffer = new THREE.Mesh(box(1.15, 0.04, 0.28), ledTrofferMat);
        troffer.position.set(lx, 3.74, lz);
        scene.add(troffer);
      }
    }

    const fiberTrayMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.38, metalness: 0.45 })
    );
    const dataTrayMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.35, metalness: 0.5 })
    );
    const bridgeSpan = Math.max(5.6, positionedRacks.length * 1.75 + 1.2);
    const fiberBridge = new THREE.Mesh(box(bridgeSpan, 0.06, 0.24), fiberTrayMat);
    fiberBridge.position.set(0, 2.38, -0.32);
    scene.add(fiberBridge);
    const dataBridge = new THREE.Mesh(box(bridgeSpan, 0.06, 0.24), dataTrayMat);
    dataBridge.position.set(0, 2.38, -0.68);
    scene.add(dataBridge);

    // Todos os racks ficam na mesma fila: a curva do cabo é a mesma, só muda o x
    const trunkGeo = geo('fiber-trunk', () => {
      const z = positionedRacks[0]?.z ?? -0.45;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 2.38, -0.32),
        new THREE.Vector3(0, 2.26, z + 0.07),
        new THREE.Vector3(0, 2.08, z),
      ]);
      return new THREE.TubeGeometry(curve, 12, 0.028, 8, false);
    });
    positionedRacks.forEach(({ x }) => {
      const tube = new THREE.Mesh(trunkGeo, fiberTrayMat);
      tube.position.x = x;
      scene.add(tube);
    });

    // -------------------------------------------------------------
    // 2. Climatização (CRAC) e nobreak
    // -------------------------------------------------------------
    const cracBodyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#16243d', roughness: 0.42, metalness: 0.65 })
    );
    const cracGrilleMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#091120', roughness: 0.6, metalness: 0.4 })
    );
    const buildCoolingUnit = (xPos: number, zPos: number, rotY: number) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(box(1.15, 2.25, 0.78), cracBodyMat);
      body.position.y = 1.125;
      g.add(body);
      const ventTop = new THREE.Mesh(box(0.92, 0.8, 0.04), cracGrilleMat);
      ventTop.position.set(0, 1.55, 0.39);
      g.add(ventTop);
      const ventBot = new THREE.Mesh(box(0.92, 0.65, 0.04), cracGrilleMat);
      ventBot.position.set(0, 0.55, 0.39);
      g.add(ventBot);
      const statusBar = new THREE.Mesh(box(0.88, 0.045, 0.05), floorStripMat);
      statusBar.position.set(0, 2.12, 0.39);
      g.add(statusBar);
      g.position.set(xPos, 0, zPos);
      g.rotation.y = rotY;
      scene.add(g);
    };
    buildCoolingUnit(-4.65, -0.5, Math.PI / 2);
    buildCoolingUnit(4.65, -0.5, -Math.PI / 2);

    const upsCabinet = new THREE.Group();
    const upsBody = new THREE.Mesh(box(1.4, 2.1, 0.85), wallTrimMat);
    upsBody.position.y = 1.05;
    upsCabinet.add(upsBody);
    const upsScreenMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#0284c7', emissive: '#0ea5e9', emissiveIntensity: 0.9 })
    );
    const upsScreen = new THREE.Mesh(box(0.46, 0.3, 0.03), upsScreenMat);
    upsScreen.position.set(0, 1.55, 0.43);
    upsCabinet.add(upsScreen);
    upsCabinet.position.set(-2.6, 0, -3.9);
    scene.add(upsCabinet);

    // -------------------------------------------------------------
    // 3. Racks 42U e equipamentos
    // -------------------------------------------------------------
    const rackMetalMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#111d34', roughness: 0.36, metalness: 0.78 })
    );
    const rackRailMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.32, metalness: 0.85 })
    );
    const glassDoorMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#0f2544',
        transparent: true,
        opacity: 0.32,
        roughness: 0.14,
        metalness: 0.15,
        reflectivity: 0.9,
      })
    );
    const chassisMetalMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.38, metalness: 0.72 })
    );
    const pduMatA = trackMat(
      new THREE.MeshStandardMaterial({ color: '#dc2626', emissive: '#ef4444', emissiveIntensity: 0.45 })
    );
    const pduMatB = trackMat(
      new THREE.MeshStandardMaterial({ color: '#0284c7', emissive: '#38bdf8', emissiveIntensity: 0.45 })
    );

    const doorPivots: THREE.Group[] = [];
    const clickableMeshes: THREE.Object3D[] = [];
    const visuals = new Map<string, AssetVisual>();
    const shadowOn = !isSoftwareGl;

    positionedRacks.forEach(({ rack: rackDef, x: rx, z: rz }) => {
      const rackGroup = new THREE.Group();
      rackGroup.position.set(rx, 0, rz);

      const plinth = new THREE.Mesh(box(RACK_WIDTH_M, PLINTH_H, RACK_DEPTH_M), rackMetalMat);
      plinth.position.y = PLINTH_H / 2;
      plinth.castShadow = shadowOn;
      plinth.receiveShadow = shadowOn;
      rackGroup.add(plinth);

      const canopy = new THREE.Mesh(box(RACK_WIDTH_M, 0.08, RACK_DEPTH_M), rackMetalMat);
      canopy.position.y = RACK_HEIGHT_M - 0.04;
      canopy.castShadow = shadowOn;
      rackGroup.add(canopy);

      const clientLabel = rackDef.clientId
        ? clientNamesById[rackDef.clientId] || rackDef.name
        : 'Infraestrutura MSP';
      const headerLabelTex = trackTex(
        createRackLabelTexture(rackDef.code, clientLabel.slice(0, 28), rackDef.accentHex)
      );
      const headerLabelMat = trackMat(
        new THREE.MeshStandardMaterial({ map: headerLabelTex, roughness: 0.35, metalness: 0.2 })
      );
      const headerPlate = new THREE.Mesh(box(RACK_WIDTH_M - 0.04, 0.1, 0.025), headerLabelMat);
      headerPlate.position.set(0, RACK_HEIGHT_M + 0.055, RACK_DEPTH_M / 2 - 0.02);
      rackGroup.add(headerPlate);

      const postGeo = box(0.046, RACK_HEIGHT_M - PLINTH_H, 0.046);
      [
        [-RACK_WIDTH_M / 2 + 0.025, -RACK_DEPTH_M / 2 + 0.025],
        [RACK_WIDTH_M / 2 - 0.025, -RACK_DEPTH_M / 2 + 0.025],
        [-RACK_WIDTH_M / 2 + 0.025, RACK_DEPTH_M / 2 - 0.025],
        [RACK_WIDTH_M / 2 - 0.025, RACK_DEPTH_M / 2 - 0.025],
      ].forEach(([px, pz]) => {
        const post = new THREE.Mesh(postGeo, rackMetalMat);
        post.position.set(px, PLINTH_H + (RACK_HEIGHT_M - PLINTH_H) / 2, pz);
        rackGroup.add(post);
      });

      const railGeo = box(0.022, RACK_HEIGHT_M - 0.18, 0.022);
      for (const railX of [-0.258, 0.258]) {
        const rail = new THREE.Mesh(railGeo, rackRailMat);
        rail.position.set(railX, PLINTH_H + (RACK_HEIGHT_M - 0.18) / 2, RACK_DEPTH_M / 2 - 0.09);
        rackGroup.add(rail);
      }

      const sideGeo = box(0.016, RACK_HEIGHT_M - 0.16, RACK_DEPTH_M - 0.08);
      for (const sideX of [-RACK_WIDTH_M / 2 + 0.01, RACK_WIDTH_M / 2 - 0.01]) {
        const sidePanel = new THREE.Mesh(sideGeo, rackMetalMat);
        sidePanel.position.set(sideX, RACK_HEIGHT_M / 2, 0);
        sidePanel.castShadow = shadowOn;
        rackGroup.add(sidePanel);
      }

      const rearPanel = new THREE.Mesh(box(RACK_WIDTH_M - 0.06, RACK_HEIGHT_M - 0.16, 0.02), cracGrilleMat);
      rearPanel.position.set(0, RACK_HEIGHT_M / 2, -RACK_DEPTH_M / 2 + 0.02);
      rackGroup.add(rearPanel);

      const pduGeo = box(0.035, 1.7, 0.03);
      const pduA = new THREE.Mesh(pduGeo, pduMatA);
      pduA.position.set(-0.22, 1.04, -RACK_DEPTH_M / 2 + 0.07);
      rackGroup.add(pduA);
      const pduB = new THREE.Mesh(pduGeo, pduMatB);
      pduB.position.set(0.22, 1.04, -RACK_DEPTH_M / 2 + 0.07);
      rackGroup.add(pduB);

      const doorPivot = new THREE.Group();
      doorPivot.position.set(-RACK_WIDTH_M / 2 + 0.02, PLINTH_H + 0.02, RACK_DEPTH_M / 2 - 0.01);
      const doorGlass = new THREE.Mesh(box(RACK_WIDTH_M - 0.06, RACK_HEIGHT_M - 0.18, 0.012), glassDoorMat);
      doorGlass.position.set((RACK_WIDTH_M - 0.04) / 2, (RACK_HEIGHT_M - 0.18) / 2, 0);
      doorPivot.add(doorGlass);
      const doorHandle = new THREE.Mesh(box(0.022, 0.16, 0.028), rackRailMat);
      doorHandle.position.set(RACK_WIDTH_M - 0.07, (RACK_HEIGHT_M - 0.18) / 2, 0.015);
      doorPivot.add(doorHandle);
      doorPivot.rotation.y = doorsOpenRef.current ? -Math.PI * 0.58 : 0;
      rackGroup.add(doorPivot);
      doorPivots.push(doorPivot);

      // Equipamentos do CMDB montados neste rack
      rackAssets
        .filter((a) => a.rackId === rackDef.id)
        .forEach((asset) => {
          const uHeight = asset.uHeight ?? 2;
          const hMeters = Math.max(0.042, uHeight * U_HEIGHT_M - 0.004);
          const hKey = hMeters.toFixed(4);
          const statusHex = statusHexFor(asset, false);

          const deviceGroup = new THREE.Group();
          deviceGroup.position.set(0, deviceCenterY(asset), -0.02);

          const bodyMesh = new THREE.Mesh(box(0.49, hMeters, 0.82), chassisMetalMat);
          bodyMesh.userData.assetId = asset.id;
          clickableMeshes.push(bodyMesh);
          deviceGroup.add(bodyMesh);

          const faceTex = trackTex(createDeviceFaceplateTexture(asset, statusHex, maxAniso));
          const faceMat = trackMat(
            new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.34, metalness: 0.62 })
          );
          const faceMesh = new THREE.Mesh(
            geo(`face:${hKey}`, () => new THREE.PlaneGeometry(0.495, hMeters)),
            faceMat
          );
          faceMesh.position.set(0, 0, 0.415);
          faceMesh.userData.assetId = asset.id;
          clickableMeshes.push(faceMesh);
          deviceGroup.add(faceMesh);

          const handleGeo = box(0.014, hMeters * 0.68, 0.032);
          for (const earX of [-0.254, 0.254]) {
            const handle = new THREE.Mesh(handleGeo, rackRailMat);
            handle.position.set(earX, 0, 0.422);
            deviceGroup.add(handle);
          }

          const beaconMat = trackMat(
            new THREE.MeshStandardMaterial({
              color: statusHex,
              emissive: statusHex,
              emissiveIntensity: 1.4,
              roughness: 0.2,
            })
          );
          const beacon = new THREE.Mesh(box(0.012, hMeters * 0.72, 0.016), beaconMat);
          beacon.position.set(-0.236, 0, 0.422);
          deviceGroup.add(beacon);

          const edgesGeo = geo(
            `edges:${hKey}`,
            () => new THREE.EdgesGeometry(new THREE.BoxGeometry(0.515, hMeters + 0.01, 0.86))
          );
          const edgeMat = trackMat(
            new THREE.LineBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0 })
          );
          const selectionFrame = new THREE.LineSegments(edgesGeo, edgeMat);
          selectionFrame.visible = false;
          deviceGroup.add(selectionFrame);

          rackGroup.add(deviceGroup);
          visuals.set(asset.id, { asset, beaconMat, faceMat, selectionFrame, rackId: rackDef.id });
        });

      scene.add(rackGroup);
    });

    // -------------------------------------------------------------
    // 4. Renderização sob demanda
    // -------------------------------------------------------------
    let alive = true;
    let running = false;
    let needsRender = true;
    let onScreen = true;
    let rafId = 0;
    let timerId = 0;
    let prevTs = performance.now();
    let orbitAngle = Math.atan2(camera.position.x, camera.position.z);

    const schedule = () => {
      if (isSoftwareGl) {
        timerId = window.setTimeout(() => {
          rafId = window.requestAnimationFrame(tick);
        }, 40);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const invalidateScene = () => {
      needsRender = true;
      if (!alive || running || !onScreen || document.hidden) return;
      running = true;
      prevTs = performance.now();
      schedule();
    };

    const tick = (nowTs: number) => {
      if (!alive) return;
      const dt = Math.min((nowTs - prevTs) / 1000, 0.08);
      prevTs = nowTs;
      const reduce = reducedRef.current;
      let animating = false;

      // Portas dos racks
      const targetDoorRot = doorsOpenRef.current ? -Math.PI * 0.58 : 0;
      const doorAlpha = reduce ? 1 : 1 - Math.exp(-8 * dt);
      doorPivots.forEach((pivot) => {
        const diff = targetDoorRot - pivot.rotation.y;
        if (Math.abs(diff) > 0.0005) {
          pivot.rotation.y += diff * doorAlpha;
          animating = true;
        } else if (diff !== 0) {
          pivot.rotation.y = targetDoorRot;
        }
      });
      if (animating) renderer.shadowMap.needsUpdate = true;

      controls.enabled = !tourActiveRef.current;
      controls.enableDamping = !reduce;

      if (tourActiveRef.current) {
        const stops = tourStopsRef.current.map((s) => fitShotToAspect(s, currentAspect));
        const target = tourTargetRef.current;
        const cur = tourProgressRef.current;
        const next = reduce ? target : cur + (target - cur) * (1 - Math.exp(-5 * dt));
        tourProgressRef.current = Math.abs(target - next) < 0.0008 ? target : next;
        if (tourProgressRef.current !== target) animating = true;
        const shot = sampleTour(stops, tourProgressRef.current);
        camera.position.set(...shot.pos);
        controls.target.set(...shot.target);
        camera.lookAt(controls.target);
        const nearest = Math.round(tourProgressRef.current);
        if (nearest !== tourIndexRef.current) {
          tourIndexRef.current = nearest;
          setTourIndex(nearest);
        }
        if (captionRef.current) {
          captionRef.current.style.opacity = String(
            reduce ? 1 : stopCaptionOpacity(tourProgressRef.current, nearest)
          );
        }
      } else if (orbitingRef.current && !reduce) {
        orbitAngle += dt * 0.24;
        const radius = 3.55 * Math.max(1, Math.min(1.2, 1.15 / currentAspect));
        camera.position.set(
          Math.sin(orbitAngle) * radius,
          1.78 + Math.sin(orbitAngle * 2) * 0.16,
          Math.cos(orbitAngle) * radius - 0.35
        );
        controls.target.set(0, 1.02, -0.35);
        controls.update();
        animating = true;
      } else if (cameraGoalRef.current.active) {
        const camAlpha = reduce ? 1 : 1 - Math.exp(-6.5 * dt);
        camera.position.lerp(cameraGoalRef.current.pos, camAlpha);
        controls.target.lerp(cameraGoalRef.current.target, camAlpha);
        if (
          camera.position.distanceTo(cameraGoalRef.current.pos) < 0.01 &&
          controls.target.distanceTo(cameraGoalRef.current.target) < 0.01
        ) {
          camera.position.copy(cameraGoalRef.current.pos);
          controls.target.copy(cameraGoalRef.current.target);
          cameraGoalRef.current.active = false;
        } else {
          animating = true;
        }
        controls.update();
      } else if (controls.update()) {
        // Inércia do arrastar ainda em andamento
        animating = true;
      }

      // Mantém a câmera dentro da sala, mesmo ao afastar com o mouse
      camera.position.x = THREE.MathUtils.clamp(camera.position.x, -ROOM_BOUNDS.x, ROOM_BOUNDS.x);
      camera.position.y = THREE.MathUtils.clamp(camera.position.y, ROOM_BOUNDS.yMin, ROOM_BOUNDS.yMax);
      camera.position.z = THREE.MathUtils.clamp(camera.position.z, -ROOM_BOUNDS.z, ROOM_BOUNDS.z);

      if (needsRender || animating) {
        renderer.render(scene, camera);
        needsRender = false;
      }

      if (animating && onScreen && !document.hidden) {
        schedule();
      } else {
        running = false;
      }
    };

    controls.addEventListener('start', () => {
      cameraGoalRef.current.active = false;
      if (orbitingRef.current) setOrbiting(false);
    });
    controls.addEventListener('change', invalidateScene);

    sceneApiRef.current = {
      invalidate: invalidateScene,
      visuals,
      aspect: () => currentAspect,
    };

    // -------------------------------------------------------------
    // 5. Clique e passagem do mouse sobre os equipamentos
    // -------------------------------------------------------------
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let hoverFrame = 0;
    let lastHoverEvent: PointerEvent | null = null;

    const pick = (clientX: number, clientY: number): string | undefined => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      return hits[0]?.object?.userData?.assetId as string | undefined;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    // O teste de colisão roda no máximo uma vez por quadro
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      lastHoverEvent = e;
      if (hoverFrame) return;
      hoverFrame = window.requestAnimationFrame(() => {
        hoverFrame = 0;
        const ev = lastHoverEvent;
        if (!ev || ev.buttons !== 0) return;
        const hitId = pick(ev.clientX, ev.clientY);
        renderer.domElement.style.cursor = hitId ? 'pointer' : tourActiveRef.current ? 'ns-resize' : 'grab';
        setHoveredAssetId((prev) => (prev === (hitId ?? null) ? prev : (hitId ?? null)));
      });
    };
    const onPointerLeave = () => setHoveredAssetId(null);
    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moved > 6) return;
      const hitId = pick(e.clientX, e.clientY);
      if (hitId) focusAssetRef.current(hitId);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // -------------------------------------------------------------
    // 6. Tamanho, visibilidade e perda de contexto
    // -------------------------------------------------------------
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(entry.contentRect.width, 200);
      const h = Math.max(entry.contentRect.height, 200);
      currentAspect = aspectOf(w, h);
      camera.aspect = currentAspect;
      camera.fov = fovForAspect(currentAspect);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      invalidateScene();
    });
    resizeObserver.observe(container);

    // Fora da tela ou com a aba oculta, nada é desenhado
    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        onScreen = entries.some((en) => en.isIntersecting);
        if (onScreen) invalidateScene();
      },
      { threshold: 0.01 }
    );
    visibilityObserver.observe(container);
    const onVisibility = () => {
      if (!document.hidden) invalidateScene();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('Contexto WebGL pausado temporariamente. Recarregue se persistir.');
    };
    const onContextRestored = () => {
      setWebglError(null);
      renderer.shadowMap.needsUpdate = true;
      invalidateScene();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    invalidateScene();

    return () => {
      alive = false;
      sceneApiRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.cancelAnimationFrame(hoverFrame);
      window.clearTimeout(timerId);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      envTarget.dispose();
      disposables.geometries.forEach((g) => g.dispose());
      disposables.materials.forEach((m) => m.dispose());
      disposables.textures.forEach((t) => t.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [positionedRacks, rackAssets, clientNamesById]);

  const currentStop: TourStop | undefined = tourActive ? tourStops[tourIndex] : undefined;
  const spotlightAssetId = focusedAssetId ?? currentStop?.assetId ?? null;
  const spotlightRackId = spotlightAssetId ? null : (currentStop?.rackId ?? null);

  // Cores, destaque e esmaecimento: só atualiza materiais, sem recriar a cena
  useEffect(() => {
    const api = sceneApiRef.current;
    if (!api) return;
    const dimFace = 0.3;
    api.visuals.forEach((vis, id) => {
      const outage = simulateOutage && impactedAssetIds.has(id);
      const hex = statusHexFor(vis.asset, outage);
      const isSelected = id === selectedAssetId;
      const isSpot = spotlightAssetId === id;
      const inSpotRack = spotlightRackId !== null && vis.rackId === spotlightRackId;
      const dimmed =
        (spotlightAssetId !== null && !isSpot && !outage) ||
        (spotlightRackId !== null && !inSpotRack);

      vis.beaconMat.color.set(hex);
      vis.beaconMat.emissive.set(hex);
      vis.beaconMat.emissiveIntensity = dimmed
        ? 0.35
        : isSelected || outage || vis.asset.status === 'incident'
          ? 2.4
          : 1.4;
      vis.faceMat.color.setScalar(dimmed ? dimFace : 1);
      const frameMat = vis.selectionFrame.material as THREE.LineBasicMaterial;
      const showFrame = isSelected || isSpot;
      vis.selectionFrame.visible = showFrame;
      frameMat.opacity = showFrame ? 0.95 : 0;
    });
    api.invalidate();
  }, [selectedAssetId, simulateOutage, impactedAssetIds, spotlightAssetId, spotlightRackId, positionedRacks, rackAssets, clientNamesById]);

  const hoveredAsset = useMemo(
    () => visibleRackAssets.find((a) => a.id === hoveredAssetId) ?? null,
    [visibleRackAssets, hoveredAssetId]
  );
  const focusedAsset = useMemo(
    () => visibleRackAssets.find((a) => a.id === focusedAssetId) ?? null,
    [visibleRackAssets, focusedAssetId]
  );
  const focusedRack = focusedAsset
    ? positionedRacks.find((p) => p.rack.id === focusedAsset.rackId)?.rack
    : undefined;
  const focusedWarrantyDays = focusedAsset ? daysUntil(focusedAsset.warrantyUntil, new Date()) : null;

  const nextAlertAsset = () => {
    if (alertAssets.length === 0) return;
    const idx = alertAssets.findIndex((a) => a.id === focusedAssetId);
    focusAsset(alertAssets[(idx + 1) % alertAssets.length].id);
  };

  const cameraButtons: Array<{ id: CameraPresetId; label: string }> = [
    { id: 'coldAisle', label: 'Corredor frio' },
    ...(reducedMotion ? [] : [{ id: 'orbit360', label: 'Giro 360°' }]),
    { id: 'overview', label: 'Vista geral' },
  ];
  const rackPresetActive = !orbiting && !focusedAsset && positionedRacks.some((p) => p.rack.id === preset);

  const statusTextClass = (status: Asset['status']) =>
    status === 'incident'
      ? 'text-red-400'
      : status === 'maintenance'
        ? 'text-amber-400'
        : 'text-emerald-400';

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="relative w-full h-[460px] sm:h-[560px] lg:h-[600px] rounded-2xl overflow-hidden border border-cyan-500/30 bg-[#040c1e] shadow-xl select-none outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
    >
      <div
        ref={mountRef}
        className="w-full h-full"
        style={{ touchAction: tourActive ? 'none' : undefined }}
      />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/95 p-6 text-center">
          <div className="max-w-sm space-y-2">
            <Server className="w-8 h-8 text-cyan-400 mx-auto" />
            <p className="text-sm font-semibold text-white">{webglError}</p>
            <p className="text-xs text-slate-400">
              Utilize a aba Racks para gerenciar todos os slots 42U.
            </p>
          </div>
        </div>
      )}

      {/* Identificação da sala e dica de uso */}
      <div className="pointer-events-none absolute top-3 left-3 right-36 sm:right-auto flex flex-col gap-1.5">
        <div className="inline-flex max-w-full items-center gap-2 self-start rounded-lg border border-cyan-500/40 bg-[#061229]/95 px-3 py-1.5 text-xs shadow-lg">
          <Camera className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="font-semibold text-white truncate">Sala do datacenter · 3D</span>
          <span className="text-slate-400 hidden md:inline">
            {tourActive
              ? '· Role ou use as setas para avançar · Esc sai do tour'
              : '· Arraste para girar · Role para aproximar · Clique em um equipamento'}
          </span>
        </div>

        {hoveredAsset && !focusedAsset && !tourActive && (
          <div className="hidden sm:inline-flex items-center gap-2.5 self-start rounded-lg border border-sky-400/50 bg-[#071530]/95 px-3 py-1.5 text-xs text-slate-100 shadow-lg">
            <span className="font-mono font-bold text-cyan-300">{hoveredAsset.tag}</span>
            <span className="font-medium truncate max-w-[220px]">{hoveredAsset.name}</span>
            <span className="text-slate-400">
              {hoveredAsset.rackId} · U{hoveredAsset.uPosition} ({ASSET_TYPE_LABELS[hoveredAsset.type]})
            </span>
            <span className={`font-semibold ${statusTextClass(hoveredAsset.status)}`}>
              {ASSET_STATUS_LABELS[hoveredAsset.status]}
            </span>
          </div>
        )}
      </div>

      {/* Mostrar/ocultar barra */}
      <button
        type="button"
        onClick={() => setControlsOpen((v) => !v)}
        className="absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#061229]/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-cyan-400/60 hover:text-cyan-300"
        title="Mostrar ou ocultar controles (atalho: H)"
        aria-expanded={controlsOpen}
      >
        {controlsOpen ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        <span className="hidden sm:inline">{controlsOpen ? 'Ocultar barra (H)' : 'Controles (H)'}</span>
        <span className="sm:hidden">{controlsOpen ? 'Ocultar' : 'Controles'}</span>
      </button>

      {/* Ficha rápida do equipamento em foco */}
      {focusedAsset && !tourActive && (
        <div
          className="absolute left-3 right-3 bottom-3 sm:bottom-auto sm:top-14 sm:left-auto sm:w-80 rounded-xl border border-cyan-400/50 bg-[#061229]/95 p-3.5 text-xs text-slate-200 shadow-2xl"
          role="dialog"
          aria-label={`Equipamento ${focusedAsset.tag}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-mono text-[11px] font-bold text-cyan-300">
                {focusedAsset.tag} · {focusedRack?.code ?? focusedAsset.rackId} U{focusedAsset.uPosition}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-white leading-snug">{focusedAsset.name}</p>
            </div>
            <button
              type="button"
              onClick={leaveFocus}
              className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              aria-label="Voltar para a sala"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5">
            <div>
              <dt className="text-slate-400">Status</dt>
              <dd className={`font-semibold ${statusTextClass(focusedAsset.status)}`}>
                {ASSET_STATUS_LABELS[focusedAsset.status]}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Criticidade</dt>
              <dd className="font-semibold">{ASSET_CRITICALITY_LABELS[focusedAsset.criticality]}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Tipo</dt>
              <dd className="font-semibold">{ASSET_TYPE_LABELS[focusedAsset.type]}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Cliente</dt>
              <dd className="font-semibold truncate">
                {focusedAsset.clientId ? clientNamesById[focusedAsset.clientId] ?? '—' : 'Infraestrutura própria'}
              </dd>
            </div>
            {(typeof focusedAsset.cpuPct === 'number' || typeof focusedAsset.tempC === 'number') && (
              <div>
                <dt className="text-slate-400">CPU · Temp.</dt>
                <dd className="font-mono font-semibold">
                  {focusedAsset.cpuPct ?? '—'}% · {focusedAsset.tempC ?? '—'}°C
                </dd>
              </div>
            )}
            <div>
              <dt className="text-slate-400">Garantia</dt>
              <dd
                className={`font-semibold ${
                  focusedWarrantyDays === null
                    ? 'text-slate-400'
                    : focusedWarrantyDays < 0
                      ? 'text-red-400'
                      : focusedWarrantyDays <= 90
                        ? 'text-amber-400'
                        : ''
                }`}
              >
                {focusedWarrantyDays === null
                  ? 'Não informada'
                  : focusedWarrantyDays < 0
                    ? 'Vencida'
                    : `${focusedWarrantyDays} dias`}
              </dd>
            </div>
          </dl>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={leaveFocus}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b1f42] px-2.5 py-1.5 font-semibold text-slate-200 hover:border-cyan-400/60"
            >
              <Crosshair className="w-3.5 h-3.5" />
              Voltar para a sala
            </button>
            {alertAssets.length > 0 && (
              <button
                type="button"
                onClick={nextAlertAsset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-950/60 px-2.5 py-1.5 font-semibold text-amber-200 hover:border-amber-400"
              >
                <Siren className="w-3.5 h-3.5" />
                Próximo alerta ({alertAssets.length})
              </button>
            )}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">A ficha completa está no painel ao lado.</p>
        </div>
      )}

      {/* Legenda do tour guiado */}
      {tourActive && currentStop && (
        <div
          ref={captionRef}
          className={`pointer-events-none absolute left-3 right-3 top-14 sm:left-4 sm:right-auto sm:top-auto sm:bottom-[132px] sm:w-[360px] rounded-xl border bg-[#061229]/95 p-3.5 shadow-2xl ${TONE_STYLES[currentStop.tone]}`}
          aria-live="polite"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider">{currentStop.kicker}</p>
          <p className="mt-1 text-base font-semibold leading-snug text-white">{currentStop.title}</p>
          <ul className="mt-1.5 space-y-0.5 text-xs text-slate-300">
            {currentStop.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Barra do tour: anterior, progresso, próximo */}
      {tourActive && (
        <div className="absolute bottom-3 left-3 right-3 flex items-center gap-2 rounded-xl border border-cyan-500/35 bg-[#061229]/95 px-2.5 py-2 shadow-2xl">
          <button
            type="button"
            onClick={() => goToStop(Math.round(tourTargetRef.current) - 1)}
            disabled={tourIndex <= 0}
            className="rounded-lg border border-slate-700 bg-[#0b1f42] p-1.5 text-slate-200 hover:border-cyan-400/60 disabled:opacity-40"
            aria-label="Parada anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex flex-1 items-center justify-center gap-1 overflow-x-auto" role="tablist" aria-label="Paradas do tour">
            {tourStops.map((stop, i) => (
              <button
                key={stop.id}
                type="button"
                role="tab"
                aria-selected={i === tourIndex}
                aria-label={`${i + 1}. ${stop.kicker}`}
                title={stop.kicker}
                onClick={() => goToStop(i)}
                className={`h-2 shrink-0 rounded-full transition-all ${
                  i === tourIndex
                    ? 'w-6 bg-cyan-400'
                    : stop.tone === 'alert'
                      ? 'w-2 bg-red-400/70 hover:bg-red-300'
                      : stop.tone === 'warn'
                        ? 'w-2 bg-amber-400/70 hover:bg-amber-300'
                        : 'w-2 bg-slate-500 hover:bg-slate-300'
                }`}
              />
            ))}
          </div>
          <span className="hidden sm:inline font-mono text-[11px] text-slate-400">
            {tourIndex + 1}/{tourStops.length}
          </span>
          <button
            type="button"
            onClick={() => goToStop(Math.round(tourTargetRef.current) + 1)}
            disabled={tourIndex >= tourStops.length - 1}
            className="rounded-lg border border-slate-700 bg-[#0b1f42] p-1.5 text-slate-200 hover:border-cyan-400/60 disabled:opacity-40"
            aria-label="Próxima parada"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={exitTour}
            className="rounded-lg border border-slate-700 bg-[#0b1f42] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-cyan-400/60"
          >
            Sair do tour
          </button>
        </div>
      )}

      {/* Barra de controles */}
      {controlsOpen && !tourActive && (
        <div className={`absolute bottom-3 left-3 right-3 ${focusedAsset ? 'hidden sm:flex' : 'flex'} flex-col gap-2 rounded-xl border border-cyan-500/35 bg-[#061229]/95 px-2.5 py-2 shadow-2xl sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-3 sm:py-2.5`}>
          <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 sm:flex-wrap sm:overflow-visible">
            <button
              type="button"
              onClick={startTour}
              disabled={positionedRacks.length === 0}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 shadow-sm hover:bg-cyan-400 disabled:opacity-50 whitespace-nowrap"
            >
              <Route className="w-3.5 h-3.5" />
              Tour guiado
            </button>
            {cameraButtons.map((btn) => {
              const active =
                btn.id === 'orbit360' ? orbiting : !orbiting && !focusedAsset && preset === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => applyCameraPreset(btn.id)}
                  aria-pressed={active}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-cyan-950 text-cyan-200 border border-cyan-400/70'
                      : 'bg-[#0b1f42] text-slate-200 border border-slate-700/80 hover:border-cyan-400/60 hover:text-cyan-200'
                  }`}
                >
                  {btn.id === 'orbit360' && <RotateCw className="w-3 h-3" />}
                  {btn.label}
                </button>
              );
            })}
            {positionedRacks.length > 0 && (
              <label className="relative shrink-0">
                <span className="sr-only">Ir para um rack</span>
                <select
                  value={rackPresetActive ? preset : ''}
                  onChange={(e) => e.target.value && applyCameraPreset(e.target.value)}
                  className={`appearance-none rounded-lg border py-1.5 pl-2.5 pr-7 text-xs font-semibold ${
                    rackPresetActive
                      ? 'border-cyan-400/70 bg-cyan-950 text-cyan-200'
                      : 'border-slate-700/80 bg-[#0b1f42] text-slate-200 hover:border-cyan-400/60'
                  }`}
                >
                  <option value="">Ir para rack…</option>
                  {positionedRacks.map(({ rack }) => (
                    <option key={rack.id} value={rack.id}>
                      {rack.code}
                    </option>
                  ))}
                </select>
                <ChevronRight className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 rotate-90 text-slate-400" />
              </label>
            )}
          </div>

          <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 sm:flex-wrap sm:overflow-visible">
            {alertAssets.length > 0 && (
              <button
                type="button"
                onClick={nextAlertAsset}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-950/60 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:border-amber-400 whitespace-nowrap"
              >
                <Siren className="w-3.5 h-3.5" />
                Alertas ({alertAssets.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setDoorsOpen((v) => !v)}
              aria-pressed={doorsOpen}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                doorsOpen
                  ? 'border-cyan-400/60 bg-cyan-950/80 text-cyan-300'
                  : 'border-slate-700 bg-[#0b1f42] text-slate-300 hover:border-slate-500'
              }`}
            >
              <DoorOpen className="w-3.5 h-3.5" />
              {doorsOpen ? 'Fechar portas' : 'Abrir portas'}
            </button>
            <button
              type="button"
              onClick={onToggleSimulateOutage}
              aria-pressed={simulateOutage}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                simulateOutage
                  ? 'border-red-500/70 bg-red-950/90 text-red-300'
                  : 'border-slate-700 bg-[#0b1f42] text-slate-300 hover:border-red-400/60'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              {simulateOutage ? 'Simulação de queda ativa' : 'Simular queda'}
            </button>
            <button
              type="button"
              onClick={() => setReducedMotion(!reducedMotion)}
              aria-pressed={reducedMotion}
              title={
                systemReducedMotion
                  ? 'Seu sistema pede menos movimento'
                  : 'Desliga animações de câmera e portas'
              }
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                reducedMotion
                  ? 'border-violet-400/60 bg-violet-950/80 text-violet-200'
                  : 'border-slate-700 bg-[#0b1f42] text-slate-300 hover:border-violet-400/60'
              }`}
            >
              <Accessibility className="w-3.5 h-3.5" />
              {reducedMotion ? 'Movimento reduzido' : 'Reduzir movimento'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
