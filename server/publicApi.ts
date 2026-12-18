/**
 * API pública v1 (/api/v1) para outros sistemas se integrarem ao Vértice.
 *
 * Autenticação: `Authorization: Bearer vtx_...` ou `X-API-Key: vtx_...`.
 * A API ignora cookies de sessão, então não há risco de CSRF a partir do
 * navegador. Chaves limitadas a uma empresa só enxergam essa empresa e suas
 * filiais, e não veem notas internas.
 */
import express from 'express';
import type {
  AppNotification,
  ImpactLevel,
  ItsmWorkspaceState,
  PriorityLevel,
  Ticket,
  TicketStatus,
  TicketType,
  UrgencyLevel,
} from '../src/types/itsm.ts';
import { calculateItilPriority, computeSlaDates, TICKET_STATUS_LABELS } from '../src/utils/itil.ts';
import { resolveCompanyScopeIds } from '../src/utils/rbac.ts';
import { type ApiKeyRecord, type ApiScope, verifyApiKeyToken } from './apiKeys.ts';
import { buildOpenApiSpec, renderApiDocsHtml } from './publicApiSpec.ts';

export interface PublicApiDeps {
  loadState: () => ItsmWorkspaceState;
  /** Grava o novo estado e avisa as telas abertas. Devolve a revisão. */
  saveState: (next: ItsmWorkspaceState, summary: string) => number;
  /** Limite de requisições por minuto por chave (padrão 120). */
  rateLimitPerMinute?: number;
}

const TICKET_TYPES: TicketType[] = ['incident', 'request', 'problem', 'change'];
const TICKET_STATUSES: TicketStatus[] = ['new', 'triage', 'in_progress', 'waiting_user', 'resolved', 'closed'];
const IMPACTS: ImpactLevel[] = ['low', 'medium', 'high', 'enterprise'];
const URGENCIES: UrgencyLevel[] = ['low', 'medium', 'high', 'critical'];
const PRIORITIES: PriorityLevel[] = ['P1', 'P2', 'P3', 'P4'];
const TYPE_PREFIX: Record<TicketType, string> = { incident: 'INC', request: 'REQ', problem: 'PRB', change: 'CHG' };

type ApiLocals = { apiKey: ApiKeyRecord; scopeIds: string[] | null };

class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

function fail(res: express.Response, status: number, code: string, message: string) {
  res.status(status).json({ error: message, code });
}

function readToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && /^Bearer\s+/i.test(header)) {
    return header.replace(/^Bearer\s+/i, '').trim();
  }
  const apiKey = req.headers['x-api-key'];
  return typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : null;
}

function locals(res: express.Response): ApiLocals {
  return res.locals as ApiLocals;
}

function inScope(scopeIds: string[] | null, clientId: string | null | undefined): boolean {
  if (scopeIds === null) return true;
  return Boolean(clientId) && scopeIds.includes(clientId!);
}

function requireScope(scope: ApiScope): express.RequestHandler {
  return (_req, res, next) => {
    if (!locals(res).apiKey.scopes.includes(scope)) {
      fail(res, 403, 'insufficient_scope', `Esta chave não tem a permissão "${scope}".`);
      return;
    }
    next();
  };
}

function parsePaging(query: express.Request['query']): { page: number; pageSize: number } {
  const page = Math.max(1, Number.parseInt(String(query.page ?? '1'), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(query.pageSize ?? '25'), 10) || 25));
  return { page, pageSize };
}

function paginate<T>(items: T[], query: express.Request['query']) {
  const { page, pageSize } = parsePaging(query);
  return {
    data: items.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    total: items.length,
  };
}

function listParam(value: unknown): string[] | null {
  if (value === undefined || value === '') return null;
  return String(value)
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function optionalString(body: Record<string, unknown>, field: string, max: number): string | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ApiError(400, 'invalid_field', `"${field}" deve ser texto.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ApiError(400, 'invalid_field', `"${field}" aceita até ${max} caracteres.`);
  return trimmed;
}

function optionalEnum<T extends string>(body: Record<string, unknown>, field: string, allowed: readonly T[]): T | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ApiError(400, 'invalid_field', `"${field}" deve ser um de: ${allowed.join(', ')}.`);
  }
  return value as T;
}

/** Chamado como sai na API: sem notas internas para chaves de empresa. */
function presentTicket(ticket: Ticket, scopeIds: string[] | null): Ticket {
  if (scopeIds === null) return ticket;
  return { ...ticket, comments: ticket.comments.filter((c) => !c.isInternal) };
}

function findTicket(state: ItsmWorkspaceState, idOrCode: string, scopeIds: string[] | null): Ticket {
  const needle = idOrCode.trim();
  const ticket = state.tickets.find((t) => t.id === needle || t.code.toLowerCase() === needle.toLowerCase());
  if (!ticket || !inScope(scopeIds, ticket.clientId)) {
    throw new ApiError(404, 'not_found', `Chamado "${needle}" não encontrado.`);
  }
  return ticket;
}

function nextTicketCode(state: ItsmWorkspaceState, type: TicketType, now: Date): string {
  let maxNum = 150 + state.tickets.length;
  for (const t of state.tickets) {
    const m = /-(\d+)$/.exec(t.code);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `${TYPE_PREFIX[type]}-${now.getFullYear()}-${String(maxNum + 1).padStart(4, '0')}`;
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function actorName(key: ApiKeyRecord): string {
  return `API · ${key.name}`;
}

// ---------------------------------------------------------------------------
// Limite de requisições (janela de 1 minuto por chave, em memória)
// ---------------------------------------------------------------------------
function createRateLimiter(limit: number) {
  const windows = new Map<string, { start: number; count: number }>();
  return (keyId: string, res: express.Response): boolean => {
    const now = Date.now();
    let w = windows.get(keyId);
    if (!w || now - w.start >= 60_000) {
      w = { start: now, count: 0 };
      windows.set(keyId, w);
    }
    w.count += 1;
    const remaining = Math.max(0, limit - w.count);
    const resetSec = Math.ceil((w.start + 60_000 - now) / 1000);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetSec));
    if (w.count > limit) {
      res.setHeader('Retry-After', String(resetSec));
      return false;
    }
    return true;
  };
}

export function createPublicApiRouter(deps: PublicApiDeps): express.Router {
  const router = express.Router();
  const allowRequest = createRateLimiter(deps.rateLimitPerMinute ?? 120);

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Rotas abertas: documentação e saúde.
  router.get('/openapi.json', (req, res) => {
    res.json(buildOpenApiSpec(`${req.protocol}://${req.get('host')}/api/v1`));
  });
  router.get('/docs', (req, res) => {
    res.type('html').send(renderApiDocsHtml(buildOpenApiSpec(`${req.protocol}://${req.get('host')}/api/v1`)));
  });
  router.get('/health', (_req, res) => {
    res.json({ ok: true, version: 'v1', time: new Date().toISOString() });
  });

  // Daqui para baixo, só com chave.
  router.use((req, res, next) => {
    const token = readToken(req);
    if (!token) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="vertice-api"');
      fail(res, 401, 'missing_api_key', 'Envie a chave no cabeçalho "Authorization: Bearer <chave>" ou "X-API-Key".');
      return;
    }
    const check = verifyApiKeyToken(token);
    if (!check.ok) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="vertice-api", error="invalid_token"');
      fail(res, 401, 'invalid_api_key', check.error);
      return;
    }
    if (!allowRequest(check.key.id, res)) {
      fail(res, 429, 'rate_limited', 'Limite de requisições por minuto atingido. Tente de novo em instantes.');
      return;
    }
    const state = deps.loadState();
    const scopeIds = check.key.clientId
      ? resolveCompanyScopeIds({ role: 'admin', clientId: check.key.clientId }, state.clients)
      : null;
    Object.assign(res.locals, { apiKey: check.key, scopeIds } satisfies ApiLocals);
    next();
  });

  router.get('/me', (_req, res) => {
    const { apiKey, scopeIds } = locals(res);
    res.json({
      id: apiKey.id,
      name: apiKey.name,
      scopes: apiKey.scopes,
      clientId: apiKey.clientId,
      clientIds: scopeIds,
      expiresAt: apiKey.expiresAt,
    });
  });

  // ------------------------------- Chamados -------------------------------
  router.get('/tickets', requireScope('tickets:read'), (req, res) => {
    const { scopeIds } = locals(res);
    const state = deps.loadState();
    const statuses = listParam(req.query.status);
    const priorities = listParam(req.query.priority);
    const types = listParam(req.query.type);
    const clientIds = listParam(req.query.clientId);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const externalRef = typeof req.query.externalRef === 'string' ? req.query.externalRef : null;
    const updatedSince = typeof req.query.updatedSince === 'string' ? Date.parse(req.query.updatedSince) : NaN;
    if (typeof req.query.updatedSince === 'string' && Number.isNaN(updatedSince)) {
      fail(res, 400, 'invalid_field', '"updatedSince" deve ser uma data ISO 8601.');
      return;
    }

    const items = state.tickets
      .filter((t) => inScope(scopeIds, t.clientId))
      .filter((t) => !statuses || statuses.includes(t.status))
      .filter((t) => !priorities || priorities.includes(t.priority))
      .filter((t) => !types || types.includes(t.type))
      .filter((t) => !clientIds || clientIds.includes(t.clientId))
      .filter((t) => !externalRef || t.externalRef === externalRef)
      .filter((t) => Number.isNaN(updatedSince) || Date.parse(t.updatedAt) >= updatedSince)
      .filter((t) => !q || `${t.code} ${t.title} ${t.description}`.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((t) => presentTicket(t, scopeIds));

    res.json(paginate(items, req.query));
  });

  router.get('/tickets/:idOrCode', requireScope('tickets:read'), (req, res) => {
    const { scopeIds } = locals(res);
    const ticket = findTicket(deps.loadState(), req.params.idOrCode, scopeIds);
    res.json(presentTicket(ticket, scopeIds));
  });

  router.post('/tickets', requireScope('tickets:write'), (req, res) => {
    const { apiKey, scopeIds } = locals(res);
    const state = deps.loadState();
    const body = (req.body ?? {}) as Record<string, unknown>;

    const title = optionalString(body, 'title', 160);
    if (!title) throw new ApiError(400, 'invalid_field', 'Informe "title".');
    const description = optionalString(body, 'description', 20_000) ?? '';
    const type = optionalEnum(body, 'type', TICKET_TYPES) ?? 'incident';
    const impact = optionalEnum(body, 'impact', IMPACTS) ?? 'medium';
    const urgency = optionalEnum(body, 'urgency', URGENCIES) ?? 'medium';
    const priorityOverride = optionalEnum(body, 'priority', PRIORITIES);
    const category = optionalString(body, 'category', 80) || 'Geral';
    const subcategory = optionalString(body, 'subcategory', 80) || 'Integração via API';
    const externalRef = optionalString(body, 'externalRef', 200) || null;
    const requesterId = optionalString(body, 'requesterId', 120);
    const requesterEmail = optionalString(body, 'requesterEmail', 200)?.toLowerCase();
    const bodyClientId = optionalString(body, 'clientId', 120);
    const groupId = optionalString(body, 'groupId', 120);
    const assetId = optionalString(body, 'assetId', 120);

    let requester = requesterId
      ? state.users.find((u) => u.id === requesterId)
      : requesterEmail
        ? state.users.find((u) => u.email.toLowerCase() === requesterEmail)
        : undefined;
    if ((requesterId || requesterEmail) && !requester) {
      throw new ApiError(422, 'requester_not_found', 'Solicitante não encontrado. Confira "requesterId" ou "requesterEmail".');
    }
    if (requester && requester.role === 'requester' && !inScope(scopeIds, requester.clientId)) {
      throw new ApiError(403, 'out_of_scope', 'Solicitante pertence a uma empresa fora do escopo desta chave.');
    }

    const clientId = bodyClientId ?? requester?.clientId ?? apiKey.clientId ?? undefined;
    if (!clientId) {
      throw new ApiError(400, 'invalid_field', 'Informe "clientId" ou um solicitante vinculado a uma empresa.');
    }
    if (!state.clients.some((c) => c.id === clientId)) {
      throw new ApiError(422, 'client_not_found', `Empresa "${clientId}" não encontrada.`);
    }
    if (!inScope(scopeIds, clientId)) {
      throw new ApiError(403, 'out_of_scope', 'Empresa fora do escopo desta chave.');
    }

    if (!requester) {
      requester =
        state.users.find((u) => u.clientId === clientId && u.role === 'requester') ??
        state.users.find((u) => u.clientId === clientId);
      if (!requester) {
        throw new ApiError(400, 'invalid_field', 'A empresa não tem usuários. Informe "requesterEmail" de um usuário cadastrado.');
      }
    }

    if (externalRef) {
      const existing = state.tickets.find((t) => t.externalRef === externalRef && t.clientId === clientId);
      if (existing) {
        res.status(200).json({ ...presentTicket(existing, scopeIds), duplicate: true });
        return;
      }
    }

    if (groupId && !state.groups.some((g) => g.id === groupId)) {
      throw new ApiError(422, 'group_not_found', `Equipe "${groupId}" não encontrada.`);
    }
    if (assetId) {
      const asset = state.assets.find((a) => a.id === assetId || a.tag === assetId);
      if (!asset || (scopeIds !== null && !inScope(scopeIds, asset.clientId))) {
        throw new ApiError(422, 'asset_not_found', `Ativo "${assetId}" não encontrado.`);
      }
    }
    const resolvedAssetId = assetId
      ? state.assets.find((a) => a.id === assetId || a.tag === assetId)!.id
      : null;

    const now = new Date();
    const nowIso = now.toISOString();
    const priority = priorityOverride ?? calculateItilPriority(impact, urgency);
    const contract =
      state.contracts.find((c) => c.clientId === clientId && (c.status === 'active' || c.status === 'renewing')) ??
      state.contracts.find((c) => c.clientId === clientId);
    const policies = contract?.slaPolicies?.length ? contract.slaPolicies : state.slaPolicies;
    const sla = computeSlaDates(nowIso, priority, policies);

    const ticket: Ticket = {
      id: uid('tkt'),
      code: nextTicketCode(state, type, now),
      type,
      title,
      description,
      status: 'new',
      impact,
      urgency,
      priority,
      category,
      subcategory,
      requesterId: requester.id,
      clientId,
      contractId: contract?.id ?? null,
      assigneeId: null,
      groupId: groupId ?? state.groups[0]?.id ?? 'grp-n1',
      assetId: resolvedAssetId,
      relatedProblemId: null,
      relatedChangeId: null,
      channel: 'Portal',
      externalRef,
      slaResponseDueAt: sla.slaResponseDueAt,
      slaResolutionDueAt: sla.slaResolutionDueAt,
      firstRespondedAt: null,
      resolvedAt: null,
      timeSpentSeconds: 0,
      activeTimerStartedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      comments: [],
      tasks: [],
      history: [
        {
          id: uid('h'),
          actorName: actorName(apiKey),
          action: 'Chamado criado pela API',
          detail: `Prioridade ${priority}${externalRef ? ` · Ref. externa ${externalRef}` : ''}`,
          timestamp: nowIso,
        },
      ],
    };

    const next: ItsmWorkspaceState = {
      ...state,
      tickets: [ticket, ...state.tickets],
      notifications: [
        {
          id: uid('notif-api'),
          title: `Novo chamado pela API: ${ticket.code}`,
          message: `${ticket.title} (${apiKey.name})`,
          severity: priority === 'P1' ? 'critical' : 'info',
          module: 'tickets',
          entityId: ticket.id,
          createdAt: nowIso,
          read: false,
        } satisfies AppNotification,
        ...state.notifications,
      ].slice(0, 60),
    };
    deps.saveState(next, `${ticket.code} aberto pela API (${apiKey.name})`);
    res.status(201).location(`/api/v1/tickets/${ticket.id}`).json(presentTicket(ticket, scopeIds));
  });

  router.patch('/tickets/:idOrCode', requireScope('tickets:write'), (req, res) => {
    const { apiKey, scopeIds } = locals(res);
    const state = deps.loadState();
    const current = findTicket(state, req.params.idOrCode, scopeIds);
    const body = (req.body ?? {}) as Record<string, unknown>;

    const status = optionalEnum(body, 'status', TICKET_STATUSES);
    const priority = optionalEnum(body, 'priority', PRIORITIES);
    const externalRef = optionalString(body, 'externalRef', 200);
    const groupId = optionalString(body, 'groupId', 120);
    const assigneeRaw = body['assigneeId'];
    if (assigneeRaw !== undefined && assigneeRaw !== null && typeof assigneeRaw !== 'string') {
      throw new ApiError(400, 'invalid_field', '"assigneeId" deve ser texto ou null.');
    }
    const assigneeId = assigneeRaw as string | null | undefined;
    if (
      status === undefined &&
      priority === undefined &&
      externalRef === undefined &&
      groupId === undefined &&
      assigneeId === undefined
    ) {
      throw new ApiError(400, 'empty_patch', 'Nada para alterar. Campos aceitos: status, priority, assigneeId, groupId, externalRef.');
    }
    if (groupId && !state.groups.some((g) => g.id === groupId)) {
      throw new ApiError(422, 'group_not_found', `Equipe "${groupId}" não encontrada.`);
    }
    if (assigneeId) {
      const assignee = state.users.find((u) => u.id === assigneeId);
      if (!assignee || assignee.role === 'requester') {
        throw new ApiError(422, 'assignee_not_found', `Técnico "${assigneeId}" não encontrado.`);
      }
    }

    const nowIso = new Date().toISOString();
    const nextStatus = status ?? current.status;
    const nextPriority = priority ?? current.priority;
    const changes: string[] = [];

    let slaPausedAt = current.slaPausedAt ?? null;
    let slaPausedSeconds = current.slaPausedSeconds ?? 0;
    if (nextStatus !== current.status) {
      changes.push(`Status: ${TICKET_STATUS_LABELS[current.status]} -> ${TICKET_STATUS_LABELS[nextStatus]}`);
      if (nextStatus === 'waiting_user') {
        slaPausedAt = nowIso;
        changes.push('Relógio de SLA pausado');
      } else if (current.status === 'waiting_user') {
        if (current.slaPausedAt) {
          slaPausedSeconds += Math.max(0, Math.floor((Date.parse(nowIso) - Date.parse(current.slaPausedAt)) / 1000));
        }
        slaPausedAt = null;
        changes.push('Relógio de SLA retomado');
      }
    }

    let slaResponseDueAt = current.slaResponseDueAt;
    let slaResolutionDueAt = current.slaResolutionDueAt;
    if (nextPriority !== current.priority) {
      changes.push(`Prioridade: ${current.priority} -> ${nextPriority}`);
      const contract = state.contracts.find((c) => c.id === current.contractId);
      const policies = contract?.slaPolicies?.length ? contract.slaPolicies : state.slaPolicies;
      ({ slaResponseDueAt, slaResolutionDueAt } = computeSlaDates(current.createdAt, nextPriority, policies));
    }
    if (assigneeId !== undefined && assigneeId !== current.assigneeId) {
      const name = assigneeId ? state.users.find((u) => u.id === assigneeId)?.name : null;
      changes.push(`Responsável: ${name ?? 'Não atribuído'}`);
    }
    if (groupId && groupId !== current.groupId) {
      changes.push(`Equipe: ${state.groups.find((g) => g.id === groupId)?.name ?? groupId}`);
    }
    if (externalRef !== undefined && externalRef !== (current.externalRef ?? '')) {
      changes.push(`Ref. externa: ${externalRef || '(removida)'}`);
    }

    const resolvedAt =
      nextStatus === 'resolved' || nextStatus === 'closed'
        ? current.resolvedAt ?? nowIso
        : status
          ? null
          : current.resolvedAt;
    const firstRespondedAt =
      !current.firstRespondedAt && (nextStatus === 'in_progress' || nextStatus === 'resolved' || assigneeId)
        ? nowIso
        : current.firstRespondedAt;

    const updated: Ticket = {
      ...current,
      status: nextStatus,
      priority: nextPriority,
      assigneeId: assigneeId !== undefined ? assigneeId : current.assigneeId,
      groupId: groupId || current.groupId,
      externalRef: externalRef !== undefined ? externalRef || null : current.externalRef ?? null,
      slaPausedAt,
      slaPausedSeconds,
      slaResponseDueAt,
      slaResolutionDueAt,
      resolvedAt,
      firstRespondedAt,
      updatedAt: nowIso,
      history:
        changes.length > 0
          ? [
              ...current.history,
              {
                id: uid('h'),
                actorName: actorName(apiKey),
                action: 'Chamado atualizado pela API',
                detail: changes.join(' · '),
                timestamp: nowIso,
              },
            ]
          : current.history,
    };

    if (changes.length > 0) {
      deps.saveState(
        { ...state, tickets: state.tickets.map((t) => (t.id === current.id ? updated : t)) },
        `${current.code} atualizado pela API (${apiKey.name})`
      );
    }
    res.json(presentTicket(changes.length > 0 ? updated : current, scopeIds));
  });

  router.post('/tickets/:idOrCode/comments', requireScope('tickets:write'), (req, res) => {
    const { apiKey, scopeIds } = locals(res);
    const state = deps.loadState();
    const current = findTicket(state, req.params.idOrCode, scopeIds);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const content = optionalString(body, 'content', 20_000);
    if (!content) throw new ApiError(400, 'invalid_field', 'Informe "content".');
    const isInternal = body['isInternal'] === true;
    if (isInternal && scopeIds !== null) {
      throw new ApiError(403, 'out_of_scope', 'Chaves de empresa não podem gravar notas internas.');
    }
    const authorName = optionalString(body, 'authorName', 120) || actorName(apiKey);

    const nowIso = new Date().toISOString();
    const comment = {
      id: uid('c'),
      authorId: `api:${apiKey.id}`,
      authorName,
      authorRole: 'Integração via API',
      isInternal,
      content,
      createdAt: nowIso,
    };
    const updated: Ticket = {
      ...current,
      updatedAt: nowIso,
      comments: [...current.comments, comment],
      history: [
        ...current.history,
        {
          id: uid('h'),
          actorName: actorName(apiKey),
          action: isInternal ? 'Adicionou nota interna pela API' : 'Adicionou comentário pela API',
          timestamp: nowIso,
        },
      ],
    };
    deps.saveState(
      { ...state, tickets: state.tickets.map((t) => (t.id === current.id ? updated : t)) },
      `Comentário em ${current.code} pela API (${apiKey.name})`
    );
    res.status(201).json(comment);
  });

  // -------------------------------- Ativos --------------------------------
  router.get('/assets', requireScope('assets:read'), (req, res) => {
    const { scopeIds } = locals(res);
    const state = deps.loadState();
    const types = listParam(req.query.type);
    const statuses = listParam(req.query.status);
    const clientIds = listParam(req.query.clientId);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const items = state.assets
      .filter((a) => inScope(scopeIds, a.clientId))
      .filter((a) => !types || types.includes(a.type))
      .filter((a) => !statuses || statuses.includes(a.status))
      .filter((a) => !clientIds || (a.clientId != null && clientIds.includes(a.clientId)))
      .filter((a) => !q || `${a.tag} ${a.name} ${a.hostname ?? ''} ${a.serialNumber ?? ''} ${a.ipOrEndpoint}`.toLowerCase().includes(q))
      .sort((a, b) => a.tag.localeCompare(b.tag));
    res.json(paginate(items, req.query));
  });

  router.get('/assets/:idOrTag', requireScope('assets:read'), (req, res) => {
    const { scopeIds } = locals(res);
    const needle = req.params.idOrTag;
    const asset = deps.loadState().assets.find((a) => a.id === needle || a.tag.toLowerCase() === needle.toLowerCase());
    if (!asset || !inScope(scopeIds, asset.clientId)) {
      throw new ApiError(404, 'not_found', `Ativo "${needle}" não encontrado.`);
    }
    res.json(asset);
  });

  // ------------------------------- Empresas -------------------------------
  router.get('/clients', requireScope('clients:read'), (req, res) => {
    const { scopeIds } = locals(res);
    const items = deps
      .loadState()
      .clients.filter((c) => inScope(scopeIds, c.id))
      .map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        legalName: c.legalName,
        cnpj: c.cnpj,
        segment: c.segment,
        companyType: c.companyType ?? 'matriz',
        parentClientId: c.parentClientId ?? null,
        serviceTier: c.serviceTier,
        status: c.status,
        supportHours: c.supportHours,
        createdAt: c.createdAt,
      }));
    res.json(paginate(items, req.query));
  });

  // ------------------------------- Usuários -------------------------------
  router.get('/users', requireScope('users:read'), (req, res) => {
    const { scopeIds } = locals(res);
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    const roles = listParam(req.query.role);
    const items = deps
      .loadState()
      .users.filter((u) => scopeIds === null || inScope(scopeIds, u.clientId))
      .filter((u) => !email || u.email.toLowerCase() === email)
      .filter((u) => !roles || roles.includes(u.role))
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        clientId: u.clientId ?? null,
        department: u.department,
        jobTitle: u.jobTitle,
        groupId: u.groupId ?? null,
      }));
    res.json(paginate(items, req.query));
  });

  router.use((_req, res) => {
    fail(res, 404, 'not_found', 'Rota não encontrada na API v1. Veja /api/v1/docs.');
  });

  router.use(publicApiErrorHandler);

  return router;
}

/** Respostas de erro da API em JSON (também cobre JSON malformado no corpo). */
export function publicApiErrorHandler(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction
): void {
  if (err instanceof ApiError) {
    fail(res, err.status, err.code, err.message);
    return;
  }
  const type = err && typeof err === 'object' ? (err as { type?: string }).type : undefined;
  if (type === 'entity.parse.failed') {
    fail(res, 400, 'invalid_json', 'Corpo da requisição não é um JSON válido.');
    return;
  }
  if (type === 'entity.too.large') {
    fail(res, 413, 'payload_too_large', 'Corpo da requisição grande demais.');
    return;
  }
  console.error('[api-v1] erro inesperado:', err instanceof Error ? err.message : err);
  fail(res, 500, 'internal_error', 'Erro interno ao processar a requisição.');
}
