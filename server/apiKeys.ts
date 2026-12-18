/**
 * Chaves da API pública (/api/v1).
 *
 * Cada chave tem um nome, permissões (escopos) e, opcionalmente, fica
 * restrita a uma empresa cliente (e às suas filiais). O valor completo da
 * chave aparece uma única vez, na criação; o servidor guarda só o hash
 * SHA-256 (a chave tem 256 bits aleatórios, então um hash simples basta).
 *
 * Formato da chave: `vtx_<id de 12 caracteres>_<segredo>`. O id permite achar
 * o registro sem varrer todos os hashes.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  isPostgresEnabled,
  loadPublicApiKeysFromPostgres,
  savePublicApiKeysToPostgres,
} from './db/postgres.ts';

export const API_SCOPES = [
  'tickets:read',
  'tickets:write',
  'assets:read',
  'clients:read',
  'users:read',
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export const API_SCOPE_LABELS: Record<ApiScope, string> = {
  'tickets:read': 'Ler chamados',
  'tickets:write': 'Abrir e atualizar chamados',
  'assets:read': 'Ler ativos (CMDB)',
  'clients:read': 'Ler empresas clientes',
  'users:read': 'Ler usuários',
};

export interface ApiKeyRecord {
  id: string;
  name: string;
  /** Início visível da chave, para reconhecê-la na lista. */
  prefix: string;
  secretHash: string;
  scopes: ApiScope[];
  /** Empresa à qual a chave se limita (inclui filiais). null = todas. */
  clientId: string | null;
  createdAt: string;
  createdByUserId: string;
  createdByName: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** O que pode ir para o navegador (sem o hash). */
export type ApiKeyView = Omit<ApiKeyRecord, 'secretHash'>;

interface ApiKeyStore {
  keys: ApiKeyRecord[];
}

const KEY_PREFIX = 'vtx_';
const KEY_RE = /^vtx_([a-z0-9]{12})_([A-Za-z0-9_-]{43})$/;
const MAX_KEYS = 200;

let memory: ApiKeyStore = { keys: [] };
let loadedFromFile = false;

function dataDir(): string {
  return path.resolve(process.env['VERTICE_DATA_DIR'] || 'data');
}

function storeFile(): string {
  return path.join(dataDir(), 'api-keys.json');
}

function ensureLoaded(): void {
  if (isPostgresEnabled() || loadedFromFile) return;
  loadedFromFile = true;
  try {
    const file = storeFile();
    if (!fs.existsSync(file)) return;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<ApiKeyStore>;
    memory = { keys: Array.isArray(parsed.keys) ? parsed.keys : [] };
  } catch (err) {
    console.error('[api-keys] falha ao ler chaves:', err instanceof Error ? err.message : err);
  }
}

function persist(): void {
  if (isPostgresEnabled()) {
    void savePublicApiKeysToPostgres(memory).catch((err) =>
      console.error('[api-keys] falha ao gravar no PostgreSQL:', err instanceof Error ? err.message : err)
    );
    return;
  }
  fs.mkdirSync(dataDir(), { recursive: true });
  const tmp = `${storeFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(memory, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, storeFile());
}

export async function primePublicApiKeysFromPostgres(): Promise<void> {
  memory = (await loadPublicApiKeysFromPostgres<ApiKeyStore>()) ?? { keys: [] };
  if (!Array.isArray(memory.keys)) memory = { keys: [] };
}

/** Apenas para testes. */
export function resetApiKeyCache(): void {
  memory = { keys: [] };
  loadedFromFile = false;
}

function hashSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

function toView(record: ApiKeyRecord): ApiKeyView {
  const { secretHash: _omit, ...view } = record;
  return view;
}

export function isApiScope(value: unknown): value is ApiScope {
  return typeof value === 'string' && (API_SCOPES as readonly string[]).includes(value);
}

export function listApiKeys(filter?: (k: ApiKeyRecord) => boolean): ApiKeyView[] {
  ensureLoaded();
  return memory.keys
    .filter((k) => (filter ? filter(k) : true))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toView);
}

export function getApiKeyRecord(id: string): ApiKeyRecord | undefined {
  ensureLoaded();
  return memory.keys.find((k) => k.id === id);
}

export function createApiKey(input: {
  name: string;
  scopes: ApiScope[];
  clientId: string | null;
  expiresAt: string | null;
  createdBy: { id: string; name: string };
}): { ok: true; token: string; key: ApiKeyView } | { ok: false; error: string } {
  ensureLoaded();
  const name = input.name.trim();
  if (name.length < 3 || name.length > 80) {
    return { ok: false, error: 'Dê um nome à chave (de 3 a 80 caracteres).' };
  }
  const scopes = Array.from(new Set(input.scopes)).filter(isApiScope);
  if (scopes.length === 0) {
    return { ok: false, error: 'Escolha pelo menos uma permissão.' };
  }
  if (input.expiresAt && Number.isNaN(Date.parse(input.expiresAt))) {
    return { ok: false, error: 'Data de validade inválida.' };
  }
  if (memory.keys.filter((k) => !k.revokedAt).length >= MAX_KEYS) {
    return { ok: false, error: `Limite de ${MAX_KEYS} chaves ativas atingido. Revogue chaves sem uso.` };
  }

  const id = crypto.randomBytes(9).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '0').slice(0, 12);
  const secret = crypto.randomBytes(32).toString('base64url');
  const token = `${KEY_PREFIX}${id}_${secret}`;
  const record: ApiKeyRecord = {
    id,
    name,
    prefix: `${KEY_PREFIX}${id}_${secret.slice(0, 4)}…`,
    secretHash: hashSecret(secret),
    scopes,
    clientId: input.clientId,
    createdAt: new Date().toISOString(),
    createdByUserId: input.createdBy.id,
    createdByName: input.createdBy.name,
    expiresAt: input.expiresAt ? new Date(input.expiresAt).toISOString() : null,
    lastUsedAt: null,
    revokedAt: null,
  };
  memory = { keys: [...memory.keys, record] };
  persist();
  return { ok: true, token, key: toView(record) };
}

export function revokeApiKey(id: string): ApiKeyView | null {
  ensureLoaded();
  const existing = memory.keys.find((k) => k.id === id);
  if (!existing) return null;
  if (existing.revokedAt) return toView(existing);
  const updated = { ...existing, revokedAt: new Date().toISOString() };
  memory = { keys: memory.keys.map((k) => (k.id === id ? updated : k)) };
  persist();
  return toView(updated);
}

// Grava "último uso" no máximo uma vez por minuto por chave.
const LAST_USED_WRITE_MS = 60_000;

export type ApiKeyCheck =
  | { ok: true; key: ApiKeyRecord }
  | { ok: false; error: string };

export function verifyApiKeyToken(rawToken: string, now = Date.now()): ApiKeyCheck {
  ensureLoaded();
  const match = KEY_RE.exec(rawToken.trim());
  if (!match) return { ok: false, error: 'Chave de API em formato inválido.' };
  const [, id, secret] = match;
  const record = memory.keys.find((k) => k.id === id);
  const expected = Buffer.from(record?.secretHash ?? '0'.repeat(64), 'hex');
  const received = Buffer.from(hashSecret(secret!), 'hex');
  const matches = crypto.timingSafeEqual(expected, received);
  if (!record || !matches) return { ok: false, error: 'Chave de API inválida.' };
  if (record.revokedAt) return { ok: false, error: 'Chave de API revogada.' };
  if (record.expiresAt && Date.parse(record.expiresAt) <= now) {
    return { ok: false, error: 'Chave de API expirada.' };
  }

  const lastUsed = record.lastUsedAt ? Date.parse(record.lastUsedAt) : 0;
  if (now - lastUsed >= LAST_USED_WRITE_MS) {
    const updated = { ...record, lastUsedAt: new Date(now).toISOString() };
    memory = { keys: memory.keys.map((k) => (k.id === record.id ? updated : k)) };
    persist();
    return { ok: true, key: updated };
  }
  return { ok: true, key: record };
}
