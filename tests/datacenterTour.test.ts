import { describe, expect, it } from 'vitest';
import type { Asset, DatacenterRack } from '../src/types/itsm';
import {
  ROOM_BOUNDS,
  buildTourStops,
  coldAisleShot,
  fitShotToAspect,
  fovForAspect,
  layoutRacks,
  sampleTour,
  stopCaptionOpacity,
} from '../src/components/cmdb/datacenterTour';

const NOW = new Date(2026, 11, 17, 10);

const rack = (id: string, p: Partial<DatacenterRack> = {}): DatacenterRack => ({
  id,
  code: id.toUpperCase(),
  name: `Rack ${id}`,
  clientId: null,
  datacenterLocation: 'SP',
  zone: 'A',
  totalU: 42,
  powerCapacityKw: 10,
  accentHex: '#22d3ee',
  ...p,
});

const asset = (id: string, p: Partial<Asset> = {}): Asset =>
  ({
    id, tag: id.toUpperCase(), name: `Ativo ${id}`, type: 'server', status: 'production', criticality: 'tier2',
    ownerGroupId: 'g', custodianName: 'Ana', location: 'SP', ipOrEndpoint: '10.0.0.1', osOrVersion: 'Linux',
    dependsOnIds: [], costMonthlyBrl: 0, warrantyUntil: '2028-01-01', notes: '',
    rackId: 'r1', uPosition: 1, uHeight: 2, powerWatts: 500, ...p,
  }) as Asset;

describe('tour guiado da sala 3D', () => {
  const racks = layoutRacks([rack('r1', { clientId: 'c1' }), rack('r2')]);
  const assets = [
    asset('a1'),
    asset('a2', { status: 'incident', uPosition: 10, criticality: 'tier1' }),
    asset('a3', { status: 'maintenance', rackId: 'r2', warrantyUntil: '2027-01-10' }),
  ];
  const stops = buildTourStops(racks, assets, { c1: 'NexaPay' }, NOW);

  it('passa por entrada, corredor, cada rack, ativos com alerta e resumo', () => {
    expect(stops.map((s) => s.id)).toEqual([
      'entrada', 'corredor', 'rack-r1', 'rack-r2', 'ativo-a2', 'ativo-a3', 'resumo',
    ]);
  });

  it('usa dados reais: ocupação, cliente, alertas e garantias', () => {
    const r1 = stops.find((s) => s.id === 'rack-r1')!;
    expect(r1.kicker).toContain('NexaPay');
    expect(r1.title).toBe('4 de 42U ocupados (10%)');
    expect(r1.tone).toBe('alert');
    const corredor = stops.find((s) => s.id === 'corredor')!;
    expect(corredor.lines[0]).toBe('1 com incidente · 1 em manutenção');
    expect(corredor.lines[1]).toBe('1 com garantia vencendo em até 90 dias');
    expect(stops.find((s) => s.id === 'rack-r2')!.tone).toBe('warn');
  });

  it('interpola a câmera entre paradas e para exatamente em cada uma', () => {
    expect(sampleTour(stops, 0).pos).toEqual(stops[0].pos);
    expect(sampleTour(stops, 3).pos).toEqual(stops[3].pos);
    expect(sampleTour(stops, 99).pos).toEqual(stops[stops.length - 1].pos);
    const mid = sampleTour(stops, 0.5).pos;
    expect(mid[0]).toBeCloseTo((stops[0].pos[0] + stops[1].pos[0]) / 2);
  });

  it('mostra a legenda só perto da parada', () => {
    expect(stopCaptionOpacity(2, 2)).toBe(1);
    expect(stopCaptionOpacity(2.5, 2)).toBe(0);
    expect(stopCaptionOpacity(2.3, 2)).toBeGreaterThan(0);
  });
});

describe('enquadramento em telas estreitas', () => {
  it('não mexe em telas largas', () => {
    const shot = coldAisleShot(5);
    expect(fitShotToAspect(shot, 16 / 9)).toEqual(shot);
    expect(fovForAspect(16 / 9)).toBe(50);
  });

  it('afasta a câmera no celular sem atravessar as paredes', () => {
    const shot = coldAisleShot(5);
    const fitted = fitShotToAspect(shot, 390 / 600);
    expect(fitted.pos[2]).toBeGreaterThan(shot.pos[2]);
    expect(fitted.pos[2]).toBeLessThanOrEqual(ROOM_BOUNDS.z + 1e-9);
    expect(Math.abs(fitted.pos[0])).toBeLessThanOrEqual(ROOM_BOUNDS.x);
    expect(fovForAspect(390 / 600)).toBeGreaterThan(50);
  });
});
