import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  closePostgres,
  drainPostgresWrites,
  initPostgres,
  loadCredentialsFromPostgres,
  loadWorkspaceFromPostgres,
  persistWorkspaceNow,
  schedulePersistAudit,
  schedulePersistCredentials,
  schedulePersistWorkspace,
  splitWorkspace,
  tableForCollection,
  getAuditSummaryFromPostgres,
} from '../server/db/postgres';

const url = process.env['TEST_DATABASE_URL'];

describe('splitWorkspace / tableForCollection', () => {
  it('separa coleções com id de valores simples', () => {
    const { collections, values } = splitWorkspace({
      tickets: [{ id: 'a' }, { id: 'b' }],
      slaPolicies: [{ priority: 'P1' }],
      activeUserId: 'u1',
      empty: [],
    });
    expect(Object.keys(collections).sort()).toEqual(['empty', 'tickets']);
    expect(Object.keys(values).sort()).toEqual(['activeUserId', 'slaPolicies']);
  });

  it('gera nomes de tabela seguros', () => {
    expect(tableForCollection('governanceAuditLogs')).toBe('ws_governance_audit_logs');
    expect(() => tableForCollection('x; DROP TABLE users')).toThrow();
  });
});

describe.skipIf(!url)('PostgreSQL (TEST_DATABASE_URL)', () => {
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
    await admin.end();
    await initPostgres(url!);
  });
  afterAll(async () => {
    await closePostgres();
  });

  it('grava e lê o workspace preservando a ordem', async () => {
    const state = {
      activeUserId: 'u1',
      slaPolicies: [{ priority: 'P1', resolutionMinutes: 120 }],
      tickets: [
        { id: 't3', title: 'c' },
        { id: 't1', title: 'a' },
        { id: 't2', title: 'b' },
      ],
    };
    await persistWorkspaceNow(state);
    const loaded = await loadWorkspaceFromPostgres();
    expect(loaded).toEqual(state);
  });

  it('atualiza só o que mudou e remove registros apagados', async () => {
    schedulePersistWorkspace({
      activeUserId: 'u2',
      slaPolicies: [{ priority: 'P1', resolutionMinutes: 120 }],
      tickets: [
        { id: 't4', title: 'novo' },
        { id: 't3', title: 'c editado' },
        { id: 't1', title: 'a' },
      ],
    });
    await drainPostgresWrites();
    const loaded = await loadWorkspaceFromPostgres();
    expect(loaded?.['activeUserId']).toBe('u2');
    expect(loaded?.['tickets']).toEqual([
      { id: 't4', title: 'novo' },
      { id: 't3', title: 'c editado' },
      { id: 't1', title: 'a' },
    ]);
  });

  it('grava credenciais e auditoria', async () => {
    schedulePersistCredentials({
      masterClaimedAt: '2026-12-17T00:00:00.000Z',
      records: { u1: { userId: 'u1', passwordHash: 'scrypt:x:y', updatedAt: '2026-12-17T00:00:00.000Z' } },
    });
    schedulePersistAudit([
      { id: 'a1', integrityHash: 'h1' } as never,
      { id: 'a2', integrityHash: 'h2' } as never,
    ]);
    await drainPostgresWrites();
    const creds = await loadCredentialsFromPostgres();
    expect(creds.masterClaimedAt).toBe('2026-12-17T00:00:00.000Z');
    expect(creds.records['u1']?.passwordHash).toBe('scrypt:x:y');
    expect(getAuditSummaryFromPostgres()).toEqual({ totalLines: 2, lastIntegrityHash: 'h2' });
  });
});
