/**
 * Persistência em PostgreSQL do Vértice ITSM.
 *
 * Modelo:
 * - Cada coleção do workspace (tickets, users, clients...) vira uma tabela
 *   `ws_<colecao>` com uma linha por registro (id, data jsonb, updated_at).
 * - Valores que não são listas de registros com id (ex.: slaPolicies,
 *   activeUserId) e a ordem de cada coleção ficam em `ws_meta`.
 * - Senhas (hash scrypt) ficam em `auth_credentials`; a trilha de auditoria
 *   imutável em `audit_trail` (somente inserção).
 *
 * O servidor mantém o workspace em memória (como antes) e grava no banco
 * apenas o que mudou, em transação, numa fila serializada. Assim a API
 * continua síncrona e duas gravações nunca se sobrepõem.
 */
import crypto from 'node:crypto';
import pg from 'pg';
import type { GovernanceAuditEntry } from '../../src/types/itsm.ts';

const { Pool } = pg;

type WorkspaceLike = Record<string, unknown>;

export interface CredentialRecordRow {
  userId: string;
  passwordHash: string;
  updatedAt: string;
}

export interface CredentialStoreSnapshot {
  masterClaimedAt: string | null;
  records: Record<string, CredentialRecordRow>;
}

let pool: pg.Pool | null = null;
const createdTables = new Set<string>();

// Hashes do que já está gravado, para gravar só o que mudou.
const persistedRowHashes = new Map<string, Map<string, string>>();
const persistedMetaHashes = new Map<string, string>();

let auditCount = 0;
let auditLastHash = 'GENESIS';

export function isPostgresEnabled(): boolean {
  return pool !== null;
}

function hashOf(value: unknown): string {
  return crypto.createHash('sha1').update(JSON.stringify(value)).digest('hex');
}

const COLLECTION_NAME_RE = /^[a-zA-Z][a-zA-Z0-9]{0,62}$/;

export function tableForCollection(collection: string): string {
  if (!COLLECTION_NAME_RE.test(collection)) {
    throw new Error(`Nome de coleção inválido: ${collection}`);
  }
  return `ws_${collection.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()}`;
}

function isRecordCollection(value: unknown): value is { id: string }[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || typeof (item as { id?: unknown }).id !== 'string') {
      return false;
    }
    const id = (item as { id: string }).id;
    if (ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}

/** Separa o workspace em coleções de registros e valores simples. */
export function splitWorkspace(state: WorkspaceLike): {
  collections: Record<string, { id: string }[]>;
  values: Record<string, unknown>;
} {
  const collections: Record<string, { id: string }[]> = {};
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state)) {
    if (value === undefined) continue;
    if (isRecordCollection(value) && COLLECTION_NAME_RE.test(key)) collections[key] = value;
    else values[key] = value;
  }
  return { collections, values };
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS ws_meta (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS auth_credentials (
  user_id text PRIMARY KEY,
  password_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS auth_meta (
  key text PRIMARY KEY,
  value jsonb
);
CREATE TABLE IF NOT EXISTS audit_trail (
  seq bigserial PRIMARY KEY,
  entry_id text NOT NULL,
  integrity_hash text,
  entry jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_trail_entry_id_idx ON audit_trail (entry_id);
`;

async function ensureCollectionTable(client: pg.PoolClient | pg.Pool, collection: string): Promise<string> {
  const table = tableForCollection(collection);
  if (createdTables.has(table)) return table;
  await client.query(
    `CREATE TABLE IF NOT EXISTS ${table} (
      id text PRIMARY KEY,
      data jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`
  );
  createdTables.add(table);
  return table;
}

export async function initPostgres(connectionString: string): Promise<void> {
  const ssl =
    process.env['DATABASE_SSL'] === 'true' ? { rejectUnauthorized: false } : undefined;
  pool = new Pool({ connectionString, ssl, max: 5 });
  pool.on('error', (err) => console.error('[postgres] erro no pool:', err.message));
  await pool.query(SCHEMA_SQL);
  const audit = await pool.query<{ count: string; last_hash: string | null }>(
    `SELECT (SELECT count(*) FROM audit_trail)::text AS count,
            (SELECT integrity_hash FROM audit_trail ORDER BY seq DESC LIMIT 1) AS last_hash`
  );
  auditCount = Number(audit.rows[0]?.count ?? 0);
  auditLastHash = audit.rows[0]?.last_hash || 'GENESIS';
}

export async function closePostgres(): Promise<void> {
  await drainPostgresWrites();
  await pool?.end();
  pool = null;
  createdTables.clear();
  persistedRowHashes.clear();
  persistedMetaHashes.clear();
}

function requirePool(): pg.Pool {
  if (!pool) throw new Error('PostgreSQL não inicializado.');
  return pool;
}

/** Lê o workspace gravado. Retorna null se o banco ainda estiver vazio. */
export async function loadWorkspaceFromPostgres(): Promise<WorkspaceLike | null> {
  const db = requirePool();
  const meta = await db.query<{ key: string; value: unknown }>('SELECT key, value FROM ws_meta');
  if (meta.rows.length === 0) return null;

  const state: WorkspaceLike = {};
  persistedMetaHashes.clear();
  persistedRowHashes.clear();

  for (const row of meta.rows) {
    persistedMetaHashes.set(row.key, hashOf(row.value));
    if (row.key.startsWith('value:')) {
      state[row.key.slice('value:'.length)] = row.value;
    }
  }

  for (const row of meta.rows) {
    if (!row.key.startsWith('order:')) continue;
    const collection = row.key.slice('order:'.length);
    if (!COLLECTION_NAME_RE.test(collection)) continue;
    const table = await ensureCollectionTable(db, collection);
    const rows = await db.query<{ id: string; data: { id: string } }>(`SELECT id, data FROM ${table}`);
    const byId = new Map(rows.rows.map((r) => [r.id, r.data]));
    const hashes = new Map<string, string>();
    for (const r of rows.rows) hashes.set(r.id, hashOf(r.data));
    persistedRowHashes.set(collection, hashes);

    const order = Array.isArray(row.value) ? (row.value as string[]) : [];
    const items: unknown[] = [];
    for (const id of order) {
      const item = byId.get(id);
      if (item) {
        items.push(item);
        byId.delete(id);
      }
    }
    // Registros sem posição conhecida vão para o fim, sem perda.
    items.push(...byId.values());
    state[collection] = items;
  }

  return state;
}

async function flushWorkspace(state: WorkspaceLike): Promise<void> {
  const db = requirePool();
  const { collections, values } = splitWorkspace(state);

  const pendingRowHashes = new Map<string, Map<string, string>>();
  const pendingMeta = new Map<string, { value: unknown; hash: string } | null>();

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    for (const [collection, items] of Object.entries(collections)) {
      const table = await ensureCollectionTable(client, collection);
      const previous = persistedRowHashes.get(collection) ?? new Map<string, string>();
      const next = new Map<string, string>();
      const changed: { id: string; data: unknown }[] = [];
      for (const item of items) {
        const h = hashOf(item);
        next.set(item.id, h);
        if (previous.get(item.id) !== h) changed.push({ id: item.id, data: item });
      }
      const removed = [...previous.keys()].filter((id) => !next.has(id));

      if (changed.length > 0) {
        await client.query(
          `INSERT INTO ${table} (id, data, updated_at)
           SELECT x.id, x.data, now() FROM jsonb_to_recordset($1::jsonb) AS x(id text, data jsonb)
           ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
          [JSON.stringify(changed)]
        );
      }
      if (removed.length > 0) {
        await client.query(`DELETE FROM ${table} WHERE id = ANY($1::text[])`, [removed]);
      }
      pendingRowHashes.set(collection, next);

      const orderKey = `order:${collection}`;
      const order = items.map((i) => i.id);
      const orderHash = hashOf(order);
      if (persistedMetaHashes.get(orderKey) !== orderHash) {
        pendingMeta.set(orderKey, { value: order, hash: orderHash });
      }
      if (persistedMetaHashes.has(`value:${collection}`)) pendingMeta.set(`value:${collection}`, null);
    }

    for (const [key, value] of Object.entries(values)) {
      const metaKey = `value:${key}`;
      const h = hashOf(value);
      if (persistedMetaHashes.get(metaKey) !== h) pendingMeta.set(metaKey, { value, hash: h });
      if (persistedMetaHashes.has(`order:${key}`)) pendingMeta.set(`order:${key}`, null);
    }

    for (const [key, entry] of pendingMeta) {
      if (entry === null) {
        await client.query('DELETE FROM ws_meta WHERE key = $1', [key]);
      } else {
        await client.query(
          `INSERT INTO ws_meta (key, value, updated_at) VALUES ($1, $2::jsonb, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [key, JSON.stringify(entry.value)]
        );
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  // Só marca como gravado depois do COMMIT: uma falha é refeita na próxima vez.
  for (const [collection, hashes] of pendingRowHashes) persistedRowHashes.set(collection, hashes);
  for (const [key, entry] of pendingMeta) {
    if (entry === null) persistedMetaHashes.delete(key);
    else persistedMetaHashes.set(key, entry.hash);
  }
}

// ---------------------------------------------------------------------------
// Fila de gravação serializada (workspace, credenciais e auditoria)
// ---------------------------------------------------------------------------

let pendingWorkspace: WorkspaceLike | null = null;
let pendingCredentials: CredentialStoreSnapshot | null = null;
const pendingAudit: GovernanceAuditEntry[] = [];
let writerRunning = false;
let drainWaiters: (() => void)[] = [];
let consecutiveFailures = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWriter(): Promise<void> {
  if (writerRunning) return;
  writerRunning = true;
  try {
    while (pendingWorkspace || pendingCredentials || pendingAudit.length > 0) {
      const ws = pendingWorkspace;
      const creds = pendingCredentials;
      const audit = pendingAudit.splice(0, pendingAudit.length);
      pendingWorkspace = null;
      pendingCredentials = null;
      try {
        if (audit.length > 0) await insertAudit(audit);
        if (creds) await flushCredentials(creds);
        if (ws) await flushWorkspace(ws);
        consecutiveFailures = 0;
      } catch (err) {
        consecutiveFailures += 1;
        console.error(
          `[postgres] falha ao gravar (tentativa ${consecutiveFailures}), nova tentativa em instantes:`,
          err instanceof Error ? err.message : err
        );
        // Devolve o que não foi gravado, sem sobrescrever algo mais novo.
        if (ws && !pendingWorkspace) pendingWorkspace = ws;
        if (creds && !pendingCredentials) pendingCredentials = creds;
        if (audit.length > 0) pendingAudit.unshift(...audit);
        await sleep(Math.min(30_000, 500 * 2 ** Math.min(consecutiveFailures, 6)));
      }
    }
  } finally {
    writerRunning = false;
    const waiters = drainWaiters;
    drainWaiters = [];
    waiters.forEach((w) => w());
  }
}

export function schedulePersistWorkspace(state: WorkspaceLike): void {
  pendingWorkspace = state;
  void runWriter();
}

export function schedulePersistCredentials(store: CredentialStoreSnapshot): void {
  pendingCredentials = structuredClone(store);
  void runWriter();
}

/** Registra entradas de auditoria (em ordem cronológica). */
export function schedulePersistAudit(entries: GovernanceAuditEntry[]): void {
  if (entries.length === 0) return;
  pendingAudit.push(...entries);
  auditCount += entries.length;
  auditLastHash = entries[entries.length - 1]?.integrityHash || auditLastHash;
  void runWriter();
}

/** Aguarda todas as gravações pendentes (desligamento e testes). */
export function drainPostgresWrites(): Promise<void> {
  if (!writerRunning && !pendingWorkspace && !pendingCredentials && pendingAudit.length === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    drainWaiters.push(resolve);
    void runWriter();
  });
}

/** Gravação imediata (usada na importação inicial). */
export async function persistWorkspaceNow(state: WorkspaceLike): Promise<void> {
  await drainPostgresWrites();
  await flushWorkspace(state);
}

// ---------------------------------------------------------------------------
// Credenciais
// ---------------------------------------------------------------------------

export async function loadCredentialsFromPostgres(): Promise<CredentialStoreSnapshot> {
  const db = requirePool();
  const rows = await db.query<{ user_id: string; password_hash: string; updated_at: Date }>(
    'SELECT user_id, password_hash, updated_at FROM auth_credentials'
  );
  const meta = await db.query<{ value: unknown }>(
    "SELECT value FROM auth_meta WHERE key = 'masterClaimedAt'"
  );
  const records: Record<string, CredentialRecordRow> = {};
  for (const r of rows.rows) {
    records[r.user_id] = {
      userId: r.user_id,
      passwordHash: r.password_hash,
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }
  const claimed = meta.rows[0]?.value;
  return { masterClaimedAt: typeof claimed === 'string' ? claimed : null, records };
}

async function flushCredentials(store: CredentialStoreSnapshot): Promise<void> {
  const client = await requirePool().connect();
  try {
    await client.query('BEGIN');
    const rows = Object.values(store.records).map((r) => ({
      user_id: r.userId,
      password_hash: r.passwordHash,
      updated_at: r.updatedAt,
    }));
    await client.query(
      `DELETE FROM auth_credentials WHERE NOT (user_id = ANY($1::text[]))`,
      [rows.map((r) => r.user_id)]
    );
    if (rows.length > 0) {
      await client.query(
        `INSERT INTO auth_credentials (user_id, password_hash, updated_at)
         SELECT x.user_id, x.password_hash, x.updated_at
         FROM jsonb_to_recordset($1::jsonb) AS x(user_id text, password_hash text, updated_at timestamptz)
         ON CONFLICT (user_id) DO UPDATE
           SET password_hash = EXCLUDED.password_hash, updated_at = EXCLUDED.updated_at`,
        [JSON.stringify(rows)]
      );
    }
    await client.query(
      `INSERT INTO auth_meta (key, value) VALUES ('masterClaimedAt', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(store.masterClaimedAt)]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Trilha de auditoria
// ---------------------------------------------------------------------------

async function insertAudit(entries: GovernanceAuditEntry[]): Promise<void> {
  await requirePool().query(
    `INSERT INTO audit_trail (entry_id, integrity_hash, entry)
     SELECT x.id, x.hash, x.entry FROM jsonb_to_recordset($1::jsonb) AS x(id text, hash text, entry jsonb)`,
    [
      JSON.stringify(
        entries.map((e) => ({ id: e.id, hash: e.integrityHash ?? null, entry: e }))
      ),
    ]
  );
}

export function getAuditSummaryFromPostgres(): { totalLines: number; lastIntegrityHash: string } {
  return { totalLines: auditCount, lastIntegrityHash: auditLastHash };
}

export async function isAuditTrailEmpty(): Promise<boolean> {
  const r = await requirePool().query('SELECT 1 FROM audit_trail LIMIT 1');
  return r.rows.length === 0;
}

// ---------------------------------------------------------------------------
// Configuração dos canais de alerta (valores sensíveis já chegam cifrados)
// ---------------------------------------------------------------------------

export async function loadAlertChannelsConfigFromPostgres<T>(): Promise<T | null> {
  const r = await requirePool().query<{ value: unknown }>(
    "SELECT value FROM auth_meta WHERE key = 'alertChannelsConfig'"
  );
  const value = r.rows[0]?.value;
  return value && typeof value === 'object' ? (value as T) : null;
}

export async function saveAlertChannelsConfigToPostgres(config: unknown): Promise<void> {
  await requirePool().query(
    `INSERT INTO auth_meta (key, value) VALUES ('alertChannelsConfig', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(config)]
  );
}

// ---------------------------------------------------------------------------
// Chaves da API pública (somente o hash SHA-256 de cada chave é gravado)
// ---------------------------------------------------------------------------

export async function loadPublicApiKeysFromPostgres<T>(): Promise<T | null> {
  const r = await requirePool().query<{ value: unknown }>(
    "SELECT value FROM auth_meta WHERE key = 'publicApiKeys'"
  );
  const value = r.rows[0]?.value;
  return value && typeof value === 'object' ? (value as T) : null;
}

export async function savePublicApiKeysToPostgres(store: unknown): Promise<void> {
  await requirePool().query(
    `INSERT INTO auth_meta (key, value) VALUES ('publicApiKeys', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(store)]
  );
}
