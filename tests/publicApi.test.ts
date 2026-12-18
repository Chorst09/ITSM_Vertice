import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInitialSeedState } from '../src/data/seedData';
import type { ItsmWorkspaceState } from '../src/types/itsm';
import { createApiKey, listApiKeys, resetApiKeyCache, revokeApiKey } from '../server/apiKeys';
import { createPublicApiRouter, publicApiErrorHandler } from '../server/publicApi';

let state: ItsmWorkspaceState;
let saves: string[] = [];
let server: http.Server;
let baseUrl = '';
let tempDir: string;
let prevDataDir: string | undefined;

function makeKey(opts: { scopes?: Parameters<typeof createApiKey>[0]['scopes']; clientId?: string | null; expiresAt?: string | null } = {}) {
  const r = createApiKey({
    name: 'ERP de teste',
    scopes: opts.scopes ?? ['tickets:read', 'tickets:write', 'assets:read', 'clients:read', 'users:read'],
    clientId: opts.clientId ?? null,
    expiresAt: opts.expiresAt ?? null,
    createdBy: { id: 'usr-master', name: 'Master' },
  });
  if (!r.ok) throw new Error(r.error);
  return r.token;
}

async function call(method: string, route: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1',
    createPublicApiRouter({
      loadState: () => state,
      saveState: (next, summary) => {
        state = next;
        saves.push(summary);
        return saves.length;
      },
      rateLimitPerMinute: 1000,
    }),
    publicApiErrorHandler
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertice-api-'));
  prevDataDir = process.env['VERTICE_DATA_DIR'];
  process.env['VERTICE_DATA_DIR'] = tempDir;
  resetApiKeyCache();
  state = createInitialSeedState();
  saves = [];
});

afterEach(() => {
  if (prevDataDir === undefined) delete process.env['VERTICE_DATA_DIR'];
  else process.env['VERTICE_DATA_DIR'] = prevDataDir;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('API pública v1', () => {
  it('serve documentação e OpenAPI sem chave', async () => {
    const spec = await call('GET', '/api/v1/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.json.openapi).toBe('3.1.0');
    expect(Object.keys(spec.json.paths)).toContain('/tickets');
    const docs = await call('GET', '/api/v1/docs');
    expect(docs.status).toBe(200);
    expect(String(docs.json)).toContain('<h1>');
  });

  it('exige chave válida e guarda só o hash', async () => {
    expect((await call('GET', '/api/v1/tickets')).status).toBe(401);
    expect((await call('GET', '/api/v1/tickets', 'vtx_abc')).json.code).toBe('invalid_api_key');
    const token = makeKey();
    const forged = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
    expect((await call('GET', '/api/v1/tickets', forged)).status).toBe(401);
    expect((await call('GET', '/api/v1/me', token)).status).toBe(200);

    const stored = fs.readFileSync(path.join(tempDir, 'api-keys.json'), 'utf8');
    expect(stored).not.toContain(token.split('_')[2]);
    expect(listApiKeys()[0]).not.toHaveProperty('secretHash');
  });

  it('aceita X-API-Key e recusa chave revogada ou expirada', async () => {
    const token = makeKey();
    const viaHeader = await fetch(`${baseUrl}/api/v1/me`, { headers: { 'X-API-Key': token } });
    expect(viaHeader.status).toBe(200);
    revokeApiKey(listApiKeys()[0]!.id);
    expect((await call('GET', '/api/v1/me', token)).json.error).toMatch(/revogada/);

    const expired = makeKey({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await call('GET', '/api/v1/me', expired)).json.error).toMatch(/expirada/);
  });

  it('respeita as permissões da chave', async () => {
    const token = makeKey({ scopes: ['tickets:read'] });
    expect((await call('GET', '/api/v1/tickets', token)).status).toBe(200);
    const denied = await call('POST', '/api/v1/tickets', token, { title: 'x', clientId: state.clients[0]!.id });
    expect(denied.status).toBe(403);
    expect(denied.json.code).toBe('insufficient_scope');
    expect((await call('GET', '/api/v1/assets', token)).status).toBe(403);
  });

  it('abre chamado com SLA, prioridade ITIL e evita duplicado por externalRef', async () => {
    const token = makeKey();
    const requester = state.users.find((u) => u.role === 'requester' && u.clientId)!;
    const before = state.tickets.length;
    const created = await call('POST', '/api/v1/tickets', token, {
      title: 'ERP fora do ar',
      description: 'Ninguém consegue faturar.',
      impact: 'high',
      urgency: 'critical',
      requesterEmail: requester.email.toUpperCase(),
      externalRef: 'ERP-991',
    });
    expect(created.status).toBe(201);
    expect(created.json.code).toMatch(/^INC-\d{4}-\d{4}$/);
    expect(created.json.clientId).toBe(requester.clientId);
    expect(created.json.requesterId).toBe(requester.id);
    expect(created.json.priority).toBe('P1');
    expect(Date.parse(created.json.slaResolutionDueAt)).toBeGreaterThan(Date.now());
    expect(created.headers.get('location')).toBe(`/api/v1/tickets/${created.json.id}`);
    expect(state.tickets).toHaveLength(before + 1);
    expect(state.tickets.filter((t) => t.code === created.json.code)).toHaveLength(1);

    const again = await call('POST', '/api/v1/tickets', token, {
      title: 'ERP fora do ar',
      requesterEmail: requester.email,
      externalRef: 'ERP-991',
    });
    expect(again.status).toBe(200);
    expect(again.json.duplicate).toBe(true);
    expect(again.json.id).toBe(created.json.id);
    expect(state.tickets).toHaveLength(before + 1);

    const byCode = await call('GET', `/api/v1/tickets/${created.json.code}`, token);
    expect(byCode.json.id).toBe(created.json.id);
    const byRef = await call('GET', '/api/v1/tickets?externalRef=ERP-991', token);
    expect(byRef.json.total).toBe(1);
  });

  it('valida o corpo do chamado', async () => {
    const token = makeKey();
    expect((await call('POST', '/api/v1/tickets', token, {})).json.code).toBe('invalid_field');
    const badEnum = await call('POST', '/api/v1/tickets', token, { title: 'x', clientId: state.clients[0]!.id, impact: 'huge' });
    expect(badEnum.status).toBe(400);
    const badJson = await call('POST', '/api/v1/tickets', token, '{"title":');
    expect(badJson.status).toBe(400);
    expect(badJson.json.code).toBe('invalid_json');
    const ghost = await call('POST', '/api/v1/tickets', token, { title: 'x', requesterEmail: 'ninguem@nada.com' });
    expect(ghost.status).toBe(422);
  });

  it('atualiza status, pausa SLA e registra histórico', async () => {
    const token = makeKey();
    const ticket = state.tickets.find((t) => t.status === 'new' || t.status === 'in_progress')!;
    const waiting = await call('PATCH', `/api/v1/tickets/${ticket.id}`, token, { status: 'waiting_user' });
    expect(waiting.status).toBe(200);
    expect(waiting.json.slaPausedAt).toBeTruthy();
    const resolved = await call('PATCH', `/api/v1/tickets/${ticket.code}`, token, { status: 'resolved' });
    expect(resolved.json.status).toBe('resolved');
    expect(resolved.json.slaPausedAt).toBeNull();
    expect(resolved.json.resolvedAt).toBeTruthy();
    expect(resolved.json.history.at(-1).actorName).toBe('API · ERP de teste');
    expect((await call('PATCH', `/api/v1/tickets/${ticket.id}`, token, {})).json.code).toBe('empty_patch');
    expect(saves.length).toBe(2);
  });

  it('adiciona comentário', async () => {
    const token = makeKey();
    const ticket = state.tickets[0]!;
    const r = await call('POST', `/api/v1/tickets/${ticket.id}/comments`, token, { content: 'Atualizado pelo ERP', authorName: 'Robô ERP' });
    expect(r.status).toBe(201);
    expect(r.json.authorName).toBe('Robô ERP');
    expect(state.tickets.find((t) => t.id === ticket.id)!.comments.at(-1)!.content).toBe('Atualizado pelo ERP');
  });

  it('chave de empresa só enxerga a própria empresa e não vê notas internas', async () => {
    const ticket = state.tickets.find((t) => t.clientId)!;
    const clientId = ticket.clientId;
    state = {
      ...state,
      tickets: state.tickets.map((t) =>
        t.id === ticket.id
          ? {
              ...t,
              comments: [
                ...t.comments,
                { id: 'c-int', authorId: 'x', authorName: 'Téc', authorRole: 'N2', isInternal: true, content: 'segredo', createdAt: t.createdAt },
              ],
            }
          : t
      ),
    };
    const token = makeKey({ clientId });
    const list = await call('GET', '/api/v1/tickets?pageSize=100', token);
    const me = await call('GET', '/api/v1/me', token);
    const allowed: string[] = me.json.clientIds;
    expect(list.json.data.every((t: { clientId: string }) => allowed.includes(t.clientId))).toBe(true);
    const one = await call('GET', `/api/v1/tickets/${ticket.id}`, token);
    expect(one.json.comments.some((c: { isInternal: boolean }) => c.isInternal)).toBe(false);

    const other = state.tickets.find((t) => !allowed.includes(t.clientId));
    if (other) {
      expect((await call('GET', `/api/v1/tickets/${other.id}`, token)).status).toBe(404);
    }
    const otherClient = state.clients.find((c) => !allowed.includes(c.id));
    if (otherClient) {
      const r = await call('POST', '/api/v1/tickets', token, { title: 'x', clientId: otherClient.id });
      expect(r.status).toBe(403);
    }
    const internal = await call('POST', `/api/v1/tickets/${ticket.id}/comments`, token, { content: 'x', isInternal: true });
    expect(internal.status).toBe(403);

    const clients = await call('GET', '/api/v1/clients', token);
    expect(clients.json.data.every((c: { id: string }) => allowed.includes(c.id))).toBe(true);
  });

  it('pagina listas de ativos, empresas e usuários', async () => {
    const token = makeKey();
    const assets = await call('GET', '/api/v1/assets?pageSize=2', token);
    expect(assets.json.data.length).toBeLessThanOrEqual(2);
    expect(assets.json.total).toBe(state.assets.length);
    const asset = state.assets[0]!;
    expect((await call('GET', `/api/v1/assets/${asset.tag}`, token)).json.id).toBe(asset.id);
    const user = state.users[0]!;
    const users = await call('GET', `/api/v1/users?email=${encodeURIComponent(user.email)}`, token);
    expect(users.json.data[0].id).toBe(user.id);
    expect(users.json.data[0]).not.toHaveProperty('phone');
  });

  it('aplica limite de requisições por chave', async () => {
    const app = express();
    app.use('/api/v1', createPublicApiRouter({ loadState: () => state, saveState: () => 1, rateLimitPerMinute: 2 }));
    const limited = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${(limited.address() as { port: number }).port}/api/v1/me`;
    const token = makeKey();
    const headers = { Authorization: `Bearer ${token}` };
    expect((await fetch(url, { headers })).status).toBe(200);
    expect((await fetch(url, { headers })).status).toBe(200);
    const third = await fetch(url, { headers });
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBeTruthy();
    limited.close();
  });
});
