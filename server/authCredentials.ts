import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ItsmWorkspaceState, UserProfile } from '../src/types/itsm.ts';
import { isPostgresEnabled, schedulePersistCredentials } from './db/postgres.ts';

const DATA_DIR = path.resolve(process.env['VERTICE_DATA_DIR'] || 'data');
const CREDENTIALS_FILE = path.join(DATA_DIR, 'auth-credentials.json');

interface CredentialRecord {
  userId: string;
  passwordHash: string;
  updatedAt: string;
}

export interface CredentialStoreFile {
  masterClaimedAt: string | null;
  records: Record<string, CredentialRecord>;
}

const SCRYPT_KEYLEN = 64;

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, stored: string): boolean {
  if (!stored || !stored.startsWith('scrypt:')) return false;
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Com PostgreSQL ativo, as credenciais ficam em memória (carregadas na
// inicialização) e cada alteração é gravada no banco.
let memoryStore: CredentialStoreFile | null = null;

export function primeCredentialStore(store: CredentialStoreFile): void {
  memoryStore = structuredClone(store);
}

/** Lê o arquivo de credenciais (modo arquivo ou importação para o PostgreSQL). */
export function readLegacyCredentialFile(): CredentialStoreFile | null {
  if (!fs.existsSync(CREDENTIALS_FILE)) return null;
  const store = readStoreFile();
  return Object.keys(store.records).length > 0 || store.masterClaimedAt ? store : null;
}

function loadStore(): CredentialStoreFile {
  if (isPostgresEnabled()) {
    return structuredClone(memoryStore ?? { masterClaimedAt: null, records: {} });
  }
  return readStoreFile();
}

function readStoreFile(): CredentialStoreFile {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    if (fs.existsSync(CREDENTIALS_FILE)) {
      const raw = JSON.parse(
        fs.readFileSync(CREDENTIALS_FILE, 'utf8')
      ) as Partial<CredentialStoreFile>;
      return {
        masterClaimedAt: raw.masterClaimedAt ?? null,
        records: raw.records && typeof raw.records === 'object' ? raw.records : {},
      };
    }
  } catch {
    // fallback clean store
  }
  return { masterClaimedAt: null, records: {} };
}

function saveStore(store: CredentialStoreFile): void {
  if (isPostgresEnabled()) {
    memoryStore = structuredClone(store);
    schedulePersistCredentials(store);
    return;
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${CREDENTIALS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpFile, CREDENTIALS_FILE);
}

export function getEnvMasterPassword(): string | null {
  const val = process.env['VERTICE_MASTER_PASSWORD']?.trim();
  return val && val.length >= 6 ? val : null;
}

export function hasMasterCredential(users: UserProfile[]): boolean {
  if (getEnvMasterPassword()) return true;
  const store = loadStore();
  const masterIds = users.filter((u) => u.role === 'master').map((u) => u.id);
  if (masterIds.some((id) => Boolean(store.records[id]?.passwordHash))) {
    return true;
  }
  return Boolean(
    store.masterClaimedAt &&
      Object.values(store.records).some((r) => Boolean(r.passwordHash))
  );
}

export function getUsersWithPasswordMap(
  users: UserProfile[]
): Record<string, boolean> {
  const store = loadStore();
  const envMaster = Boolean(getEnvMasterPassword());
  const map: Record<string, boolean> = {};
  for (const u of users) {
    map[u.id] =
      Boolean(store.records[u.id]?.passwordHash) ||
      (envMaster && u.role === 'master');
  }
  return map;
}

export function setUserPassword(userId: string, newPassword: string): void {
  if (newPassword.length < 8) {
    throw new Error('A senha deve ter no mínimo 8 caracteres.');
  }
  const store = loadStore();
  store.records[userId] = {
    userId,
    passwordHash: hashPasswordScrypt(newPassword),
    updatedAt: new Date().toISOString(),
  };
  saveStore(store);
}

export function bootstrapMasterCredential(
  state: ItsmWorkspaceState,
  params: { email: string; name?: string; password: string }
): {
  ok: boolean;
  error?: string;
  user?: UserProfile;
  nextState?: ItsmWorkspaceState;
} {
  if (hasMasterCredential(state.users)) {
    return {
      ok: false,
      error: 'O acesso Master já foi configurado. Utilize o login padrão.',
    };
  }
  const cleanEmail = params.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    return { ok: false, error: 'Informe um e-mail válido para o dono do sistema.' };
  }
  if (!params.password || params.password.length < 8) {
    return { ok: false, error: 'A senha Master deve conter pelo menos 8 caracteres.' };
  }

  let masterUser =
    state.users.find(
      (u) => u.role === 'master' && u.email.toLowerCase() === cleanEmail
    ) ?? state.users.find((u) => u.role === 'master');

  let nextUsers = state.users;
  if (masterUser) {
    const updatedMaster: UserProfile = {
      ...masterUser,
      email: cleanEmail,
      name: params.name?.trim() || masterUser.name,
    };
    masterUser = updatedMaster;
    nextUsers = state.users.map((u) =>
      u.id === updatedMaster.id ? updatedMaster : u
    );
  } else {
    masterUser = {
      id: `usr-master-${Date.now()}`,
      name: params.name?.trim() || 'Dono do Sistema (Master)',
      email: cleanEmail,
      department: 'Presidência & Plataforma',
      jobTitle: 'Dono da Plataforma (Master)',
      role: 'master',
      clientId: null,
    };
    nextUsers = [masterUser, ...state.users];
  }

  const store = loadStore();
  store.masterClaimedAt = new Date().toISOString();
  store.records[masterUser.id] = {
    userId: masterUser.id,
    passwordHash: hashPasswordScrypt(params.password),
    updatedAt: new Date().toISOString(),
  };
  saveStore(store);

  return {
    ok: true,
    user: masterUser,
    nextState: {
      ...state,
      activeUserId: masterUser.id,
      users: nextUsers,
    },
  };
}

// Proteção contra força bruta em memória por e-mail com limite de entradas
const MAX_FAILED_ATTEMPT_ENTRIES = 5000;
const failedAttempts = new Map<string, { count: number; lockedUntil: number }>();

export function verifyUserCredentials(
  users: UserProfile[],
  email: string,
  password: string
): { ok: true; user: UserProfile } | { ok: false; status: number; error: string } {
  const cleanEmail = email.trim().toLowerCase();
  const attemptState = failedAttempts.get(cleanEmail);
  if (attemptState && attemptState.lockedUntil > Date.now()) {
    return {
      ok: false,
      status: 429,
      error: 'Muitas tentativas inválidas. Aguarde alguns minutos antes de tentar novamente.',
    };
  }

  const user = users.find((u) => u.email.toLowerCase() === cleanEmail);
  if (!user || !password) {
    recordFailure(cleanEmail);
    return {
      ok: false,
      status: 401,
      error: 'E-mail ou senha inválidos.',
    };
  }

  const store = loadStore();
  const record = store.records[user.id];
  const envMaster = getEnvMasterPassword();

  const matchesStored = record ? verifyPasswordScrypt(password, record.passwordHash) : false;
  const matchesEnvMaster =
    user.role === 'master' && envMaster ? timingSafeTextEqual(password, envMaster) : false;

  if (!matchesStored && !matchesEnvMaster) {
    recordFailure(cleanEmail);
    if (!record && !(user.role === 'master' && envMaster)) {
      return {
        ok: false,
        status: 401,
        error:
          'Esta conta ainda não possui senha definida. Solicite ao Master ou Administrador da sua empresa para definir a senha em Usuários & Equipes.',
      };
    }
    return {
      ok: false,
      status: 401,
      error: 'E-mail ou senha inválidos.',
    };
  }

  failedAttempts.delete(cleanEmail);
  return { ok: true, user };
}

function recordFailure(emailKey: string): void {
  const now = Date.now();
  if (failedAttempts.size >= MAX_FAILED_ATTEMPT_ENTRIES) {
    for (const [k, v] of failedAttempts.entries()) {
      if (v.lockedUntil > 0 && v.lockedUntil <= now) {
        failedAttempts.delete(k);
      }
    }
    while (failedAttempts.size >= MAX_FAILED_ATTEMPT_ENTRIES) {
      const oldest = failedAttempts.keys().next().value;
      if (!oldest) break;
      failedAttempts.delete(oldest);
    }
  }
  const prev = failedAttempts.get(emailKey);
  const nextCount = (prev?.count ?? 0) + 1;
  if (nextCount >= 6) {
    failedAttempts.set(emailKey, {
      count: nextCount,
      lockedUntil: now + 3 * 60 * 1000,
    });
  } else {
    failedAttempts.set(emailKey, {
      count: nextCount,
      lockedUntil: 0,
    });
  }
}

export function deleteUserCredential(userId: string): void {
  const store = loadStore();
  if (store.records[userId]) {
    delete store.records[userId];
    saveStore(store);
  }
}
