import { describe, expect, it } from 'vitest';
import type { Asset } from '../src/types/itsm';
import {
  applyAssetHistory,
  assetsToCsv,
  computeDepreciation,
  getLifecycleStage,
  getWarrantyStatus,
  importRowToAssetFields,
  mapCsvToImportRows,
  parseCsv,
  parseDateBr,
} from '../src/utils/assetLifecycle';

const NOW = new Date(2026, 11, 17, 10).getTime();
const base = (p: Partial<Asset> = {}): Asset =>
  ({
    id: 'a1', tag: 'SRV-01', name: 'Servidor', type: 'server', status: 'production', criticality: 'tier1',
    ownerGroupId: 'g', custodianName: 'Ana', location: 'SP', ipOrEndpoint: '10.0.0.1', osOrVersion: 'Linux',
    dependsOnIds: [], costMonthlyBrl: 100, warrantyUntil: '2027-12-31', notes: '', ...p,
  }) as Asset;

describe('ciclo de vida e garantia', () => {
  it('deriva o ciclo de vida do status quando ausente', () => {
    expect(getLifecycleStage(base())).toBe('in_use');
    expect(getLifecycleStage(base({ status: 'decommissioned' }))).toBe('disposed');
    expect(getLifecycleStage(base({ lifecycleStage: 'in_stock' }))).toBe('in_stock');
  });

  it('classifica a garantia por faixa de dias', () => {
    expect(getWarrantyStatus(base({ warrantyUntil: '2026-12-10' }), NOW).state).toBe('expired');
    expect(getWarrantyStatus(base({ warrantyUntil: '2027-01-10' }), NOW)).toEqual({ state: 'd30', daysLeft: 24 });
    expect(getWarrantyStatus(base({ warrantyUntil: '2027-02-10' }), NOW).state).toBe('d60');
    expect(getWarrantyStatus(base({ warrantyUntil: '2027-03-15' }), NOW).state).toBe('d90');
    expect(getWarrantyStatus(base({ warrantyUntil: '2028-01-01' }), NOW).state).toBe('ok');
    expect(getWarrantyStatus(base({ warrantyUntil: '' }), NOW).state).toBe('unknown');
  });

  it('calcula depreciação linear', () => {
    const d = computeDepreciation(base({ acquisitionCostBrl: 60000, purchaseDate: '2025-12-17', usefulLifeMonths: 60 }), NOW);
    expect(d).toMatchObject({ monthsElapsed: 12, depreciatedPct: 20, bookValue: 48000 });
    expect(computeDepreciation(base({ acquisitionCostBrl: 1000, purchaseDate: '2010-01-01' }), NOW)?.bookValue).toBe(0);
    expect(computeDepreciation(base(), NOW)).toBeNull();
  });
});

describe('histórico de alterações', () => {
  it('registra criação, alterações e ignora histórico enviado pelo navegador', () => {
    const actor = { id: 'u1', name: 'Ana' };
    const created = applyAssetHistory([], [base()], actor, '2026-12-17T10:00:00.000Z');
    expect(created.assets[0].history?.[0]).toMatchObject({ action: 'created', actorName: 'Ana' });

    const prev = created.assets;
    const forged = { ...prev[0], location: 'RJ', history: [] };
    const updated = applyAssetHistory(prev, [forged], actor, '2026-12-17T11:00:00.000Z');
    const h = updated.assets[0].history!;
    expect(h).toHaveLength(2);
    expect(h[0].changes).toEqual([{ field: 'location', label: 'Local', from: 'SP', to: 'RJ' }]);
    expect(updated.changedIds).toEqual(['a1']);

    const unchanged = applyAssetHistory(updated.assets, updated.assets, actor);
    expect(unchanged.changedIds).toEqual([]);
  });

  it('marca ativos importados', () => {
    const r = applyAssetHistory([], [base({ id: 'ast-imp-1-0' })], { id: null, name: 'x' });
    expect(r.assets[0].history?.[0].action).toBe('imported');
  });
});

describe('planilha', () => {
  it('exporta e reimporta com ponto e vírgula, aspas e datas brasileiras', () => {
    const csv = assetsToCsv([base({ name: 'Servidor "A"; principal', acquisitionCostBrl: 1234.5 })], {
      clientName: () => 'Cliente X', typeLabel: () => 'Servidor', statusLabel: () => 'Em Produção', criticalityLabel: () => 'Tier 1',
    });
    expect(csv.startsWith('\uFEFFTag;Nome;')).toBe(true);
    const parsed = parseCsv(csv);
    const { rows } = mapCsvToImportRows(parsed);
    expect(rows[0].errors).toEqual([]);
    expect(rows[0].values['name']).toBe('Servidor "A"; principal');
    const fields = importRowToAssetFields(rows[0].values, () => 'cli-x');
    expect(fields).toMatchObject({ tag: 'SRV-01', type: 'server', clientId: 'cli-x', acquisitionCostBrl: 1234.5, warrantyUntil: '2027-12-31' });
  });

  it('valida linhas e aceita cabeçalhos alternativos', () => {
    const { rows, unknownHeaders } = mapCsvToImportRows(parseCsv('patrimonio,descricao,compra,extra\nNB-1,Notebook,31/02/2026x,1\n,Sem tag,01/03/2026,2'));
    expect(unknownHeaders).toEqual(['extra']);
    expect(rows[0].errors).toContain('Data inválida em Data de compra');
    expect(rows[1].errors).toContain('Tag obrigatória');
    expect(parseDateBr('5/3/2026')).toBe('2026-03-05');
  });
});

describe('avisos de garantia', () => {
  it('gera um aviso por vencimento e não repete', async () => {
    const { buildWarrantyNotifications } = await import('../src/utils/assetLifecycle');
    const assets = [
      base({ id: 'a', warrantyUntil: '2027-01-05' }),
      base({ id: 'b', warrantyUntil: '2026-12-14' }),
      base({ id: 'c', warrantyUntil: '2026-10-01' }),
      base({ id: 'd', warrantyUntil: '2027-01-05', lifecycleStage: 'disposed' }),
    ];
    const first = buildWarrantyNotifications(assets, new Set(), NOW);
    expect(first.map((n) => n.entityId)).toEqual(['a', 'b']);
    expect(first[1].severity).toBe('critical');
    expect(buildWarrantyNotifications(assets, new Set(first.map((n) => n.id)), NOW)).toEqual([]);
  });
});

describe('importação: rótulos exportados', () => {
  it('aceita os rótulos longos de tipo e status gerados pela exportação', async () => {
    const { mapCsvToImportRows, parseCsv, importRowToAssetFields } = await import('../src/utils/assetLifecycle');
    const csv = 'Tag;Nome;Tipo;Status;Ciclo de vida;Criticidade\nNB-1;Note;Notebook Corporativo;Em Manutenção;Reparo;Tier 1 · Missão Crítica\nAP-1;AP;Access Point Wi-Fi;Com Incidente;Em uso;Tier 2 · Essencial\nX-1;X;Torradeira;Em Produção;Em uso;Tier 3';
    const { rows } = mapCsvToImportRows(parseCsv(csv));
    expect(rows[0].errors).toEqual([]);
    const f0 = importRowToAssetFields(rows[0].values, () => null);
    expect(f0).toMatchObject({ type: 'notebook', status: 'maintenance', lifecycleStage: 'in_repair', criticality: 'tier1' });
    const f1 = importRowToAssetFields(rows[1].values, () => null);
    expect(f1).toMatchObject({ type: 'access_point', status: 'incident', criticality: 'tier2' });
    expect(rows[2].errors[0]).toContain('Tipo');
  });
});
