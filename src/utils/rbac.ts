import type {
  AppModule,
  AppNotification,
  ClientCompany,
  ItsmWorkspaceState,
  SupportTierModel,
  Ticket,
  UserProfile,
  UserRole,
} from '../types/itsm';
import { sanitizeSafeImageSrc } from './safeUrl';

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  master: 'Dono do Sistema (Master)',
  admin: 'Administrador da Empresa',
  agent: 'Usuário Técnico',
  requester: 'Cliente / Solicitante',
};

export const USER_ROLE_SHORT_LABELS: Record<UserRole, string> = {
  master: 'MASTER',
  admin: 'ADMIN',
  agent: 'TÉCNICO',
  requester: 'CLIENTE',
};

export function isMasterRole(role: UserRole): boolean {
  return role === 'master';
}

export function isMasterOrAdmin(role: UserRole): boolean {
  return role === 'master' || role === 'admin';
}

export function isInternalStaff(role: UserRole): boolean {
  return role === 'master' || role === 'admin' || role === 'agent';
}

export function canEditSupportTierModels(role: UserRole): boolean {
  return role === 'master' || role === 'admin';
}

export function resolveSupportTierModelsForContext(
  state: Pick<
    ItsmWorkspaceState,
    'supportTierModels' | 'supportTierModelsByClient' | 'activeClientFilter' | 'clients'
  >,
  activeUser: Pick<UserProfile, 'role' | 'clientId'>
): {
  tiers: SupportTierModel[];
  sourceScope: 'global' | 'client';
  resolvedClientId: string | null;
} {
  const byClient = state.supportTierModelsByClient ?? {};

  const findForClientOrMatriz = (
    cid: string | null | undefined
  ): { tiers: SupportTierModel[]; clientId: string } | null => {
    if (!cid) return null;
    if (Array.isArray(byClient[cid]) && byClient[cid].length > 0) {
      return { tiers: byClient[cid], clientId: cid };
    }
    const client = state.clients.find((c) => c.id === cid);
    if (
      client?.parentClientId &&
      Array.isArray(byClient[client.parentClientId]) &&
      byClient[client.parentClientId].length > 0
    ) {
      return {
        tiers: byClient[client.parentClientId],
        clientId: client.parentClientId,
      };
    }
    return null;
  };

  if (state.activeClientFilter !== 'all') {
    const match = findForClientOrMatriz(state.activeClientFilter);
    if (match) {
      return {
        tiers: match.tiers,
        sourceScope: 'client',
        resolvedClientId: match.clientId,
      };
    }
  } else if (activeUser.role === 'admin' && activeUser.clientId) {
    const match = findForClientOrMatriz(activeUser.clientId);
    if (match) {
      return {
        tiers: match.tiers,
        sourceScope: 'client',
        resolvedClientId: match.clientId,
      };
    }
  }

  return {
    tiers: state.supportTierModels,
    sourceScope: 'global',
    resolvedClientId: null,
  };
}

export interface ContextualCompanyBranding {
  company: ClientCompany;
  logoUrl: string | undefined;
  inheritedFromMatriz: ClientCompany | null;
}

/**
 * Resolve qual empresa e qual logo devem aparecer ao lado do logo do sistema
 * (prioriza filtro explícito de carteira; depois empresa vinculada ao usuário logado;
 * caso uma Filial não tenha logo próprio, herda automaticamente o logo da Matriz).
 */
export function resolveContextualCompanyForBranding(
  state: Pick<ItsmWorkspaceState, 'clients' | 'activeClientFilter'>,
  activeUser: Pick<UserProfile, 'role' | 'clientId'>
): ContextualCompanyBranding | null {
  const targetClientId =
    state.activeClientFilter !== 'all'
      ? state.activeClientFilter
      : activeUser.clientId || null;

  if (!targetClientId) return null;

  const company = state.clients.find((c) => c.id === targetClientId);
  if (!company) return null;

  const ownLogo = sanitizeSafeImageSrc(company.logoUrl);
  if (ownLogo) {
    return {
      company,
      logoUrl: ownLogo,
      inheritedFromMatriz: null,
    };
  }

  if (company.parentClientId) {
    const matriz = state.clients.find((c) => c.id === company.parentClientId);
    const matrizLogo = sanitizeSafeImageSrc(matriz?.logoUrl);
    if (matriz && matrizLogo) {
      return {
        company,
        logoUrl: matrizLogo,
        inheritedFromMatriz: matriz,
      };
    }
  }

  return {
    company,
    logoUrl: undefined,
    inheritedFromMatriz: null,
  };
}

/**
 * Retorna a lista de clientIds acessíveis para o usuário autenticado,
 * ou `null` quando o acesso é irrestrito (Master global ou Técnico multi-cliente).
 *
 * - `master`: `null` (acesso irrestrito a todas as empresas, matrizes e filiais)
 * - `admin`: vê APENAS sua própria empresa (Matriz) e todas as suas Filiais vinculadas
 * - `agent`: se vinculado a uma empresa (`clientId`), restringe à Matriz+Filiais dela; se técnico global MSP, `null`
 * - `requester`: vê apenas sua empresa/filial (`[user.clientId]`)
 */
export function resolveCompanyScopeIds(
  user: Pick<UserProfile, 'role' | 'clientId'>,
  clients: ClientCompany[]
): string[] | null {
  if (user.role === 'master') {
    return null;
  }

  if (user.role === 'agent') {
    if (!user.clientId) return null;
    const own = clients.find((c) => c.id === user.clientId);
    const matrizId = own?.parentClientId || user.clientId;
    const ids = new Set<string>([user.clientId, matrizId]);
    for (const c of clients) {
      if (c.parentClientId === matrizId) ids.add(c.id);
    }
    return Array.from(ids);
  }

  if (user.role === 'admin') {
    if (!user.clientId) return [];
    const own = clients.find((c) => c.id === user.clientId);
    const matrizId = own?.parentClientId || user.clientId;
    const ids = new Set<string>([user.clientId, matrizId]);
    for (const c of clients) {
      if (c.parentClientId === matrizId || c.id === matrizId) {
        ids.add(c.id);
      }
    }
    return Array.from(ids);
  }

  // requester (Cliente)
  if (!user.clientId) return [];
  return [user.clientId];
}

export function getAccessibleClients(
  user: Pick<UserProfile, 'role' | 'clientId'>,
  clients: ClientCompany[]
): ClientCompany[] {
  const scopeIds = resolveCompanyScopeIds(user, clients);
  if (scopeIds === null) return clients;
  const set = new Set(scopeIds);
  return clients.filter((c) => set.has(c.id));
}

export function canAccessModule(role: UserRole, module: AppModule): boolean {
  if (role === 'master') return true;

  if (role === 'admin') {
    return true;
  }

  if (role === 'agent') {
    return (
      module === 'home' ||
      module === 'dashboard' ||
      module === 'feed' ||
      module === 'tickets' ||
      module === 'portal' ||
      module === 'catalog' ||
      module === 'monitoring' ||
      module === 'cmdb' ||
      module === 'changes' ||
      module === 'knowledge'
    );
  }

  // requester (Cliente)
  return (
    module === 'portal' ||
    module === 'tickets' ||
    module === 'catalog' ||
    module === 'knowledge'
  );
}

export function getDefaultModuleForRole(role: UserRole): AppModule {
  if (role === 'requester') return 'portal';
  if (role === 'agent') return 'tickets';
  return 'dashboard';
}

/**
 * Filtra o estado completo do workspace no servidor (e cliente) de acordo
 * com o perfil e hierarquia Matriz/Filiais do usuário autenticado.
 */
export function scopeWorkspaceForUser(
  state: ItsmWorkspaceState,
  user: UserProfile
): ItsmWorkspaceState {
  const scopeIds = resolveCompanyScopeIds(user, state.clients);
  if (scopeIds === null && user.role !== 'requester') {
    return {
      ...state,
      activeUserId: user.id,
      ...(user.role === 'master'
        ? {}
        : {
            externalIntegrations: [],
            integrationLogs: [],
          }),
    };
  }

  const scopeSet = new Set(scopeIds ?? []);
  const scopedClients = state.clients.filter((c) => scopeSet.has(c.id));
  const scopedContracts = state.contracts.filter((ctr) =>
    scopeSet.has(ctr.clientId)
  );

  const scopedTickets: Ticket[] = state.tickets
    .filter((t) => {
      return scopeSet.has(t.clientId);
    })
    .map((t) =>
      user.role === 'requester'
        ? {
            ...t,
            comments: t.comments.filter((c) => !c.isInternal),
          }
        : t
    );

  const scopedTicketIds = new Set(scopedTickets.map((t) => t.id));

  const scopedAssets = state.assets.filter(
    (a) => Boolean(a.clientId) && scopeSet.has(a.clientId as string)
  );
  const scopedAssetIds = new Set(scopedAssets.map((a) => a.id));

  const scopedRacks = state.racks.filter(
    (r) => Boolean(r.clientId) && scopeSet.has(r.clientId as string)
  );

  const scopedCatalog = state.catalog.filter(
    (item) => !item.clientId || scopeSet.has(item.clientId)
  );

  const scopedChanges = state.changes.filter(
    (ch) =>
      ch.affectedAssetIds.length === 0 ||
      ch.affectedAssetIds.some((aid) => scopedAssetIds.has(aid))
  );

  const scopedProblems = state.problems.filter((pr) =>
    pr.linkedTicketIds.some((tid) => scopedTicketIds.has(tid))
  );

  const scopedGovProcesses = state.governanceProcesses.filter((gp) =>
    scopeSet.has(gp.clientId)
  );
  const scopedGovIds = new Set(scopedGovProcesses.map((g) => g.id));
  const scopedGovLogs = state.governanceAuditLogs.filter((l) =>
    scopedGovIds.has(l.processId)
  );

  const scopedUsers = state.users.filter((u) => {
    if (u.id === user.id) return true;
    if (u.role === 'master') return false;
    if (u.clientId) return scopeSet.has(u.clientId);
    // Técnicos globais continuam visíveis apenas para referência de atribuição
    return u.role === 'agent';
  });

  const scopedEvents = state.monitoringEvents.filter((ev) =>
    scopedAssetIds.has(ev.assetId)
  );
  const scopedStatusComponents = state.statusComponents.filter(
    (sc) => !sc.clientId || scopeSet.has(sc.clientId)
  );
  const scopedLicenses = state.softwareLicenses.filter((l) =>
    scopeSet.has(l.clientId)
  );
  const scopedSsl = state.sslCertificates.filter((s) =>
    scopeSet.has(s.clientId)
  );

  const nextActiveClientFilter =
    state.activeClientFilter !== 'all' &&
    !scopeSet.has(state.activeClientFilter)
      ? 'all'
      : state.activeClientFilter;

  const scopedTierOverrides: Record<string, SupportTierModel[]> = {};
  if (state.supportTierModelsByClient) {
    for (const [cid, tiers] of Object.entries(state.supportTierModelsByClient)) {
      if (scopeSet.has(cid)) {
        scopedTierOverrides[cid] = tiers;
      }
    }
  }

  const scopedFeedPosts =
    user.role === 'requester'
      ? []
      : state.feedPosts.filter((p) => {
          // Usuário vinculado a uma empresa só vê publicações da própria empresa
          // (ou as suas); conversas da equipe interna não aparecem para clientes.
          if (p.authorId === user.id) return true;
          const author = state.users.find((u) => u.id === p.authorId);
          return Boolean(author?.clientId && scopeSet.has(author.clientId));
        });

  // Só notificações ligadas a algo da própria empresa. Avisos sem vínculo
  // (ou de módulos sem empresa) podem citar outros clientes e ficam de fora.
  const scopedNotifications = state.notifications.filter((n) => {
    if (!n.entityId) return false;
    if (n.module === 'tickets') return scopedTicketIds.has(n.entityId);
    if (n.module === 'cmdb') return scopedAssetIds.has(n.entityId);
    if (n.module === 'governance') return scopedGovIds.has(n.entityId);
    if (n.module === 'clients') return scopeSet.has(n.entityId);
    if (n.module === 'changes') {
      return scopedChanges.some((c) => c.id === n.entityId);
    }
    return false;
  });

  const scopedIntegrations =
    user.role === 'admin'
      ? (state.externalIntegrations ?? []).filter(
          (i) => !i.clientId || scopeSet.has(i.clientId)
        )
      : [];
  const scopedIntegrationLogs =
    user.role === 'admin'
      ? (state.integrationLogs ?? []).filter(
          (l) => !l.clientId || scopeSet.has(l.clientId)
        )
      : [];

  return {
    ...state,
    activeUserId: user.id,
    activeClientFilter: nextActiveClientFilter,
    clients: scopedClients,
    contracts: scopedContracts,
    users: scopedUsers,
    tickets: scopedTickets,
    assets: scopedAssets,
    racks: scopedRacks,
    catalog: scopedCatalog,
    changes: scopedChanges,
    problems: scopedProblems,
    governanceProcesses: scopedGovProcesses,
    governanceAuditLogs: scopedGovLogs,
    monitoringEvents: scopedEvents,
    statusComponents: scopedStatusComponents,
    softwareLicenses: scopedLicenses,
    sslCertificates: scopedSsl,
    externalIntegrations: scopedIntegrations,
    integrationLogs: scopedIntegrationLogs,
    supportTierModelsByClient: scopedTierOverrides,
    feedPosts: scopedFeedPosts,
    notifications: scopedNotifications,
  };
}

function mergeNotificationsScoped(
  currentAll: AppNotification[],
  incomingScoped: AppNotification[],
  isNotificationInScope: (n: AppNotification) => boolean
): AppNotification[] {
  const outside = currentAll.filter((n) => !isNotificationInScope(n));
  const outsideIds = new Set(outside.map((n) => n.id));
  const readById = new Map<string, boolean>();
  for (const n of incomingScoped) {
    if (!outsideIds.has(n.id)) {
      readById.set(n.id, Boolean(n.read));
    }
  }
  const currentScopedIds = new Set(
    currentAll.filter(isNotificationInScope).map((n) => n.id)
  );
  const updatedCurrentScoped = currentAll
    .filter(isNotificationInScope)
    .map((n) =>
      readById.has(n.id) ? { ...n, read: readById.get(n.id)! } : n
    );
  const addedScoped = incomingScoped.filter(
    (n) => !outsideIds.has(n.id) && !currentScopedIds.has(n.id)
  );
  return [...addedScoped, ...updatedCurrentScoped, ...outside].slice(0, 80);
}

function mergeByScope<T extends { id: string }>(
  currentAll: T[],
  incomingScoped: T[],
  belongsToScope: (item: T) => boolean,
  canAcceptNew: (item: T) => boolean
): T[] {
  const outsideScope = currentAll.filter((item) => !belongsToScope(item));
  const outsideScopeIds = new Set(outsideScope.map((i) => i.id));
  const currentScopedIds = new Set(
    currentAll.filter(belongsToScope).map((i) => i.id)
  );
  const seenIds = new Set<string>(outsideScopeIds);
  const validIncoming: T[] = [];
  for (const item of incomingScoped) {
    if (!item || typeof item.id !== 'string') continue;
    if (outsideScopeIds.has(item.id) || seenIds.has(item.id)) continue;
    if (currentScopedIds.has(item.id) || canAcceptNew(item)) {
      seenIds.add(item.id);
      validIncoming.push(item);
    }
  }
  return [...validIncoming, ...outsideScope];
}

/**
 * Aplica atualizações de workspace enviadas pelo cliente preservando
 * estritamente o isolamento multi-tenant e as restrições do perfil no servidor.
 */
export function mergeScopedWorkspaceUpdate(
  currentFull: ItsmWorkspaceState,
  incoming: ItsmWorkspaceState,
  user: UserProfile
): ItsmWorkspaceState {
  if (user.role === 'master') {
    return {
      ...incoming,
      activeUserId: user.id,
      clients: incoming.clients.map((c) => ({
        ...c,
        logoUrl: sanitizeSafeImageSrc(c.logoUrl),
      })),
      users: incoming.users.map((u) => ({
        ...u,
        avatarUrl: sanitizeSafeImageSrc(u.avatarUrl),
      })),
    };
  }

  const scopeIds = resolveCompanyScopeIds(user, currentFull.clients);

  // Solicitante (Cliente): cria chamados próprios e envia respostas públicas / CSAT nos chamados da sua unidade
  if (user.role === 'requester') {
    const scopeSet = new Set(scopeIds ?? []);
    const currentTicketMap = new Map(currentFull.tickets.map((t) => [t.id, t]));
    const scopedTicketIds = new Set(
      currentFull.tickets
        .filter((t) => scopeSet.has(t.clientId))
        .map((t) => t.id)
    );
    const mergedTickets = mergeByScope(
      currentFull.tickets,
      incoming.tickets.map((t) => {
        const prev = currentTicketMap.get(t.id);
        if (!prev) {
          // Novo chamado criado pelo solicitante recebe estado inicial seguro no servidor
          return {
            ...t,
            requesterId: user.id,
            status: 'new' as const,
            assigneeId: null,
            resolvedAt: null,
            firstRespondedAt: null,
            relatedProblemId: null,
            relatedChangeId: null,
            comments: [],
          };
        }
        // Preserva notas internas e impede alteração direta de campos operacionais pelo perfil Cliente
        const internalComments = prev.comments.filter((c) => c.isInternal);
        const prevPublicIds = new Set(
          prev.comments.filter((c) => !c.isInternal).map((c) => c.id)
        );
        const prevPublicComments = prev.comments.filter((c) => !c.isInternal);
        const addedPublicComments = t.comments
          .filter((c) => !c.isInternal && !prevPublicIds.has(c.id))
          .map((c) => ({
            ...c,
            isInternal: false,
            authorId: user.id,
            authorName: user.name,
          }));

        const prevHistoryIds = new Set(prev.history.map((h) => h.id));
        const addedHistory = t.history.filter(
          (h) => !prevHistoryIds.has(h.id)
        );

        return {
          ...prev,
          updatedAt:
            addedPublicComments.length > 0 || (!prev.csat && t.csat)
              ? t.updatedAt
              : prev.updatedAt,
          csat: !prev.csat && t.csat ? t.csat : prev.csat,
          comments: [
            ...prevPublicComments,
            ...addedPublicComments,
            ...internalComments,
          ].sort(
            (a, b) =>
              new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          ),
          history: [...prev.history, ...addedHistory],
        };
      }),
      (t) => scopeSet.has(t.clientId),
      (t) => scopeSet.has(t.clientId) && t.requesterId === user.id
    );

    const updatedTicketIds = new Set(
      mergedTickets
        .filter((t) => scopeSet.has(t.clientId))
        .map((t) => t.id)
    );

    return {
      ...currentFull,
      activeUserId: user.id,
      tickets: mergedTickets,
      notifications: mergeNotificationsScoped(
        currentFull.notifications,
        incoming.notifications,
        (n) =>
          n.module === 'tickets' &&
          Boolean(n.entityId) &&
          (scopedTicketIds.has(n.entityId!) || updatedTicketIds.has(n.entityId!))
      ),
      externalIntegrations: currentFull.externalIntegrations,
      integrationLogs: currentFull.integrationLogs,
      feedPosts: currentFull.feedPosts,
    };
  }

  // Usuário Técnico (agent): abre e opera chamados, ativos, problemas, mudanças e KB,
  // sem alterar carteira de clientes, contratos, SLAs globais, regras de sistema ou usuários.
  if (user.role === 'agent') {
    if (scopeIds === null) {
      return {
        ...currentFull,
        activeUserId: user.id,
        activeClientFilter: incoming.activeClientFilter,
        shiftStartedAt: incoming.shiftStartedAt,
        shiftAccumulatedSeconds: incoming.shiftAccumulatedSeconds,
        tickets: incoming.tickets,
        assets: incoming.assets,
        racks: incoming.racks,
        changes: incoming.changes,
        problems: incoming.problems,
        articles: incoming.articles,
        feedPosts: incoming.feedPosts,
        notifications: incoming.notifications,
        statusComponents: incoming.statusComponents,
      };
    }
    const scopeSet = new Set(scopeIds);
    const scopedTicketIds = new Set(
      currentFull.tickets
        .filter((t) => scopeSet.has(t.clientId))
        .map((t) => t.id)
    );
    const scopedAssetIds = new Set(
      currentFull.assets
        .filter((a) => Boolean(a.clientId) && scopeSet.has(a.clientId as string))
        .map((a) => a.id)
    );
    return {
      ...currentFull,
      activeUserId: user.id,
      tickets: mergeByScope(
        currentFull.tickets,
        incoming.tickets,
        (t) => scopeSet.has(t.clientId),
        (t) => scopeSet.has(t.clientId)
      ),
      assets: mergeByScope(
        currentFull.assets,
        incoming.assets,
        (a) => Boolean(a.clientId) && scopeSet.has(a.clientId as string),
        (a) => Boolean(a.clientId) && scopeSet.has(a.clientId as string)
      ),
      feedPosts: mergeByScope(
        currentFull.feedPosts,
        incoming.feedPosts,
        (p) => {
          const author = currentFull.users.find((u) => u.id === p.authorId);
          return Boolean(author?.clientId && scopeSet.has(author.clientId));
        },
        (p) => p.authorId === user.id
      ),
      notifications: mergeNotificationsScoped(
        currentFull.notifications,
        incoming.notifications,
        (n) =>
          (n.module === 'tickets' && Boolean(n.entityId && scopedTicketIds.has(n.entityId))) ||
          (n.module === 'cmdb' && Boolean(n.entityId && scopedAssetIds.has(n.entityId))) ||
          (n.module === 'clients' && Boolean(n.entityId && scopeSet.has(n.entityId)))
      ),
      externalIntegrations: currentFull.externalIntegrations,
      integrationLogs: currentFull.integrationLogs,
    };
  }

  // Administrador da Empresa (admin): gerencia apenas sua Matriz + Filiais
  const scopeSet = new Set(scopeIds ?? []);

  // Permite criar novas Filiais desde que parentClientId pertença ao seu grupo Matriz
  // e que o ID não colida com nenhuma empresa de outro tenant
  const outsideClientIds = new Set(
    currentFull.clients.filter((c) => !scopeSet.has(c.id)).map((c) => c.id)
  );
  const incomingAllowedClientIds = new Set(scopeSet);
  for (const c of incoming.clients) {
    if (
      c &&
      typeof c.id === 'string' &&
      !outsideClientIds.has(c.id) &&
      c.parentClientId &&
      scopeSet.has(c.parentClientId)
    ) {
      incomingAllowedClientIds.add(c.id);
    }
  }

  const mergedClients = mergeByScope(
    currentFull.clients,
    incoming.clients.map((c) => {
      const safeLogo = sanitizeSafeImageSrc(c.logoUrl);
      // Impede admin de mudar parentClientId para fora da sua Matriz
      if (!scopeSet.has(c.id) && c.parentClientId && scopeSet.has(c.parentClientId)) {
        return { ...c, logoUrl: safeLogo, companyType: 'filial' as const };
      }
      return { ...c, logoUrl: safeLogo };
    }),
    (c) => scopeSet.has(c.id),
    (c) => Boolean(c.parentClientId && scopeSet.has(c.parentClientId))
  );

  const currentUsersById = new Map(currentFull.users.map((u) => [u.id, u]));
  const mergedUsers = mergeByScope(
    currentFull.users,
    incoming.users
      .filter((u) => u.role !== 'master')
      .map((u) => {
        const safeAvatar = sanitizeSafeImageSrc(u.avatarUrl);
        // O admin nunca tira um usuário da sua empresa nem cria técnico sem
        // empresa (que veria todos os clientes): fora do escopo, a empresa
        // volta a ser a anterior ou a do próprio admin.
        if (!u.clientId || !incomingAllowedClientIds.has(u.clientId)) {
          const prev = currentUsersById.get(u.id);
          const fallback =
            prev?.clientId && scopeSet.has(prev.clientId)
              ? prev.clientId
              : user.clientId;
          return { ...u, avatarUrl: safeAvatar, clientId: fallback };
        }
        return { ...u, avatarUrl: safeAvatar };
      }),
    (u) => Boolean(u.clientId && scopeSet.has(u.clientId)),
    (u) =>
      u.role !== 'master' &&
      Boolean(u.clientId && incomingAllowedClientIds.has(u.clientId))
  );

  const currentScopedAssets = new Set(
    currentFull.assets
      .filter((a) => Boolean(a.clientId) && scopeSet.has(a.clientId as string))
      .map((a) => a.id)
  );
  const scopedTicketIds = new Set(
    currentFull.tickets
      .filter((t) => scopeSet.has(t.clientId))
      .map((t) => t.id)
  );
  const safeActiveClientFilter =
    incoming.activeClientFilter === 'all' ||
    incomingAllowedClientIds.has(incoming.activeClientFilter)
      ? incoming.activeClientFilter
      : 'all';

  return {
    ...currentFull,
    activeUserId: user.id,
    activeClientFilter: safeActiveClientFilter,
    shiftStartedAt: incoming.shiftStartedAt,
    shiftAccumulatedSeconds: incoming.shiftAccumulatedSeconds,
    clients: mergedClients,
    contracts: mergeByScope(
      currentFull.contracts,
      incoming.contracts,
      (ctr) => scopeSet.has(ctr.clientId),
      (ctr) => incomingAllowedClientIds.has(ctr.clientId)
    ),
    users: mergedUsers,
    tickets: mergeByScope(
      currentFull.tickets,
      incoming.tickets,
      (t) => scopeSet.has(t.clientId),
      (t) => incomingAllowedClientIds.has(t.clientId)
    ),
    assets: mergeByScope(
      currentFull.assets,
      incoming.assets,
      (a) => Boolean(a.clientId) && scopeSet.has(a.clientId as string),
      (a) =>
        Boolean(a.clientId) && incomingAllowedClientIds.has(a.clientId as string)
    ),
    racks: mergeByScope(
      currentFull.racks,
      incoming.racks,
      (r) => Boolean(r.clientId) && scopeSet.has(r.clientId as string),
      (r) =>
        Boolean(r.clientId) && incomingAllowedClientIds.has(r.clientId as string)
    ),
    catalog: mergeByScope(
      currentFull.catalog,
      incoming.catalog,
      (item) => Boolean(item.clientId) && scopeSet.has(item.clientId as string),
      (item) =>
        Boolean(item.clientId) &&
        incomingAllowedClientIds.has(item.clientId as string)
    ),
    changes: (() => {
      const incomingScopedAssets = new Set(
        incoming.assets
          .filter(
            (a) =>
              Boolean(a.clientId) &&
              incomingAllowedClientIds.has(a.clientId as string)
          )
          .map((a) => a.id)
      );
      return mergeByScope(
        currentFull.changes,
        incoming.changes,
        (ch) => ch.affectedAssetIds.some((aid) => currentScopedAssets.has(aid)),
        (ch) => ch.affectedAssetIds.some((aid) => incomingScopedAssets.has(aid))
      );
    })(),
    statusComponents: mergeByScope(
      currentFull.statusComponents,
      incoming.statusComponents,
      (sc) => Boolean(sc.clientId) && scopeSet.has(sc.clientId as string),
      (sc) =>
        Boolean(sc.clientId) &&
        incomingAllowedClientIds.has(sc.clientId as string)
    ),
    softwareLicenses: mergeByScope(
      currentFull.softwareLicenses,
      incoming.softwareLicenses,
      (l) => scopeSet.has(l.clientId),
      (l) => incomingAllowedClientIds.has(l.clientId)
    ),
    sslCertificates: mergeByScope(
      currentFull.sslCertificates,
      incoming.sslCertificates,
      (s) => scopeSet.has(s.clientId),
      (s) => incomingAllowedClientIds.has(s.clientId)
    ),
    supportTierModels: currentFull.supportTierModels,
    supportTierModelsByClient: (() => {
      const nextMap: Record<string, SupportTierModel[]> = {
        ...(currentFull.supportTierModelsByClient ?? {}),
      };
      // Remove ou atualiza apenas chaves pertencentes ao grupo Matriz+Filiais deste administrador
      for (const cid of incomingAllowedClientIds) {
        if (
          incoming.supportTierModelsByClient &&
          Array.isArray(incoming.supportTierModelsByClient[cid]) &&
          incoming.supportTierModelsByClient[cid].length > 0
        ) {
          nextMap[cid] = incoming.supportTierModelsByClient[cid];
        } else if (
          incoming.supportTierModelsByClient &&
          !Object.prototype.hasOwnProperty.call(
            incoming.supportTierModelsByClient,
            cid
          )
        ) {
          delete nextMap[cid];
        }
      }
      return nextMap;
    })(),
    feedPosts: mergeByScope(
      currentFull.feedPosts,
      incoming.feedPosts,
      (p) => {
        const author = currentFull.users.find((u) => u.id === p.authorId);
        return Boolean(author?.clientId && scopeSet.has(author.clientId));
      },
      (p) => {
        const author = mergedUsers.find((u) => u.id === p.authorId);
        return Boolean(
          author?.clientId && incomingAllowedClientIds.has(author.clientId)
        );
      }
    ),
    notifications: mergeNotificationsScoped(
      currentFull.notifications,
      incoming.notifications,
      (n) =>
        (n.module === 'tickets' && Boolean(n.entityId && scopedTicketIds.has(n.entityId))) ||
        (n.module === 'cmdb' && Boolean(n.entityId && currentScopedAssets.has(n.entityId))) ||
        (n.module === 'clients' && Boolean(n.entityId && incomingAllowedClientIds.has(n.entityId)))
    ),
    externalIntegrations: mergeByScope(
      currentFull.externalIntegrations ?? [],
      incoming.externalIntegrations ?? [],
      (item) => Boolean(item.clientId) && scopeSet.has(item.clientId as string),
      (item) =>
        Boolean(item.clientId) &&
        incomingAllowedClientIds.has(item.clientId as string)
    ),
    integrationLogs: mergeByScope(
      currentFull.integrationLogs ?? [],
      incoming.integrationLogs ?? [],
      (item) => Boolean(item.clientId) && scopeSet.has(item.clientId as string),
      (item) =>
        Boolean(item.clientId) &&
        incomingAllowedClientIds.has(item.clientId as string)
    ).slice(0, 120),
  };
}
