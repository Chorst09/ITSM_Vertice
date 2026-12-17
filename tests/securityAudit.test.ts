import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { processChatOpsCommandInState } from '../server/domainActions';
import { isAllowedRequestOrigin } from '../server/oauthHelpers';
import { RealtimeHub } from '../server/realtime';
import { createInitialSeedState } from '../src/data/seedData';
import { mergeScopedWorkspaceUpdate, scopeWorkspaceForUser } from '../src/utils/rbac';
import { sanitizeSafeImageSrc, stripDangerousSvgContent } from '../src/utils/safeUrl';

describe('Auditoria de Segurança, Isolamento RBAC, Anti-XSS, Anexos & WebSocket Auth', () => {
  let tempDir = '';
  let prevDataDir: string | undefined;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertice-sec-test-'));
    prevDataDir = process.env['VERTICE_DATA_DIR'];
    process.env['VERTICE_DATA_DIR'] = tempDir;
  });

  afterAll(() => {
    if (prevDataDir === undefined) {
      delete process.env['VERTICE_DATA_DIR'];
    } else {
      process.env['VERTICE_DATA_DIR'] = prevDataDir;
    }
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('bloqueia esquemas perigosos e SVG com script em URLs de logo/avatar', () => {
    expect(sanitizeSafeImageSrc('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeSafeImageSrc('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(sanitizeSafeImageSrc('//evil.example/logo.png')).toBeUndefined();

    const evilSvg = btoa('<svg onload="alert(1)"><script>alert(2)</script></svg>');
    expect(sanitizeSafeImageSrc(`data:image/svg+xml;base64,${evilSvg}`)).toBeUndefined();

    const foreignSvg = btoa('<svg><foreignObject><div>xss</div></foreignObject></svg>');
    expect(sanitizeSafeImageSrc(`data:image/svg+xml;base64,${foreignSvg}`)).toBeUndefined();

    const cleanSvgText = stripDangerousSvgContent(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="evil()"><script>bad()</script><foreignObject>x</foreignObject><circle cx="5" cy="5" r="4"/></svg>'
    );
    expect(cleanSvgText).not.toContain('<script');
    expect(cleanSvgText).not.toContain('onload');
    expect(cleanSvgText).not.toContain('foreignObject');

    const safeSvg = btoa('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>');
    expect(sanitizeSafeImageSrc(`data:image/svg+xml;base64,${safeSvg}`)).toBeDefined();
    expect(sanitizeSafeImageSrc('https://cdn.empresa.com.br/logo.png')).toBe(
      'https://cdn.empresa.com.br/logo.png'
    );
    expect(sanitizeSafeImageSrc('/assets/logo.png')).toBe('/assets/logo.png');
  });

  it('impede colisão de IDs cross-tenant, adulteração de feed e manipulação de chamados por Solicitante/Admin', () => {
    const seed = createInitialSeedState();
    const adminBandeirantes = seed.users.find(
      (u) => u.role === 'admin' && u.clientId === 'cli-bandeirantes'
    )!;
    const requester = seed.users.find((u) => u.id === 'usr-cliente-teste')!;
    const masterUser = seed.users.find((u) => u.role === 'master')!;
    const otherTenantClient = seed.clients.find((c) => c.id === 'cli-vidaplus')!;

    // 1. Admin tenta injetar usuário com mesmo ID do Master ou empresa com ID de outro tenant
    const tamperedAdmin = {
      ...seed,
      activeClientFilter: 'cli-vidaplus',
      users: [
        ...seed.users,
        {
          ...masterUser,
          clientId: 'cli-bandeirantes',
          role: 'admin' as const,
          name: 'Master Sobrescrito',
        },
      ],
      clients: [
        ...seed.clients,
        {
          ...otherTenantClient,
          name: 'Colisão Maliciosa',
          parentClientId: 'cli-bandeirantes',
        },
      ],
    };

    const mergedAdmin = mergeScopedWorkspaceUpdate(seed, tamperedAdmin, adminBandeirantes);
    expect(mergedAdmin.users.filter((u) => u.id === masterUser.id)).toHaveLength(1);
    expect(mergedAdmin.users.find((u) => u.id === masterUser.id)?.role).toBe('master');
    expect(
      mergedAdmin.clients.find((c) => c.id === 'cli-vidaplus')?.name
    ).toBe(otherTenantClient.name);
    expect(mergedAdmin.activeClientFilter).toBe('all');

    // 2. Solicitante tenta limpar feed global, ler posts operacionais e criar chamado já resolvido
    const scopedReq = scopeWorkspaceForUser(seed, requester);
    expect(scopedReq.feedPosts).toHaveLength(0);

    const tamperedReq = {
      ...scopedReq,
      feedPosts: [],
      tickets: [
        ...scopedReq.tickets,
        {
          ...seed.tickets[0],
          id: 'tkt-forged-new',
          clientId: requester.clientId!,
          requesterId: 'usr-master',
          status: 'resolved' as const,
          assigneeId: 'usr-master',
        },
      ],
    };
    const mergedReq = mergeScopedWorkspaceUpdate(seed, tamperedReq, requester);
    expect(mergedReq.feedPosts.length).toBe(seed.feedPosts.length);
    const createdByReq = mergedReq.tickets.find((t) => t.id === 'tkt-forged-new');
    expect(createdByReq?.requesterId).toBe(requester.id);
    expect(createdByReq?.status).toBe('new');
    expect(createdByReq?.assigneeId).toBeNull();
  });

  it('bloqueia aprovação ChatOps cross-tenant para Administrador de outra empresa', () => {
    const seed = createInitialSeedState();
    const adminBandeirantes = seed.users.find(
      (u) => u.role === 'admin' && u.clientId === 'cli-bandeirantes'
    )!;
    const vidaplusProc = seed.governanceProcesses.find(
      (p) => p.clientId === 'cli-vidaplus'
    )!;

    const result = processChatOpsCommandInState(seed, adminBandeirantes, {
      provider: 'Slack',
      command: `/aprovar ${vidaplusProc.code} Aprovando sem acesso`,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('fora do escopo');
  });

  it('neutraliza tipos MIME executáveis (text/html, text/javascript) ao salvar anexos e registra autor/tenant', async () => {
    const persistence = await import('../server/persistence');
    const htmlPayload = Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
    const meta = persistence.saveAttachmentToDisk({
      fileName: '../../evil.html',
      mimeType: 'text/html; charset=utf-8',
      base64Content: htmlPayload,
      uploadedById: 'usr-cliente-teste',
      clientId: 'cli-bandeirantes',
    });

    expect(meta.mimeType).toBe('application/octet-stream');
    expect(meta.fileName).not.toContain('..');
    expect(meta.uploadedById).toBe('usr-cliente-teste');
    expect(meta.clientId).toBe('cli-bandeirantes');

    const loaded = persistence.getAttachmentFromDisk(meta.id);
    expect(loaded).not.toBeNull();
    expect(loaded?.meta.mimeType).toBe('application/octet-stream');
  });

  it('valida estritamente esquema HTTP/HTTPS e host na checagem de Origin', () => {
    expect(isAllowedRequestOrigin('https://evil.example', 'localhost:3000')).toBe(false);
    expect(isAllowedRequestOrigin('javascript://localhost:3000', 'localhost:3000')).toBe(false);
    expect(isAllowedRequestOrigin('http://localhost:3000', 'localhost:3000')).toBe(true);
  });

  it('exige autenticação no RealtimeHub WebSocket e vincula identidade pelo servidor', async () => {
    const seed = createInitialSeedState();
    const agent = seed.users.find((u) => u.role === 'agent')!;
    const server = http.createServer();
    const hub = new RealtimeHub(server, {
      isAllowedOrigin: isAllowedRequestOrigin,
      authenticateUpgrade: () => null,
      authenticateToken: (token) => (token === 'valid-agent-token' ? agent : null),
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    try {
      // 1. Cliente não autenticado envia presence:join tentando forjar usr-master -> ignorado
      const unauthWs = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await new Promise<void>((resolve) => unauthWs.once('open', resolve));
      unauthWs.send(
        JSON.stringify({
          type: 'presence:join',
          userId: 'usr-master',
          ticketId: seed.tickets[0].id,
        })
      );
      await new Promise((r) => setTimeout(r, 80));
      expect(hub.getConnectedClientsCount()).toBe(0);
      expect(Object.keys(hub.getPresenceSnapshot())).toHaveLength(0);
      unauthWs.close();

      // 2. Cliente autenticado recebe identidade exclusivamente do servidor
      const authWs = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const connectedMsg = await new Promise<{ type: string }>((resolve) => {
        authWs.once('open', () => {
          authWs.send(JSON.stringify({ type: 'auth', token: 'valid-agent-token' }));
        });
        authWs.on('message', (raw) => {
          const parsed = JSON.parse(raw.toString()) as { type: string };
          if (parsed.type === 'connected') resolve(parsed);
        });
      });
      expect(connectedMsg.type).toBe('connected');
      expect(hub.getConnectedClientsCount()).toBe(1);

      authWs.send(
        JSON.stringify({
          type: 'presence:join',
          userId: 'usr-master',
          ticketId: seed.tickets[0].id,
        })
      );
      await new Promise((r) => setTimeout(r, 80));
      const snap = hub.getPresenceSnapshot();
      const viewers = snap[seed.tickets[0].id] || [];
      expect(viewers).toHaveLength(1);
      expect(viewers[0].userId).toBe(agent.id);
      authWs.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
