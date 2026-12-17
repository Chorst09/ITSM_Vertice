import type {
  Asset,
  AssetHistoryChange,
  AssetHistoryEntry,
  AssetLifecycleStage,
  AssetType,
} from '../types/itsm';

// ---------------------------------------------------------------------------
// Ciclo de vida
// ---------------------------------------------------------------------------

export const LIFECYCLE_STAGES: AssetLifecycleStage[] = [
  'ordered',
  'in_stock',
  'in_use',
  'in_repair',
  'returned',
  'disposed',
];

export const LIFECYCLE_LABELS: Record<AssetLifecycleStage, string> = {
  ordered: 'Comprado (aguardando entrega)',
  in_stock: 'Em estoque',
  in_use: 'Em uso',
  in_repair: 'Em reparo',
  returned: 'Devolvido',
  disposed: 'Descartado',
};

export const LIFECYCLE_SHORT_LABELS: Record<AssetLifecycleStage, string> = {
  ordered: 'Comprado',
  in_stock: 'Estoque',
  in_use: 'Em uso',
  in_repair: 'Reparo',
  returned: 'Devolvido',
  disposed: 'Descartado',
};

export function getLifecycleStage(asset: Pick<Asset, 'lifecycleStage' | 'status'>): AssetLifecycleStage {
  if (asset.lifecycleStage) return asset.lifecycleStage;
  return asset.status === 'decommissioned' ? 'disposed' : 'in_use';
}

// ---------------------------------------------------------------------------
// Garantia
// ---------------------------------------------------------------------------

export type WarrantyState = 'expired' | 'd30' | 'd60' | 'd90' | 'ok' | 'unknown';

export const WARRANTY_LABELS: Record<WarrantyState, string> = {
  expired: 'Garantia vencida',
  d30: 'Vence em até 30 dias',
  d60: 'Vence em 31 a 60 dias',
  d90: 'Vence em 61 a 90 dias',
  ok: 'Garantia em dia',
  unknown: 'Sem garantia informada',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Interpreta "AAAA-MM-DD" como data local (evita o deslocamento de fuso do UTC). */
export function parseLocalDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

export function getWarrantyStatus(
  asset: Pick<Asset, 'warrantyUntil'>,
  nowMs: number = Date.now()
): { state: WarrantyState; daysLeft: number | null } {
  const until = parseLocalDate(asset.warrantyUntil);
  if (!until) return { state: 'unknown', daysLeft: null };
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const daysLeft = Math.round((until.getTime() - today.getTime()) / DAY_MS);
  if (daysLeft < 0) return { state: 'expired', daysLeft };
  if (daysLeft <= 30) return { state: 'd30', daysLeft };
  if (daysLeft <= 60) return { state: 'd60', daysLeft };
  if (daysLeft <= 90) return { state: 'd90', daysLeft };
  return { state: 'ok', daysLeft };
}

/** Ativos que entram nos alertas de garantia (descartados ficam de fora). */
export function isWarrantyRelevant(asset: Asset): boolean {
  const stage = getLifecycleStage(asset);
  return stage !== 'disposed' && stage !== 'returned' && asset.type !== 'software' && asset.type !== 'cloud';
}

// ---------------------------------------------------------------------------
// Depreciação linear
// ---------------------------------------------------------------------------

export const DEFAULT_USEFUL_LIFE_MONTHS: Partial<Record<AssetType, number>> = {
  notebook: 36,
  tablet: 36,
  desktop: 48,
  workstation: 48,
  monitor: 60,
  printer: 60,
  access_point: 60,
  switch: 60,
  firewall: 60,
  server: 60,
  storage: 60,
  network: 60,
};

export function getUsefulLifeMonths(asset: Pick<Asset, 'usefulLifeMonths' | 'type'>): number {
  return asset.usefulLifeMonths && asset.usefulLifeMonths > 0
    ? asset.usefulLifeMonths
    : DEFAULT_USEFUL_LIFE_MONTHS[asset.type] ?? 60;
}

export interface DepreciationResult {
  acquisitionCost: number;
  bookValue: number;
  depreciatedPct: number;
  monthsElapsed: number;
  usefulLifeMonths: number;
}

/** Depreciação linear mensal. Retorna null sem custo ou data de compra. */
export function computeDepreciation(
  asset: Pick<Asset, 'acquisitionCostBrl' | 'purchaseDate' | 'usefulLifeMonths' | 'type'>,
  nowMs: number = Date.now()
): DepreciationResult | null {
  const cost = asset.acquisitionCostBrl;
  const purchased = parseLocalDate(asset.purchaseDate ?? null);
  if (!cost || cost <= 0 || !purchased) return null;
  const now = new Date(nowMs);
  let months =
    (now.getFullYear() - purchased.getFullYear()) * 12 + (now.getMonth() - purchased.getMonth());
  if (now.getDate() < purchased.getDate()) months -= 1;
  months = Math.max(0, months);
  const life = getUsefulLifeMonths(asset);
  const ratio = Math.min(1, months / life);
  return {
    acquisitionCost: cost,
    bookValue: Math.round(cost * (1 - ratio) * 100) / 100,
    depreciatedPct: Math.round(ratio * 100),
    monthsElapsed: months,
    usefulLifeMonths: life,
  };
}

// ---------------------------------------------------------------------------
// Histórico de alterações (aplicado no servidor)
// ---------------------------------------------------------------------------

export const TRACKED_ASSET_FIELDS: Record<string, string> = {
  tag: 'Tag',
  name: 'Nome',
  type: 'Tipo',
  status: 'Status operacional',
  lifecycleStage: 'Ciclo de vida',
  criticality: 'Criticidade',
  clientId: 'Cliente',
  assignedUserId: 'Usuário responsável',
  custodianName: 'Custodiante',
  location: 'Local',
  rackId: 'Rack',
  uPosition: 'Posição no rack',
  ipOrEndpoint: 'IP / endereço',
  hostname: 'Hostname',
  osOrVersion: 'Sistema operacional',
  hardwareModel: 'Modelo',
  serialNumber: 'Número de série',
  warrantyUntil: 'Garantia até',
  purchaseDate: 'Data de compra',
  supplier: 'Fornecedor',
  invoiceNumber: 'Nota fiscal',
  acquisitionCostBrl: 'Valor de aquisição',
  usefulLifeMonths: 'Vida útil (meses)',
  costMonthlyBrl: 'Custo mensal',
};

const MAX_HISTORY_ENTRIES = 200;

function toHistoryValue(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

export function diffAssetFields(prev: Asset, next: Asset): AssetHistoryChange[] {
  const changes: AssetHistoryChange[] = [];
  for (const [field, label] of Object.entries(TRACKED_ASSET_FIELDS)) {
    // Ciclo de vida compara a etapa efetiva (ausente = "em uso").
    const from = field === 'lifecycleStage' ? getLifecycleStage(prev) : toHistoryValue((prev as unknown as Record<string, unknown>)[field]);
    const to = field === 'lifecycleStage' ? getLifecycleStage(next) : toHistoryValue((next as unknown as Record<string, unknown>)[field]);
    if (from !== to) changes.push({ field, label, from, to });
  }
  return changes;
}

/**
 * Registra no histórico de cada ativo o que mudou entre o estado anterior
 * (do servidor) e o novo. O histórico enviado pelo navegador é ignorado: só
 * o servidor escreve nele, então ele não pode ser apagado ou forjado.
 */
export function applyAssetHistory(
  prevAssets: Asset[],
  nextAssets: Asset[],
  actor: { id: string | null; name: string },
  nowIso: string = new Date().toISOString()
): { assets: Asset[]; changedIds: string[] } {
  const prevById = new Map(prevAssets.map((a) => [a.id, a]));
  const changedIds: string[] = [];
  let seq = 0;

  const assets = nextAssets.map((next) => {
    const prev = prevById.get(next.id);
    const serverHistory = prev?.history ?? [];
    let entry: AssetHistoryEntry | null = null;

    if (!prev) {
      entry = {
        id: `ah-${Date.parse(nowIso)}-${seq++}`,
        at: nowIso,
        actorId: actor.id,
        actorName: actor.name,
        action: /^ast-(imp|disc)-/.test(next.id) ? 'imported' : 'created',
        changes: [],
      };
    } else {
      const changes = diffAssetFields(prev, next);
      if (changes.length > 0) {
        entry = {
          id: `ah-${Date.parse(nowIso)}-${seq++}`,
          at: nowIso,
          actorId: actor.id,
          actorName: actor.name,
          action: 'updated',
          changes,
        };
      }
    }

    const history = entry ? [entry, ...serverHistory].slice(0, MAX_HISTORY_ENTRIES) : serverHistory;
    if (entry) changedIds.push(next.id);
    if (history.length === 0 && next.history === undefined) return next;
    if (next.history === history) return next;
    return { ...next, history };
  });

  return { assets, changedIds };
}

// ---------------------------------------------------------------------------
// Planilha (CSV compatível com Excel)
// ---------------------------------------------------------------------------

export interface AssetCsvColumn {
  key: string;
  header: string;
  aliases: string[];
}

export const ASSET_CSV_COLUMNS: AssetCsvColumn[] = [
  { key: 'tag', header: 'Tag', aliases: ['tag', 'patrimonio', 'patrimônio', 'etiqueta'] },
  { key: 'name', header: 'Nome', aliases: ['nome', 'name', 'descricao', 'descrição'] },
  { key: 'type', header: 'Tipo', aliases: ['tipo', 'type'] },
  { key: 'client', header: 'Cliente', aliases: ['cliente', 'client', 'empresa'] },
  { key: 'status', header: 'Status', aliases: ['status', 'status operacional'] },
  { key: 'lifecycleStage', header: 'Ciclo de vida', aliases: ['ciclo de vida', 'ciclo', 'lifecycle'] },
  { key: 'criticality', header: 'Criticidade', aliases: ['criticidade', 'criticality'] },
  { key: 'location', header: 'Local', aliases: ['local', 'localizacao', 'localização', 'location'] },
  { key: 'custodianName', header: 'Custodiante', aliases: ['custodiante', 'responsavel', 'responsável'] },
  { key: 'ipOrEndpoint', header: 'IP', aliases: ['ip', 'endereco', 'endereço', 'ip / endereço'] },
  { key: 'hostname', header: 'Hostname', aliases: ['hostname', 'host'] },
  { key: 'osOrVersion', header: 'Sistema operacional', aliases: ['sistema operacional', 'so', 'os'] },
  { key: 'hardwareModel', header: 'Modelo', aliases: ['modelo', 'model'] },
  { key: 'serialNumber', header: 'Número de série', aliases: ['numero de serie', 'número de série', 'serie', 'série', 'serial'] },
  { key: 'supplier', header: 'Fornecedor', aliases: ['fornecedor', 'supplier'] },
  { key: 'invoiceNumber', header: 'Nota fiscal', aliases: ['nota fiscal', 'nf', 'invoice'] },
  { key: 'purchaseDate', header: 'Data de compra', aliases: ['data de compra', 'compra', 'purchase date'] },
  { key: 'acquisitionCostBrl', header: 'Valor de aquisição', aliases: ['valor de aquisicao', 'valor de aquisição', 'valor', 'custo de aquisicao', 'custo de aquisição'] },
  { key: 'usefulLifeMonths', header: 'Vida útil (meses)', aliases: ['vida util (meses)', 'vida útil (meses)', 'vida util', 'vida útil'] },
  { key: 'warrantyUntil', header: 'Garantia até', aliases: ['garantia ate', 'garantia até', 'garantia', 'warranty'] },
  { key: 'costMonthlyBrl', header: 'Custo mensal', aliases: ['custo mensal', 'custo'] },
];

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function csvEscape(value: string): string {
  return /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function formatNumberBr(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  return String(value).replace('.', ',');
}

/** Gera CSV com ";" e BOM, que o Excel em português abre direto. */
export function assetsToCsv(
  assets: Asset[],
  lookup: { clientName: (id: string | null | undefined) => string; typeLabel: (t: AssetType) => string; statusLabel: (s: Asset['status']) => string; criticalityLabel: (c: Asset['criticality']) => string }
): string {
  const rows = assets.map((a) => {
    const values: Record<string, string> = {
      tag: a.tag,
      name: a.name,
      type: lookup.typeLabel(a.type),
      client: lookup.clientName(a.clientId),
      status: lookup.statusLabel(a.status),
      lifecycleStage: LIFECYCLE_SHORT_LABELS[getLifecycleStage(a)],
      criticality: lookup.criticalityLabel(a.criticality),
      location: a.location ?? '',
      custodianName: a.custodianName ?? '',
      ipOrEndpoint: a.ipOrEndpoint ?? '',
      hostname: a.hostname ?? '',
      osOrVersion: a.osOrVersion ?? '',
      hardwareModel: a.hardwareModel ?? '',
      serialNumber: a.serialNumber ?? '',
      supplier: a.supplier ?? '',
      invoiceNumber: a.invoiceNumber ?? '',
      purchaseDate: a.purchaseDate ?? '',
      acquisitionCostBrl: formatNumberBr(a.acquisitionCostBrl ?? null),
      usefulLifeMonths: a.usefulLifeMonths ? String(a.usefulLifeMonths) : '',
      warrantyUntil: a.warrantyUntil ?? '',
      costMonthlyBrl: formatNumberBr(a.costMonthlyBrl),
    };
    return ASSET_CSV_COLUMNS.map((c) => csvEscape(values[c.key] ?? '')).join(';');
  });
  return `\uFEFF${[ASSET_CSV_COLUMNS.map((c) => c.header).join(';'), ...rows].join('\r\n')}\r\n`;
}

/** Lê CSV separado por ";" ou ",", com aspas, e devolve linhas como objetos. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export interface AssetImportRow {
  line: number;
  values: Record<string, string>;
  errors: string[];
}

function parseNumberBr(value: string): number | null {
  const v = value.trim().replace(/[R$\s]/g, '');
  if (!v) return null;
  const normalized = v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : NaN;
}

/** Converte "DD/MM/AAAA" ou "AAAA-MM-DD" para "AAAA-MM-DD". */
export function parseDateBr(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return 'invalid';
}

export function mapCsvToImportRows(rows: string[][]): { rows: AssetImportRow[]; unknownHeaders: string[] } {
  if (rows.length === 0) return { rows: [], unknownHeaders: [] };
  const headers = rows[0].map(normalizeHeader);
  const keyByIndex: (string | null)[] = headers.map((h) => {
    const col = ASSET_CSV_COLUMNS.find((c) => c.aliases.map(normalizeHeader).includes(h) || normalizeHeader(c.header) === h);
    return col ? col.key : null;
  });
  const unknownHeaders = rows[0].filter((_, i) => keyByIndex[i] === null && rows[0][i].trim() !== '');

  const result = rows.slice(1).map((cells, idx) => {
    const values: Record<string, string> = {};
    keyByIndex.forEach((key, i) => {
      if (key) values[key] = (cells[i] ?? '').trim();
    });
    const errors: string[] = [];
    if (!values['tag']) errors.push('Tag obrigatória');
    if (!values['name']) errors.push('Nome obrigatório');
    if (values['type'] && !resolveAssetType(normalizeHeader(values['type']))) {
      errors.push(`Tipo "${values['type']}" desconhecido`);
    }
    if (values['lifecycleStage'] && !LIFECYCLE_ALIASES[normalizeHeader(values['lifecycleStage'])]) {
      errors.push(`Ciclo de vida "${values['lifecycleStage']}" desconhecido`);
    }
    for (const dateKey of ['purchaseDate', 'warrantyUntil']) {
      if (values[dateKey] && parseDateBr(values[dateKey]) === 'invalid') {
        errors.push(`Data inválida em ${ASSET_CSV_COLUMNS.find((c) => c.key === dateKey)?.header}`);
      }
    }
    for (const numKey of ['acquisitionCostBrl', 'costMonthlyBrl', 'usefulLifeMonths']) {
      if (values[numKey] && Number.isNaN(parseNumberBr(values[numKey]))) {
        errors.push(`Número inválido em ${ASSET_CSV_COLUMNS.find((c) => c.key === numKey)?.header}`);
      }
    }
    return { line: idx + 2, values, errors };
  });
  return { rows: result, unknownHeaders };
}

const TYPE_ALIASES: Record<string, AssetType> = {
  servidor: 'server', server: 'server',
  storage: 'storage', armazenamento: 'storage',
  switch: 'switch',
  firewall: 'firewall',
  'banco de dados': 'database', database: 'database', banco: 'database',
  cloud: 'cloud', nuvem: 'cloud',
  rede: 'network', network: 'network', roteador: 'network',
  'access point': 'access_point', 'ponto de acesso': 'access_point', ap: 'access_point', access_point: 'access_point',
  desktop: 'desktop', computador: 'desktop',
  notebook: 'notebook', laptop: 'notebook',
  tablet: 'tablet',
  monitor: 'monitor',
  impressora: 'printer', printer: 'printer',
  workstation: 'workstation', estacao: 'workstation',
  software: 'software', aplicacao: 'software', licenca: 'software',
  'servico em nuvem': 'cloud',
};

/** Aceita o nome curto ("notebook") ou o rótulo exportado ("Notebook Corporativo"). */
function resolveAssetType(normalized: string): AssetType | null {
  if (TYPE_ALIASES[normalized]) return TYPE_ALIASES[normalized];
  let best: string | null = null;
  for (const key of Object.keys(TYPE_ALIASES)) {
    if (!normalized.startsWith(key)) continue;
    const next = normalized[key.length];
    if (next !== undefined && !/[\s/(-]/.test(next)) continue;
    if (!best || key.length > best.length) best = key;
  }
  return best ? TYPE_ALIASES[best] : null;
}

const LIFECYCLE_ALIASES: Record<string, AssetLifecycleStage> = {
  comprado: 'ordered', pedido: 'ordered', ordered: 'ordered',
  estoque: 'in_stock', 'em estoque': 'in_stock', in_stock: 'in_stock',
  'em uso': 'in_use', uso: 'in_use', in_use: 'in_use',
  reparo: 'in_repair', 'em reparo': 'in_repair', in_repair: 'in_repair',
  devolvido: 'returned', returned: 'returned',
  descartado: 'disposed', descarte: 'disposed', disposed: 'disposed',
};

/** Converte uma linha validada da planilha em campos de ativo. */
export function importRowToAssetFields(
  values: Record<string, string>,
  resolveClientId: (name: string) => string | null
): Partial<Asset> {
  const fields: Partial<Asset> = {};
  const n = (k: string) => normalizeHeader(values[k] ?? '');
  if (values['tag']) fields.tag = values['tag'];
  if (values['name']) fields.name = values['name'];
  if (values['type']) fields.type = resolveAssetType(n('type')) ?? 'server';
  if (values['client']) fields.clientId = resolveClientId(values['client']);
  if (values['status']) {
    const st = n('status');
    fields.status = st.includes('manut') || st === 'maintenance'
      ? 'maintenance'
      : st.includes('incid')
        ? 'incident'
        : st.includes('desativ') || st.includes('descomission') || st.startsWith('decom')
          ? 'decommissioned'
          : 'production';
  }
  if (values['lifecycleStage']) fields.lifecycleStage = LIFECYCLE_ALIASES[n('lifecycleStage')];
  if (values['criticality']) {
    const c = n('criticality');
    fields.criticality = c.includes('1') || c.includes('critic') ? 'tier1' : c.includes('2') || c.includes('essencial') ? 'tier2' : 'tier3';
  }
  for (const k of ['location', 'custodianName', 'ipOrEndpoint', 'hostname', 'osOrVersion', 'hardwareModel', 'serialNumber', 'supplier', 'invoiceNumber'] as const) {
    if (values[k]) (fields as Record<string, unknown>)[k] = values[k];
  }
  if (values['purchaseDate']) fields.purchaseDate = parseDateBr(values['purchaseDate']);
  if (values['warrantyUntil']) fields.warrantyUntil = parseDateBr(values['warrantyUntil']) ?? '';
  if (values['acquisitionCostBrl']) fields.acquisitionCostBrl = parseNumberBr(values['acquisitionCostBrl']);
  if (values['costMonthlyBrl']) fields.costMonthlyBrl = parseNumberBr(values['costMonthlyBrl']) ?? 0;
  if (values['usefulLifeMonths']) fields.usefulLifeMonths = parseNumberBr(values['usefulLifeMonths']);
  return fields;
}

// ---------------------------------------------------------------------------
// Avisos automáticos de garantia
// ---------------------------------------------------------------------------

export interface WarrantyNotification {
  id: string;
  title: string;
  message: string;
  severity: 'warning' | 'critical';
  module: 'cmdb';
  entityId: string;
  createdAt: string;
  read: boolean;
}

/**
 * Avisos para garantias que vencem em até 30 dias ou venceram nos últimos
 * 7 dias. O id inclui a data da garantia, então cada vencimento gera no
 * máximo um aviso por faixa, mesmo que a verificação rode várias vezes.
 */
export function buildWarrantyNotifications(
  assets: Asset[],
  existingIds: Set<string>,
  nowMs: number = Date.now()
): WarrantyNotification[] {
  const out: WarrantyNotification[] = [];
  const createdAt = new Date(nowMs).toISOString();
  for (const asset of assets) {
    if (!isWarrantyRelevant(asset)) continue;
    const { state, daysLeft } = getWarrantyStatus(asset, nowMs);
    if (daysLeft === null) continue;
    const expiredRecently = state === 'expired' && daysLeft >= -7;
    if (state !== 'd30' && !expiredRecently) continue;
    const id = `notif-warranty-${asset.id}-${asset.warrantyUntil}-${expiredRecently ? 'expired' : 'd30'}`;
    if (existingIds.has(id)) continue;
    out.push({
      id,
      title: expiredRecently ? `Garantia vencida: ${asset.tag}` : `Garantia vence em ${daysLeft} dia(s): ${asset.tag}`,
      message: expiredRecently
        ? `A garantia de ${asset.name} venceu em ${asset.warrantyUntil.split('-').reverse().join('/')}.`
        : `A garantia de ${asset.name} vence em ${asset.warrantyUntil.split('-').reverse().join('/')}. Avalie renovação ou troca.`,
      severity: expiredRecently ? 'critical' : 'warning',
      module: 'cmdb',
      entityId: asset.id,
      createdAt,
      read: false,
    });
  }
  return out;
}
