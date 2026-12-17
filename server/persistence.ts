import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInitialSeedState } from '../src/data/seedData.ts';
import { sweepExpiredProcesses } from '../src/services/governanceWorkflow.ts';
import type { GovernanceAuditEntry, ItsmWorkspaceState } from '../src/types/itsm.ts';
import {
  getAuditSummaryFromPostgres,
  isPostgresEnabled,
  schedulePersistAudit,
  schedulePersistWorkspace,
} from './db/postgres.ts';

const DATA_DIR = path.resolve(process.env['VERTICE_DATA_DIR'] || 'data');
const WORKSPACE_FILE = path.join(DATA_DIR, 'workspace.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit-trail.ndjson');
const ATTACHMENTS_DIR = path.join(DATA_DIR, 'attachments');
const ATTACHMENTS_INDEX_FILE = path.join(ATTACHMENTS_DIR, 'index.json');

export interface AttachmentMetadata {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hash: string;
  storedFileName: string;
  uploadedAt: string;
  uploadedById?: string | null;
  clientId?: string | null;
}

const attachmentIndex = new Map<string, AttachmentMetadata>();
let attachmentIndexLoaded = false;

function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
}

function loadAttachmentIndex(): void {
  if (attachmentIndexLoaded) return;
  attachmentIndexLoaded = true;
  ensureDataDirs();
  try {
    if (fs.existsSync(ATTACHMENTS_INDEX_FILE)) {
      const parsed = JSON.parse(
        fs.readFileSync(ATTACHMENTS_INDEX_FILE, 'utf8')
      ) as Record<string, AttachmentMetadata>;
      if (parsed && typeof parsed === 'object') {
        for (const [id, meta] of Object.entries(parsed)) {
          if (meta && typeof meta.id === 'string') {
            attachmentIndex.set(id, meta);
          }
        }
      }
    }
  } catch {
    // ignore malformed attachment index
  }
}

function persistAttachmentIndex(): void {
  ensureDataDirs();
  const obj = Object.fromEntries(attachmentIndex.entries());
  const tmp = `${ATTACHMENTS_INDEX_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, ATTACHMENTS_INDEX_FILE);
}

function hydrateWithDefaults(raw: Partial<ItsmWorkspaceState>): ItsmWorkspaceState {
  const seed = createInitialSeedState();
  const baseProcesses =
    Array.isArray(raw.governanceProcesses) && raw.governanceProcesses.length > 0
      ? raw.governanceProcesses
      : seed.governanceProcesses;
  const baseLogs =
    Array.isArray(raw.governanceAuditLogs) && raw.governanceAuditLogs.length > 0
      ? raw.governanceAuditLogs
      : seed.governanceAuditLogs;
  const swept = sweepExpiredProcesses(baseProcesses, baseLogs);

  const seedAssetsById = new Map(seed.assets.map((a) => [a.id, a]));
  const clientParkTypes = new Set([
    'desktop',
    'notebook',
    'tablet',
    'monitor',
    'printer',
    'access_point',
  ]);
  const rawHasClientParkAssets =
    Array.isArray(raw.assets) &&
    raw.assets.some((a) => clientParkTypes.has(a.type));

  const mergedExistingAssets =
    Array.isArray(raw.assets) && raw.assets.length > 0
      ? raw.assets.map((a) => {
          const counterpart = seedAssetsById.get(a.id);
          if (!counterpart) return a;
          const upgradeLegacyWks =
            a.id === 'ast-nb-084' && a.type === 'workstation';
          return {
            ...counterpart,
            ...a,
            type: upgradeLegacyWks ? counterpart.type : a.type,
            tag: upgradeLegacyWks ? counterpart.tag : a.tag,
            ipOrEndpoint: upgradeLegacyWks
              ? counterpart.ipOrEndpoint
              : a.ipOrEndpoint,
            dependsOnIds: upgradeLegacyWks
              ? counterpart.dependsOnIds
              : a.dependsOnIds,
            uplinkAssetId: a.uplinkAssetId ?? counterpart.uplinkAssetId,
            uplinkPortOrSsid: a.uplinkPortOrSsid ?? counterpart.uplinkPortOrSsid,
            assignedUserId:
              a.assignedUserId !== undefined
                ? a.assignedUserId
                : counterpart.assignedUserId,
            serialNumber: a.serialNumber ?? counterpart.serialNumber,
            macAddress: a.macAddress ?? counterpart.macAddress,
            endpointSpecs: a.endpointSpecs ?? counterpart.endpointSpecs,
            memoryPct: a.memoryPct ?? counterpart.memoryPct,
            diskPct: a.diskPct ?? counterpart.diskPct,
            latencyMs: a.latencyMs ?? counterpart.latencyMs,
            packetLossPct: a.packetLossPct ?? counterpart.packetLossPct,
            monitoringConfig: a.monitoringConfig ?? counterpart.monitoringConfig,
            lastProbeResult: a.lastProbeResult ?? counterpart.lastProbeResult,
          };
        })
      : seed.assets;

  const existingAssetIds = new Set(mergedExistingAssets.map((a) => a.id));
  const hydratedAssets = rawHasClientParkAssets
    ? mergedExistingAssets
    : [
        ...mergedExistingAssets,
        ...seed.assets.filter(
          (sa) =>
            clientParkTypes.has(sa.type) && !existingAssetIds.has(sa.id)
        ),
      ];

  const seedClientsById = new Map(seed.clients.map((c) => [c.id, c]));
  const rawClients =
    Array.isArray(raw.clients) && raw.clients.length > 0
      ? raw.clients.map((c) => {
          const counterpart = seedClientsById.get(c.id);
          return {
            ...c,
            logoUrl:
              c.logoUrl !== undefined ? c.logoUrl : counterpart?.logoUrl,
            companyType: c.companyType ?? counterpart?.companyType ?? 'matriz',
            parentClientId:
              c.parentClientId !== undefined
                ? c.parentClientId
                : counterpart?.parentClientId ?? null,
          };
        })
      : seed.clients;
  const existingClientIds = new Set(rawClients.map((c) => c.id));
  const upgradedClients = [
    ...rawClients,
    ...seed.clients.filter(
      (sc) => sc.companyType === 'filial' && !existingClientIds.has(sc.id)
    ),
  ];

  const rawContracts =
    Array.isArray(raw.contracts) && raw.contracts.length > 0
      ? raw.contracts
      : seed.contracts;
  const existingContractIds = new Set(rawContracts.map((c) => c.id));
  const upgradedContracts = [
    ...rawContracts,
    ...seed.contracts.filter(
      (sc) =>
        (sc.id === 'ctr-bl-rj' || sc.id === 'ctr-vp-sul') &&
        !existingContractIds.has(sc.id)
    ),
  ];

  const rawUsers =
    Array.isArray(raw.users) && raw.users.length > 0 ? raw.users : seed.users;
  const existingUserIds = new Set(rawUsers.map((u) => u.id));
  const hasMasterUser = rawUsers.some((u) => u.role === 'master');
  const upgradedUsers = [
    ...(!hasMasterUser
      ? seed.users.filter(
          (su) => su.role === 'master' && !existingUserIds.has(su.id)
        )
      : []),
    ...rawUsers.map((u) =>
      u.id === 'usr-ana' && u.role === 'admin' && !u.clientId
        ? { ...u, role: 'master' as const }
        : u
    ),
    ...seed.users.filter(
      (su) =>
        (su.id === 'usr-admin-bl' ||
          su.id === 'usr-admin-vp' ||
          su.id === 'usr-filial-rj' ||
          su.id === 'usr-cliente-teste') &&
        !existingUserIds.has(su.id)
    ),
  ];

  return {
    ...seed,
    ...raw,
    clients: upgradedClients,
    contracts: upgradedContracts,
    racks: Array.isArray(raw.racks) && raw.racks.length > 0 ? raw.racks : seed.racks,
    assets: hydratedAssets,
    users: upgradedUsers,
    groups:
      Array.isArray(raw.groups) && raw.groups.length > 0
        ? raw.groups
        : seed.groups,
    tickets: Array.isArray(raw.tickets) ? raw.tickets : seed.tickets,
    governanceProcesses: swept.processes,
    governanceAuditLogs: [...swept.addedLogs, ...baseLogs],
    governanceDiagrams:
      Array.isArray(raw.governanceDiagrams) && raw.governanceDiagrams.length > 0
        ? raw.governanceDiagrams
        : seed.governanceDiagrams,
    softwareLicenses: Array.isArray(raw.softwareLicenses)
      ? raw.softwareLicenses
      : seed.softwareLicenses,
    sslCertificates: Array.isArray(raw.sslCertificates)
      ? raw.sslCertificates
      : seed.sslCertificates,
    monitoringEvents: Array.isArray(raw.monitoringEvents)
      ? raw.monitoringEvents
      : seed.monitoringEvents,
    onCallShifts: Array.isArray(raw.onCallShifts)
      ? raw.onCallShifts
      : seed.onCallShifts,
    statusComponents: Array.isArray(raw.statusComponents)
      ? raw.statusComponents
      : seed.statusComponents,
    chatOpsConnectors: Array.isArray(raw.chatOpsConnectors)
      ? raw.chatOpsConnectors
      : seed.chatOpsConnectors,
    emailAlertRules: (() => {
      if (!Array.isArray(raw.emailAlertRules) || raw.emailAlertRules.length === 0) {
        return seed.emailAlertRules;
      }
      const rawById = new Map(raw.emailAlertRules.map((r) => [r.id, r]));
      const seedById = new Map(seed.emailAlertRules.map((r) => [r.id, r]));
      const merged = seed.emailAlertRules.map((seedRule) => {
        const existing = rawById.get(seedRule.id);
        if (!existing) return seedRule;
        return {
          ...seedRule,
          ...existing,
          recipientPhone: existing.recipientPhone ?? seedRule.recipientPhone,
          channels: existing.channels ?? seedRule.channels,
        };
      });
      for (const extra of raw.emailAlertRules) {
        if (!seedById.has(extra.id)) {
          merged.push(extra);
        }
      }
      return merged;
    })(),
    externalIntegrations: (() => {
      const existing =
        Array.isArray(raw.externalIntegrations) &&
        raw.externalIntegrations.length > 0
          ? raw.externalIntegrations
          : seed.externalIntegrations;
      const existingIds = new Set(existing.map((i) => i.id));
      const missingMessaging = seed.externalIntegrations.filter(
        (si) => si.category === 'messaging' && !existingIds.has(si.id)
      );
      return [...existing, ...missingMessaging];
    })(),
    integrationLogs: Array.isArray(raw.integrationLogs)
      ? raw.integrationLogs
      : seed.integrationLogs,
    supportTierModels:
      Array.isArray(raw.supportTierModels) && raw.supportTierModels.length > 0
        ? raw.supportTierModels
        : seed.supportTierModels,
    supportTierModelsByClient:
      raw.supportTierModelsByClient &&
      typeof raw.supportTierModelsByClient === 'object' &&
      !Array.isArray(raw.supportTierModelsByClient)
        ? raw.supportTierModelsByClient
        : seed.supportTierModelsByClient ?? {},
    notifications: Array.isArray(raw.notifications)
      ? raw.notifications
      : seed.notifications,
  };
}

let cachedWorkspace: ItsmWorkspaceState | null = null;
let workspaceRevision = 1;

export function getWorkspaceRevision(): number {
  return workspaceRevision;
}

export function loadWorkspaceState(): ItsmWorkspaceState {
  if (cachedWorkspace) return cachedWorkspace;
  if (!isPostgresEnabled()) {
    const fromFile = readLegacyWorkspaceFile();
    if (fromFile) {
      cachedWorkspace = hydrateWithDefaults(fromFile);
      return cachedWorkspace;
    }
  }
  const initial = createInitialSeedState();
  saveWorkspaceState(initial);
  return cachedWorkspace ?? initial;
}

/** Lê o workspace do arquivo JSON (modo arquivo ou importação para o PostgreSQL). */
export function readLegacyWorkspaceFile(): Partial<ItsmWorkspaceState> | null {
  try {
    if (fs.existsSync(WORKSPACE_FILE)) {
      return JSON.parse(fs.readFileSync(WORKSPACE_FILE, 'utf8')) as Partial<ItsmWorkspaceState>;
    }
  } catch (err) {
    console.error('Falha ao ler workspace em arquivo:', err);
  }
  return null;
}

/** Lê a trilha de auditoria em arquivo (para importação no PostgreSQL). */
export function readLegacyAuditFile(): GovernanceAuditEntry[] {
  if (!fs.existsSync(AUDIT_FILE)) return [];
  const entries: GovernanceAuditEntry[] = [];
  for (const line of fs.readFileSync(AUDIT_FILE, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as GovernanceAuditEntry);
    } catch {
      // ignora linha corrompida
    }
  }
  return entries;
}

/**
 * Define o workspace em memória sem gravar (usado na inicialização a partir
 * do PostgreSQL). Retorna o estado normalizado.
 */
export function primeWorkspaceCache(state: Partial<ItsmWorkspaceState>): ItsmWorkspaceState {
  cachedWorkspace = hydrateWithDefaults(state);
  workspaceRevision += 1;
  return cachedWorkspace;
}

export function saveWorkspaceState(nextState: ItsmWorkspaceState): number {
  const normalized = hydrateWithDefaults(nextState);
  const previousAuditIds = new Set(
    (cachedWorkspace?.governanceAuditLogs ?? []).map((a) => a.id)
  );
  cachedWorkspace = normalized;
  workspaceRevision += 1;

  if (isPostgresEnabled()) {
    schedulePersistWorkspace(normalized as unknown as Record<string, unknown>);
  } else {
    ensureDataDirs();
    const tmpFile = `${WORKSPACE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(normalized, null, 2), 'utf8');
    fs.renameSync(tmpFile, WORKSPACE_FILE);
  }

  const newEntries = normalized.governanceAuditLogs.filter(
    (a) => !previousAuditIds.has(a.id)
  );
  if (newEntries.length > 0) {
    appendAuditEntriesToDisk(newEntries);
  }
  return workspaceRevision;
}

export function appendAuditEntriesToDisk(entries: GovernanceAuditEntry[]): void {
  if (entries.length === 0) return;
  if (isPostgresEnabled()) {
    // O estado guarda a auditoria da mais nova para a mais antiga.
    schedulePersistAudit(entries.slice().reverse());
    return;
  }
  ensureDataDirs();
  const lines = entries
    .slice()
    .reverse()
    .map((entry) => JSON.stringify(entry))
    .join('\n');
  fs.appendFileSync(AUDIT_FILE, `${lines}\n`, 'utf8');
}

export function readAuditTrailVerification(): {
  totalLines: number;
  lastIntegrityHash: string;
  fileExists: boolean;
  verifiedAt: string;
} {
  if (isPostgresEnabled()) {
    return {
      ...getAuditSummaryFromPostgres(),
      fileExists: true,
      verifiedAt: new Date().toISOString(),
    };
  }
  ensureDataDirs();
  if (!fs.existsSync(AUDIT_FILE)) {
    const ws = loadWorkspaceState();
    return {
      totalLines: ws.governanceAuditLogs.length,
      lastIntegrityHash: ws.governanceAuditLogs[0]?.integrityHash ?? 'GENESIS',
      fileExists: false,
      verifiedAt: new Date().toISOString(),
    };
  }
  const lines = fs
    .readFileSync(AUDIT_FILE, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  let lastHash = 'GENESIS';
  if (lines.length > 0) {
    try {
      const parsed = JSON.parse(lines[lines.length - 1]) as GovernanceAuditEntry;
      lastHash = parsed.integrityHash || lastHash;
    } catch {
      // ignore malformed trailing line
    }
  }
  return {
    totalLines: lines.length,
    lastIntegrityHash: lastHash,
    fileExists: true,
    verifiedAt: new Date().toISOString(),
  };
}

const SAFE_ATTACHMENT_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/octet-stream',
]);

export function saveAttachmentToDisk(params: {
  fileName: string;
  mimeType: string;
  base64Content: string;
  uploadedById?: string | null;
  clientId?: string | null;
}): AttachmentMetadata {
  loadAttachmentIndex();
  ensureDataDirs();
  const safeBaseName =
    path
      .basename(params.fileName || 'evidencia.bin')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/^\.+/, '')
      .slice(0, 100) || 'evidencia.bin';
  const normalizedMime = params.mimeType.split(';')[0]?.trim().toLowerCase() || '';
  const mimeType = SAFE_ATTACHMENT_MIME_TYPES.has(normalizedMime)
    ? normalizedMime
    : 'application/octet-stream';

  const cleanBase64 = params.base64Content.includes(',')
    ? params.base64Content.split(',').pop() || ''
    : params.base64Content;
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
    throw new Error('Arquivo vazio ou acima do limite permitido (2 MB).');
  }

  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const id = `att-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const storedFileName = `${id}-${safeBaseName}`;
  const targetPath = path.resolve(ATTACHMENTS_DIR, storedFileName);
  if (!targetPath.startsWith(ATTACHMENTS_DIR + path.sep)) {
    throw new Error('Caminho de arquivo inválido.');
  }

  fs.writeFileSync(targetPath, buffer);
  const meta: AttachmentMetadata = {
    id,
    fileName: safeBaseName,
    mimeType,
    sizeBytes: buffer.length,
    sha256Hash,
    storedFileName,
    uploadedAt: new Date().toISOString(),
    uploadedById: params.uploadedById ?? null,
    clientId: params.clientId ?? null,
  };
  attachmentIndex.set(id, meta);
  persistAttachmentIndex();
  return meta;
}

export function getAttachmentFromDisk(attachmentId: string): {
  meta: AttachmentMetadata;
  filePath: string;
} | null {
  loadAttachmentIndex();
  const cleanId = attachmentId.replace(/[^a-zA-Z0-9_-]/g, '');
  const meta = attachmentIndex.get(cleanId);
  if (!meta) return null;
  const resolved = path.resolve(ATTACHMENTS_DIR, meta.storedFileName);
  if (!resolved.startsWith(ATTACHMENTS_DIR + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return { meta, filePath: resolved };
}
