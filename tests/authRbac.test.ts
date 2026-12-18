import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInitialSeedState } from '../src/data/seedData';
import {
  canAccessModule,
  canEditSupportTierModels,
  getDefaultModuleForRole,
  mergeScopedWorkspaceUpdate,
  resolveCompanyScopeIds,
  resolveContextualCompanyForBranding,
  resolveSupportTierModelsForContext,
  scopeWorkspaceForUser,
} from '../src/utils/rbac';

describe('Autenticação, RBAC Multi-Perfil e Hierarquia Matriz/Filiais', () => {
  it('resolve corretamente o escopo de empresas para Master, Admin Matriz/Filial, Técnico e Cliente', () => {
    const seed = createInitialSeedState();

    const master = seed.users.find((u) => u.role === 'master')!;
    expect(master).toBeDefined();
    expect(resolveCompanyScopeIds(master, seed.clients)).toBeNull();

    const adminBandeirantes = seed.users.find(
      (u) => u.role === 'admin' && u.clientId === 'cli-bandeirantes'
    )!;
    const bandeirantesScope = resolveCompanyScopeIds(
      adminBandeirantes,
      seed.clients
    );
    expect(bandeirantesScope).toContain('cli-bandeirantes');
    expect(bandeirantesScope).toContain('cli-bandeirantes-rj');
    expect(bandeirantesScope).not.toContain('cli-vidaplus');
    expect(bandeirantesScope).not.toContain('cli-nexus');

    // Admin vinculado diretamente a uma Filial enxerga sua Matriz e demais Filiais do grupo
    const adminFilialVp = {
      role: 'admin' as const,
      clientId: 'cli-vidaplus-sul',
    };
    const vpScope = resolveCompanyScopeIds(adminFilialVp, seed.clients);
    expect(vpScope).toContain('cli-vidaplus');
    expect(vpScope).toContain('cli-vidaplus-sul');
    expect(vpScope).not.toContain('cli-bandeirantes');

    // Cliente enxerga apenas a própria unidade
    const filialRequester = seed.users.find(
      (u) => u.id === 'usr-filial-rj'
    )!;
    expect(resolveCompanyScopeIds(filialRequester, seed.clients)).toEqual([
      'cli-bandeirantes-rj',
    ]);

    // Técnico global enxerga todos; técnico vinculado a empresa enxerga apenas Matriz+Filiais dela
    const globalAgent = seed.users.find(
      (u) => u.role === 'agent' && !u.clientId
    )!;
    expect(resolveCompanyScopeIds(globalAgent, seed.clients)).toBeNull();

    const tenantAgentScope = resolveCompanyScopeIds(
      { role: 'agent', clientId: 'cli-bandeirantes-rj' },
      seed.clients
    );
    expect(tenantAgentScope).toContain('cli-bandeirantes');
    expect(tenantAgentScope).toContain('cli-bandeirantes-rj');
    expect(tenantAgentScope).not.toContain('cli-nexus');
  });

  it('controla acesso aos módulos e rotas padrão por perfil', () => {
    expect(canAccessModule('master', 'admin')).toBe(true);
    expect(canAccessModule('admin', 'clients')).toBe(true);
    expect(canAccessModule('admin', 'admin')).toBe(true);

    expect(canAccessModule('agent', 'tickets')).toBe(true);
    expect(canAccessModule('agent', 'monitoring')).toBe(true);
    expect(canAccessModule('agent', 'admin')).toBe(false);
    expect(canAccessModule('agent', 'clients')).toBe(false);

    expect(canAccessModule('requester', 'portal')).toBe(true);
    expect(canAccessModule('requester', 'tickets')).toBe(true);
    expect(canAccessModule('requester', 'catalog')).toBe(true);
    expect(canAccessModule('requester', 'knowledge')).toBe(true);
    expect(canAccessModule('requester', 'admin')).toBe(false);
    expect(canAccessModule('requester', 'monitoring')).toBe(false);

    expect(getDefaultModuleForRole('master')).toBe('dashboard');
    expect(getDefaultModuleForRole('admin')).toBe('dashboard');
    expect(getDefaultModuleForRole('agent')).toBe('tickets');
    expect(getDefaultModuleForRole('requester')).toBe('portal');
  });

  it('isola workspace por empresa no Admin e oculta notas internas e contas Master para perfis restritos', () => {
    const seed = createInitialSeedState();
    const adminVp = seed.users.find(
      (u) => u.role === 'admin' && u.clientId === 'cli-vidaplus'
    )!;
    const scopedForAdmin = scopeWorkspaceForUser(seed, adminVp);

    expect(
      scopedForAdmin.clients.every(
        (c) => c.id === 'cli-vidaplus' || c.parentClientId === 'cli-vidaplus'
      )
    ).toBe(true);
    expect(
      scopedForAdmin.tickets.every(
        (t) =>
          t.clientId === 'cli-vidaplus' || t.clientId === 'cli-vidaplus-sul'
      )
    ).toBe(true);
    expect(scopedForAdmin.users.some((u) => u.role === 'master')).toBe(false);

    // Requester não vê comentários internos
    const targetTicket = seed.tickets[0];
    const seedWithInternal = {
      ...seed,
      tickets: seed.tickets.map((t, i) =>
        i === 0
          ? {
              ...t,
              comments: [
                ...t.comments,
                {
                  id: 'cmt-secret-internal',
                  authorId: 'usr-master',
                  authorName: 'Master',
                  authorRole: 'Master',
                  content: 'Anotação interna confidencial',
                  createdAt: new Date().toISOString(),
                  isInternal: true,
                },
              ],
            }
          : t
      ),
    };
    const requesterOfFirst = seed.users.find(
      (u) => u.id === targetTicket.requesterId
    )!;
    const scopedForReq = scopeWorkspaceForUser(
      seedWithInternal,
      requesterOfFirst
    );
    const visibleTicket = scopedForReq.tickets.find(
      (t) => t.id === targetTicket.id
    )!;
    expect(visibleTicket.comments.some((c) => c.isInternal)).toBe(false);
  });

  it('bloqueia alterações cross-tenant e escalonamento de privilégios no merge server-side', () => {
    const seed = createInitialSeedState();
    const adminBandeirantes = seed.users.find(
      (u) => u.role === 'admin' && u.clientId === 'cli-bandeirantes'
    )!;

    // Tentativa maliciosa de um admin de empresa injetar um usuário master e alterar cliente de outra empresa
    const tamperedIncoming = {
      ...seed,
      clients: [
        ...seed.clients.map((c) =>
          c.id === 'cli-vidaplus' ? { ...c, name: 'HAQUEADO' } : c
        ),
        {
          ...seed.clients[0],
          id: 'cli-bandeirantes-sp',
          code: 'CLI-NEW',
          name: 'Bandeirantes Filial Campinas',
          companyType: 'filial' as const,
          parentClientId: 'cli-bandeirantes',
        },
      ],
      users: [
        ...seed.users,
        {
          id: 'usr-fake-master',
          name: 'Invasor',
          email: 'invasor@evil.com',
          department: 'TI',
          jobTitle: 'Master',
          role: 'master' as const,
          clientId: null,
        },
      ],
    };

    const merged = mergeScopedWorkspaceUpdate(
      seed,
      tamperedIncoming,
      adminBandeirantes
    );

    // Outra empresa permanece intacta
    expect(
      merged.clients.find((c) => c.id === 'cli-vidaplus')?.name
    ).not.toBe('HAQUEADO');
    // Filial sob sua própria Matriz é permitida
    expect(
      merged.clients.some((c) => c.id === 'cli-bandeirantes-sp')
    ).toBe(true);
    // Usuário Master injetado é descartado
    expect(merged.users.some((u) => u.id === 'usr-fake-master')).toBe(false);
  });

  it('mostra a cada usuário vinculado a uma empresa apenas os chamados, avisos e publicações dela', () => {
    const seed = createInitialSeedState();
    const otherTicket = seed.tickets.find((t) => t.clientId === 'cli-vidaplus')!;
    expect(otherTicket).toBeDefined();
    const requester = seed.users.find(
      (u) => u.role === 'requester' && u.clientId === 'cli-bandeirantes'
    )!;
    // Mesmo que conste como solicitante de um chamado de outra empresa, não o vê
    const state = {
      ...seed,
      tickets: seed.tickets.map((t) =>
        t.id === otherTicket.id ? { ...t, requesterId: requester.id } : t
      ),
      notifications: [
        { id: 'n-geral', title: 'Aviso geral', message: 'x', module: 'tickets' as const, createdAt: new Date().toISOString(), read: false },
        { id: 'n-outro', title: 'Outro cliente', message: 'x', module: 'tickets' as const, entityId: otherTicket.id, createdAt: new Date().toISOString(), read: false },
      ],
    } as typeof seed;

    const tenantAgent = {
      ...seed.users.find((u) => u.role === 'agent')!,
      id: 'usr-tec-bandeirantes',
      clientId: 'cli-bandeirantes',
    };
    const globalAgent = seed.users.find((u) => u.role === 'agent' && !u.clientId)!;
    const withAgent = { ...state, users: [...state.users, tenantAgent] };

    for (const user of [requester, tenantAgent]) {
      const scoped = scopeWorkspaceForUser(withAgent, user);
      expect(scoped.tickets.length).toBeGreaterThan(0);
      expect(
        scoped.tickets.every((t) => t.clientId.startsWith('cli-bandeirantes'))
      ).toBe(true);
      expect(scoped.notifications.map((n) => n.id)).not.toContain('n-outro');
      expect(scoped.notifications.map((n) => n.id)).not.toContain('n-geral');
      expect(
        scoped.feedPosts.every((p) => {
          const author = withAgent.users.find((u) => u.id === p.authorId);
          return p.authorId === user.id || author?.clientId?.startsWith('cli-bandeirantes');
        })
      ).toBe(true);
    }

    // Equipe interna (técnico sem empresa) continua vendo todas as empresas
    const internal = scopeWorkspaceForUser(withAgent, globalAgent);
    expect(internal.tickets.length).toBe(withAgent.tickets.length);
  });

  it('impede que o admin da empresa mova usuários para outra empresa ou crie técnico sem empresa', () => {
    const seed = createInitialSeedState();
    const adminBandeirantes = seed.users.find(
      (u) => u.role === 'admin' && u.clientId === 'cli-bandeirantes'
    )!;
    const target = seed.users.find(
      (u) => u.role === 'requester' && u.clientId === 'cli-bandeirantes'
    )!;
    const incoming = {
      ...seed,
      users: [
        ...seed.users.map((u) =>
          u.id === target.id ? { ...u, role: 'agent' as const, clientId: null } : u
        ),
        {
          id: 'usr-novo-global',
          name: 'Técnico sem empresa',
          email: 'x@bandeiranteslog.com.br',
          department: 'TI',
          jobTitle: 'Técnico',
          role: 'agent' as const,
          clientId: 'cli-vidaplus',
        },
      ],
    };
    const merged = mergeScopedWorkspaceUpdate(seed, incoming, adminBandeirantes);
    expect(merged.users.find((u) => u.id === target.id)?.clientId).toBe(
      'cli-bandeirantes'
    );
    const created = merged.users.find((u) => u.id === 'usr-novo-global');
    expect(created === undefined || created.clientId === 'cli-bandeirantes').toBe(true);
    expect(
      merged.users
        .filter((u) => u.role !== 'master')
        .every((u) => u.clientId || !seed.users.some((s) => s.id === u.id && s.clientId))
    ).toBe(true);
  });

  it('permite que o cliente poste comentário público nos chamados da sua empresa, mas impede alteração de estágio, prioridade ou nota interna', () => {
    const seed = createInitialSeedState();
    const clientUser = seed.users.find((u) => u.id === 'usr-cliente-teste')!;
    const companyTicket = seed.tickets.find(
      (t) => t.clientId === clientUser.clientId
    )!;

    const scoped = scopeWorkspaceForUser(seed, clientUser);
    const tamperedForReq = {
      ...scoped,
      tickets: scoped.tickets.map((t) =>
        t.id === companyTicket.id
          ? {
              ...t,
              status: 'resolved' as const,
              priority: 'P1' as const,
              assigneeId: 'usr-fake',
              comments: [
                ...t.comments,
                {
                  id: 'cmt-req-public',
                  authorId: clientUser.id,
                  authorName: clientUser.name,
                  authorRole: clientUser.jobTitle,
                  isInternal: false,
                  content: 'Acompanhando pelo Kanban!',
                  createdAt: new Date().toISOString(),
                },
                {
                  id: 'cmt-req-forged-internal',
                  authorId: clientUser.id,
                  authorName: clientUser.name,
                  authorRole: clientUser.jobTitle,
                  isInternal: true,
                  content: 'Tentativa de nota interna',
                  createdAt: new Date().toISOString(),
                },
              ],
            }
          : t
      ),
    };

    const merged = mergeScopedWorkspaceUpdate(seed, tamperedForReq, clientUser);
    const updatedTicket = merged.tickets.find((t) => t.id === companyTicket.id)!;
    expect(updatedTicket.status).toBe(companyTicket.status);
    expect(updatedTicket.priority).toBe(companyTicket.priority);
    expect(updatedTicket.assigneeId).toBe(companyTicket.assigneeId);
    expect(
      updatedTicket.comments.some((c) => c.id === 'cmt-req-public')
    ).toBe(true);
    expect(
      updatedTicket.comments.some((c) => c.id === 'cmt-req-forged-internal')
    ).toBe(false);
  });

  it('permite edição do modelo N1/N2/N3 pelo Master e pelo Administrador da própria empresa sem vazar ou sobrescrever outras empresas', () => {
    const seed = createInitialSeedState();
    expect(canEditSupportTierModels('master')).toBe(true);
    expect(canEditSupportTierModels('admin')).toBe(true);
    expect(canEditSupportTierModels('agent')).toBe(false);
    expect(canEditSupportTierModels('requester')).toBe(false);

    const master = seed.users.find((u) => u.role === 'master')!;
    const adminBandeirantes = seed.users.find(
      (u) => u.role === 'admin' && u.clientId === 'cli-bandeirantes'
    )!;
    const agent = seed.users.find((u) => u.role === 'agent')!;

    // Admin tenta alterar modelo global e injetar override para outra empresa + sua própria Matriz
    const customBandeirantesTiers = seed.supportTierModels.map((t, i) =>
      i === 0 ? { ...t, title: 'N1 · Triagem Logística Bandeirantes' } : t
    );
    const tamperedByAdmin = {
      ...seed,
      supportTierModels: seed.supportTierModels.map((t, i) =>
        i === 0 ? { ...t, title: 'TENTATIVA GLOBAL INDEVIDA' } : t
      ),
      supportTierModelsByClient: {
        'cli-bandeirantes': customBandeirantesTiers,
        'cli-vidaplus': customBandeirantesTiers,
      },
    };

    const mergedAdmin = mergeScopedWorkspaceUpdate(
      seed,
      tamperedByAdmin,
      adminBandeirantes
    );

    // Modelo global permanece protegido e só é alterável pelo Master
    expect(mergedAdmin.supportTierModels[0].title).toBe(
      seed.supportTierModels[0].title
    );
    // Override para sua própria Matriz foi salvo
    expect(
      mergedAdmin.supportTierModelsByClient?.['cli-bandeirantes']?.[0].title
    ).toBe('N1 · Triagem Logística Bandeirantes');
    // Override para outra empresa foi bloqueado
    expect(
      mergedAdmin.supportTierModelsByClient?.['cli-vidaplus']
    ).toBeUndefined();

    // Filial herda o modelo customizado da Matriz
    const resolvedForFilial = resolveSupportTierModelsForContext(
      {
        ...mergedAdmin,
        activeClientFilter: 'cli-bandeirantes-rj',
      },
      master
    );
    expect(resolvedForFilial.sourceScope).toBe('client');
    expect(resolvedForFilial.tiers[0].title).toBe(
      'N1 · Triagem Logística Bandeirantes'
    );

    // Técnico não pode alterar modelos de suporte nem global nem por empresa
    const mergedAgent = mergeScopedWorkspaceUpdate(seed, tamperedByAdmin, agent);
    expect(mergedAgent.supportTierModels[0].title).toBe(
      seed.supportTierModels[0].title
    );
    expect(
      mergedAgent.supportTierModelsByClient?.['cli-bandeirantes']
    ).toBeUndefined();
  });

  it('resolve branding contextual com herança de logo Matriz -> Filial e respeita isolamento RBAC ao editar logo', () => {
    const seed = createInitialSeedState();
    const master = seed.users.find((u) => u.role === 'master')!;
    const adminBandeirantes = seed.users.find(
      (u) => u.role === 'admin' && u.clientId === 'cli-bandeirantes'
    )!;
    const filialRequester = seed.users.find((u) => u.id === 'usr-filial-rj')!;

    // Admin atualiza logo da sua Matriz e tenta adulterar logo de outro cliente
    const logoBandeirantes = 'data:image/png;base64,AAAABBBB';
    const incomingWithLogos = {
      ...seed,
      clients: seed.clients.map((c) => {
        if (c.id === 'cli-bandeirantes') {
          return { ...c, logoUrl: logoBandeirantes };
        }
        if (c.id === 'cli-vidaplus') {
          return { ...c, logoUrl: 'https://evil.example/logo.png' };
        }
        return c;
      }),
    };

    const merged = mergeScopedWorkspaceUpdate(
      seed,
      incomingWithLogos,
      adminBandeirantes
    );
    expect(
      merged.clients.find((c) => c.id === 'cli-bandeirantes')?.logoUrl
    ).toBe(logoBandeirantes);
    expect(
      merged.clients.find((c) => c.id === 'cli-vidaplus')?.logoUrl
    ).toBeUndefined();

    // Solicitante da Filial RJ herda o logo da Matriz Bandeirantes quando a Filial não tem logo próprio
    const filialBranding = resolveContextualCompanyForBranding(
      { ...merged, activeClientFilter: 'all' },
      filialRequester
    );
    expect(filialBranding?.company.id).toBe('cli-bandeirantes-rj');
    expect(filialBranding?.logoUrl).toBe(logoBandeirantes);
    expect(filialBranding?.inheritedFromMatriz?.id).toBe('cli-bandeirantes');

    // Master sem filtro não força empresa; com filtro exibe o logo da empresa selecionada
    expect(
      resolveContextualCompanyForBranding(
        { ...merged, activeClientFilter: 'all' },
        master
      )
    ).toBeNull();

    const masterFiltered = resolveContextualCompanyForBranding(
      { ...merged, activeClientFilter: 'cli-bandeirantes' },
      master
    );
    expect(masterFiltered?.logoUrl).toBe(logoBandeirantes);
  });
});

describe('Credenciais Scrypt, Bootstrap Master e Proteção contra Força Bruta', () => {
  let tempDir = '';
  let prevDataDir: string | undefined;
  let authCreds: typeof import('../server/authCredentials');

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertice-auth-test-'));
    prevDataDir = process.env['VERTICE_DATA_DIR'];
    process.env['VERTICE_DATA_DIR'] = tempDir;
    authCreds = await import('../server/authCredentials');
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

  it('permite bootstrap único da senha Master, valida scrypt e aplica bloqueio temporário após falhas', () => {
    const seed = createInitialSeedState();
    const prevEnvPwd = process.env['VERTICE_MASTER_PASSWORD'];
    delete process.env['VERTICE_MASTER_PASSWORD'];

    try {
      expect(authCreds.hasMasterCredential(seed.users)).toBe(false);

      const first = authCreds.bootstrapMasterCredential(seed, {
        email: 'owner@empresa.com.br',
        name: 'Carlos Horst',
        password: 'SenhaForte!2026',
      });
      expect(first.ok).toBe(true);
      expect(first.user?.role).toBe('master');
      expect(first.user?.email).toBe('owner@empresa.com.br');

      const updatedUsers = first.nextState!.users;
      expect(authCreds.hasMasterCredential(updatedUsers)).toBe(true);

      // Segundo bootstrap é recusado
      const second = authCreds.bootstrapMasterCredential(first.nextState!, {
        email: 'atacante@evil.com',
        password: 'OutraSenha!2026',
      });
      expect(second.ok).toBe(false);

      // Login válido
      const okLogin = authCreds.verifyUserCredentials(
        updatedUsers,
        'owner@empresa.com.br',
        'SenhaForte!2026'
      );
      expect(okLogin.ok).toBe(true);

      // Definindo senha para Administrador da Empresa e testando login
      const adminUser = updatedUsers.find((u) => u.role === 'admin')!;
      authCreds.setUserPassword(adminUser.id, 'AdminSeguro#99');
      const pwdMap = authCreds.getUsersWithPasswordMap(updatedUsers);
      expect(pwdMap[adminUser.id]).toBe(true);

      const okAdminLogin = authCreds.verifyUserCredentials(
        updatedUsers,
        adminUser.email,
        'AdminSeguro#99'
      );
      expect(okAdminLogin.ok).toBe(true);

      // 6 tentativas inválidas bloqueiam temporariamente (HTTP 429)
      for (let i = 0; i < 6; i++) {
        const fail = authCreds.verifyUserCredentials(
          updatedUsers,
          adminUser.email,
          'errada'
        );
        expect(fail.ok).toBe(false);
      }
      const locked = authCreds.verifyUserCredentials(
        updatedUsers,
        adminUser.email,
        'AdminSeguro#99'
      );
      expect(locked.ok).toBe(false);
      if (!locked.ok) {
        expect(locked.status).toBe(429);
      }
    } finally {
      if (prevEnvPwd !== undefined) {
        process.env['VERTICE_MASTER_PASSWORD'] = prevEnvPwd;
      }
    }
  });
});
