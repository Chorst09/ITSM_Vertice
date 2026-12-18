/**
 * Inicialização do armazenamento.
 *
 * Com DATABASE_URL definido, os dados ficam no PostgreSQL. Na primeira
 * execução contra um banco vazio, importa automaticamente os arquivos de
 * `data/` (workspace.json, auth-credentials.json e audit-trail.ndjson); sem
 * eles, cria os dados de exemplo. Sem DATABASE_URL, mantém o modo arquivo
 * (útil para desenvolvimento).
 */
import { createInitialSeedState } from '../src/data/seedData.ts';
import { primeAlertChannelsConfigFromPostgres } from './alertChannelConfig.ts';
import { primePublicApiKeysFromPostgres } from './apiKeys.ts';
import {
  primeCredentialStore,
  readLegacyCredentialFile,
} from './authCredentials.ts';
import {
  closePostgres,
  drainPostgresWrites,
  initPostgres,
  isAuditTrailEmpty,
  loadCredentialsFromPostgres,
  loadWorkspaceFromPostgres,
  persistWorkspaceNow,
  schedulePersistAudit,
  schedulePersistCredentials,
} from './db/postgres.ts';
import {
  primeWorkspaceCache,
  readLegacyAuditFile,
  readLegacyWorkspaceFile,
} from './persistence.ts';

export type StorageMode = 'postgres' | 'file';

export async function initStorage(
  databaseUrl: string | undefined = process.env['DATABASE_URL']
): Promise<StorageMode> {
  if (!databaseUrl) {
    console.log('[storage] DATABASE_URL não definido: usando arquivos em data/.');
    return 'file';
  }

  await initPostgres(databaseUrl);

  const stored = await loadWorkspaceFromPostgres();
  if (stored) {
    primeWorkspaceCache(stored);
  } else {
    const legacy = readLegacyWorkspaceFile();
    const initial = primeWorkspaceCache(legacy ?? createInitialSeedState());
    await persistWorkspaceNow(initial as unknown as Record<string, unknown>);
    console.log(
      legacy
        ? '[storage] Banco vazio: workspace importado de data/workspace.json.'
        : '[storage] Banco vazio: dados de exemplo criados.'
    );

    if (await isAuditTrailEmpty()) {
      const legacyAudit = readLegacyAuditFile();
      if (legacyAudit.length > 0) {
        schedulePersistAudit(legacyAudit);
        console.log(`[storage] ${legacyAudit.length} registros de auditoria importados.`);
      }
    }
  }

  const credentials = await loadCredentialsFromPostgres();
  if (Object.keys(credentials.records).length === 0) {
    const legacyCredentials = readLegacyCredentialFile();
    if (legacyCredentials) {
      primeCredentialStore(legacyCredentials);
      schedulePersistCredentials(legacyCredentials);
      console.log('[storage] Senhas importadas de data/auth-credentials.json.');
    } else {
      primeCredentialStore(credentials);
    }
  } else {
    primeCredentialStore(credentials);
  }

  await primeAlertChannelsConfigFromPostgres();
  await primePublicApiKeysFromPostgres();

  await drainPostgresWrites();
  console.log('[storage] PostgreSQL conectado.');
  return 'postgres';
}

export async function shutdownStorage(): Promise<void> {
  await closePostgres();
}
