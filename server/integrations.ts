import dns from 'node:dns/promises';
import net from 'node:net';
import { performance } from 'node:perf_hooks';
import type {
  AppNotification,
  ExternalIntegrationConnector,
  IntegrationEventLog,
  ItsmWorkspaceState,
  PriorityLevel,
  Ticket,
} from '../src/types/itsm.ts';
import { computeSlaDates } from '../src/utils/itil.ts';
import { getChannelSetting, isChannelSettingKey } from './alertChannelConfig.ts';
import {
  isBlockedTargetHost,
  isPrivateOrReservedIp,
} from './monitoringProbes.ts';

const ENV_KEY_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;

const RESTRICTED_PLATFORM_ENV_KEYS = new Set([
  'GEMINI_API_KEY',
  'VERTICE_MASTER_PASSWORD',
  'VERTICE_SESSION_SECRET',
  'SESSION_SECRET',
  'MICROSOFT_CLIENT_SECRET',
  'MICROSOFT_CLIENT_ID',
  'DATABASE_URL',
  'PGPASSWORD',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'PATH',
  'HOME',
  'USER',
]);

export function isSafeIntegrationSecretEnvKey(envKey: string): boolean {
  const clean = envKey.trim();
  if (!ENV_KEY_PATTERN.test(clean)) return false;
  if (RESTRICTED_PLATFORM_ENV_KEYS.has(clean)) return false;
  return true;
}

export function getIntegrationSecretReadiness(
  envKeys: string[]
): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const rawKey of envKeys) {
    if (typeof rawKey !== 'string') continue;
    const clean = rawKey.trim();
    if (!isSafeIntegrationSecretEnvKey(clean)) {
      if (clean) result[clean] = false;
      continue;
    }
    const val = isChannelSettingKey(clean) ? getChannelSetting(clean) : process.env[clean];
    result[clean] = typeof val === 'string' && val.trim().length > 0;
  }
  return result;
}

export function validateIntegrationApiUrl(rawUrl: string): {
  ok: boolean;
  error?: string;
  parsedUrl?: URL;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Informe a URL base HTTPS da API do conector.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'URL base da API inválida.' };
  }
  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Apenas endpoints HTTPS são permitidos para conectores externos.',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Não inclua usuário ou senha embutidos na URL da API.',
    };
  }
  const hostname = parsed.hostname.trim().toLowerCase();
  if (!hostname || isBlockedTargetHost(hostname)) {
    return {
      ok: false,
      error:
        'Host bloqueado pela política de segurança (endereços locais, privados ou metadata não são permitidos).',
    };
  }
  return { ok: true, parsedUrl: parsed };
}

export interface ConnectorHealthCheckOutcome {
  ok: boolean;
  status: 'ok' | 'warning' | 'error';
  message: string;
  latencyMs: number;
  secretConfigured: boolean;
  httpStatus?: number;
  logEntry: IntegrationEventLog;
}

export async function runConnectorHealthCheck(
  connector: ExternalIntegrationConnector
): Promise<ConnectorHealthCheckOutcome> {
  const nowIso = new Date().toISOString();
  const startedAt = performance.now();

  const safeEnvKey = isSafeIntegrationSecretEnvKey(connector.secretEnvKey);
  const secretKey = connector.secretEnvKey.trim();
  const secretValue = isChannelSettingKey(secretKey)
    ? getChannelSetting(secretKey)
    : process.env[secretKey];
  const secretConfigured =
    safeEnvKey && typeof secretValue === 'string' && secretValue.trim().length > 0;

  const urlCheck = validateIntegrationApiUrl(connector.baseApiUrl);
  if (!urlCheck.ok || !urlCheck.parsedUrl) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const message = urlCheck.error || 'URL de integração inválida.';
    return {
      ok: false,
      status: 'error',
      message,
      latencyMs,
      secretConfigured,
      logEntry: {
        id: `ilog-test-${Date.now()}`,
        connectorId: connector.id,
        connectorName: connector.name,
        provider: connector.provider,
        category: connector.category,
        direction: 'test',
        eventType: 'connectivity.check',
        status: 'error',
        summary: message,
        clientId: connector.clientId,
        latencyMs,
        timestamp: nowIso,
      },
    };
  }

  const parsedUrl = urlCheck.parsedUrl;
  let resolvedPublic = false;
  let dnsErrorNote = '';

  if (net.isIP(parsedUrl.hostname) !== 0) {
    if (isPrivateOrReservedIp(parsedUrl.hostname)) {
      const latencyMs = Math.round(performance.now() - startedAt);
      const message = 'IP de destino privado/reservado bloqueado pela política anti-SSRF.';
      return {
        ok: false,
        status: 'error',
        message,
        latencyMs,
        secretConfigured,
        logEntry: {
          id: `ilog-test-${Date.now()}`,
          connectorId: connector.id,
          connectorName: connector.name,
          provider: connector.provider,
          category: connector.category,
          direction: 'test',
          eventType: 'connectivity.check',
          status: 'error',
          summary: message,
          clientId: connector.clientId,
          latencyMs,
          timestamp: nowIso,
        },
      };
    }
    resolvedPublic = true;
  } else {
    try {
      const addresses = await dns.lookup(parsedUrl.hostname, {
        all: true,
        verbatim: true,
      });
      if (!addresses || addresses.length === 0) {
        dnsErrorNote = 'DNS não retornou registros para este domínio.';
      } else if (addresses.some((a) => isPrivateOrReservedIp(a.address))) {
        const latencyMs = Math.round(performance.now() - startedAt);
        const message =
          'Domínio resolve para faixa IP privada/reservada (bloqueado por segurança).';
        return {
          ok: false,
          status: 'error',
          message,
          latencyMs,
          secretConfigured,
          logEntry: {
            id: `ilog-test-${Date.now()}`,
            connectorId: connector.id,
            connectorName: connector.name,
            provider: connector.provider,
            category: connector.category,
            direction: 'test',
            eventType: 'connectivity.check',
            status: 'error',
            summary: message,
            clientId: connector.clientId,
            latencyMs,
            timestamp: nowIso,
          },
        };
      } else {
        resolvedPublic = true;
      }
    } catch {
      dnsErrorNote =
        'Resolução DNS externa indisponível neste ambiente de execução.';
    }
  }

  let httpStatus: number | undefined;
  let remoteReachable = false;
  let remoteNote = '';

  if (resolvedPublic) {
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(3000),
      });
      httpStatus = response.status;
      remoteReachable = true;
      remoteNote = `TLS/HTTPS respondeu HTTP ${response.status}.`;
    } catch {
      remoteNote =
        'Endpoint HTTPS validado; sem resposta externa direta dentro do timeout (3s).';
    }
  } else {
    remoteNote = dnsErrorNote || 'URL HTTPS validada.';
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  const credStatusText = secretConfigured
    ? `Credencial (${connector.secretEnvKey}) carregada no servidor.`
    : safeEnvKey
      ? `Variável ${connector.secretEnvKey} ainda não definida no servidor (pronto para webhook).`
      : `Nome de variável (${connector.secretEnvKey || 'indefinido'}) inválido.`;

  const status: 'ok' | 'warning' =
    remoteReachable && secretConfigured ? 'ok' : 'warning';
  const message = `${remoteNote} ${credStatusText}`;

  return {
    ok: true,
    status,
    message,
    latencyMs,
    secretConfigured,
    httpStatus,
    logEntry: {
      id: `ilog-test-${Date.now()}`,
      connectorId: connector.id,
      connectorName: connector.name,
      provider: connector.provider,
      category: connector.category,
      direction: 'test',
      eventType: 'connectivity.check',
      status: status === 'ok' ? 'success' : 'warning',
      summary: message,
      clientId: connector.clientId,
      latencyMs,
      timestamp: nowIso,
    },
  };
}

export interface InboundIntegrationWebhookPayload {
  connectorId?: string;
  eventType?: string;
  callerNumber?: string;
  callerEmail?: string;
  contactName?: string;
  companyNameOrCode?: string;
  clientId?: string;
  extension?: string;
  title?: string;
  summary?: string;
  durationSeconds?: number;
  recordingRef?: string;
  externalId?: string;
  priority?: PriorityLevel;
}

export function processIntegrationWebhookInState(
  state: ItsmWorkspaceState,
  connector: ExternalIntegrationConnector,
  payload: InboundIntegrationWebhookPayload
): {
  nextState: ItsmWorkspaceState;
  logEntry: IntegrationEventLog;
  createdTicket: Ticket | null;
  notification: AppNotification;
} {
  const nowIso = new Date().toISOString();
  const cleanEventType = (
    payload.eventType ||
    (connector.category === 'pabx' ? 'call.missed' : 'deal.escalated')
  )
    .trim()
    .slice(0, 64);

  const cleanContact = (
    payload.callerEmail ||
    payload.callerNumber ||
    payload.contactName ||
    ''
  )
    .trim()
    .slice(0, 120);

  const matchedClient =
    (payload.clientId && state.clients.find((c) => c.id === payload.clientId)) ||
    (connector.clientId &&
      state.clients.find((c) => c.id === connector.clientId)) ||
    (payload.companyNameOrCode
      ? state.clients.find((c) => {
          const needle = payload.companyNameOrCode!.trim().toLowerCase();
          return (
            c.code.toLowerCase() === needle ||
            c.name.toLowerCase().includes(needle)
          );
        })
      : undefined) ||
    state.clients[0];

  const clientId = matchedClient?.id ?? 'cli-bandeirantes';

  const matchedRequester =
    (payload.callerEmail &&
      state.users.find(
        (u) => u.email.toLowerCase() === payload.callerEmail!.trim().toLowerCase()
      )) ||
    state.users.find(
      (u) => u.clientId === clientId && u.role === 'requester'
    ) ||
    state.users.find((u) => u.clientId === clientId) ||
    state.users[0];

  const isPabxTicketEvent =
    connector.category === 'pabx' &&
    (cleanEventType === 'call.missed' ||
      cleanEventType === 'voicemail.received' ||
      cleanEventType === 'call.escalation') &&
    connector.features.autoTicketOnMissedCall !== false;

  const isCrmTicketEvent =
    connector.category === 'crm' &&
    (cleanEventType === 'deal.escalated' ||
      cleanEventType === 'deal.won' ||
      cleanEventType === 'case.created') &&
    connector.features.escalateDealToTicket !== false;

  const isCustomTicketEvent =
    connector.category === 'webhook_api' &&
    cleanEventType !== 'ping' &&
    cleanEventType !== 'health.check';

  const shouldCreateTicket =
    isPabxTicketEvent || isCrmTicketEvent || isCustomTicketEvent;

  let createdTicket: Ticket | null = null;
  if (shouldCreateTicket) {
    const contract =
      state.contracts.find(
        (c) =>
          c.clientId === clientId &&
          (c.status === 'active' || c.status === 'renewing')
      ) ?? state.contracts[0];
    const priority: PriorityLevel =
      payload.priority ?? connector.defaultTicketPriority ?? 'P2';
    const slaDates = computeSlaDates(
      nowIso,
      priority,
      contract?.slaPolicies ?? state.slaPolicies
    );
    const nextNum = 150 + state.tickets.length + 1;
    const isRequest = connector.category === 'crm';
    const code = `${isRequest ? 'REQ' : 'INC'}-2026-${String(nextNum).padStart(4, '0')}`;

    const defaultTitle =
      connector.category === 'pabx'
        ? `[${connector.provider}] Retorno urgente · ${cleanContact || 'Chamada não atendida'} (${payload.extension ? `Ramal ${payload.extension}` : 'Fila PABX'})`
        : `[${connector.provider}] ${isRequest ? 'Onboarding / Handoff Comercial' : 'Escalonamento'}: ${matchedClient?.name || 'Cliente'}`;

    const title = (payload.title || defaultTitle).trim().slice(0, 150);
    const detailsLines = [
      payload.summary?.trim() ||
        `Evento ${cleanEventType} recebido automaticamente via conector ${connector.name}.`,
      '',
      `Provedor: ${connector.provider} (${connector.code})`,
      cleanContact ? `Contato / Origem: ${cleanContact}` : '',
      payload.extension ? `Ramal / Fila PABX: ${payload.extension}` : '',
      payload.durationSeconds !== undefined
        ? `Duração da chamada: ${payload.durationSeconds}s`
        : '',
      payload.recordingRef ? `Referência de gravação: ${payload.recordingRef}` : '',
      payload.externalId ? `ID Externo: ${payload.externalId}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    createdTicket = {
      id: `tkt-int-${Date.now()}`,
      code,
      type: isRequest ? 'request' : 'incident',
      title,
      description: detailsLines,
      status: 'new',
      impact: priority === 'P1' ? 'enterprise' : priority === 'P2' ? 'high' : 'medium',
      urgency: priority === 'P1' ? 'critical' : priority === 'P2' ? 'high' : 'medium',
      priority,
      category:
        connector.category === 'pabx'
          ? 'Telefonia & Conectividade'
          : 'Comercial & Onboarding',
      subcategory: `${connector.provider} · ${cleanEventType}`,
      requesterId: matchedRequester.id,
      clientId,
      contractId: contract?.id ?? null,
      assigneeId: null,
      groupId: connector.defaultGroupId || 'grp-n1',
      assetId: null,
      relatedProblemId: null,
      relatedChangeId: null,
      channel: connector.category === 'pabx' ? 'Telefone' : 'Portal',
      externalRef:
        payload.externalId || `${connector.providerSlug}:${Date.now()}`,
      slaResponseDueAt: slaDates.slaResponseDueAt,
      slaResolutionDueAt: slaDates.slaResolutionDueAt,
      firstRespondedAt: null,
      resolvedAt: null,
      timeSpentSeconds:
        connector.category === 'pabx' && payload.durationSeconds
          ? Math.max(0, Math.round(payload.durationSeconds))
          : 0,
      activeTimerStartedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      comments: [],
      tasks: [],
      history: [
        {
          id: `h-int-${Date.now()}`,
          actorName: `Integração ${connector.provider}`,
          action: `Chamado gerado automaticamente via ${cleanEventType}`,
          detail: `Conector ${connector.code} · Prioridade ${priority}`,
          timestamp: nowIso,
        },
      ],
    };
  }

  const logStatus: IntegrationEventLog['status'] =
    cleanEventType === 'call.missed' || cleanEventType === 'voicemail.received'
      ? 'warning'
      : 'success';

  const summary =
    payload.summary?.trim() ||
    (createdTicket
      ? `Evento ${cleanEventType} processado -> chamado ${createdTicket.code} aberto em ${matchedClient?.name ?? clientId}.`
      : `Evento ${cleanEventType} sincronizado com sucesso via ${connector.provider}.`);

  const logEntry: IntegrationEventLog = {
    id: `ilog-${Date.now()}`,
    connectorId: connector.id,
    connectorName: connector.name,
    provider: connector.provider,
    category: connector.category,
    direction: 'inbound',
    eventType: cleanEventType,
    status: logStatus,
    summary,
    callerOrContact: cleanContact || undefined,
    durationSeconds: payload.durationSeconds,
    linkedTicketId: createdTicket?.id ?? null,
    linkedTicketCode: createdTicket?.code ?? null,
    clientId,
    latencyMs: 42,
    timestamp: nowIso,
  };

  const notification: AppNotification = {
    id: `notif-int-${Date.now()}`,
    title: `${connector.provider} · ${cleanEventType}`,
    message: createdTicket
      ? `${createdTicket.code}: ${createdTicket.title}`
      : summary,
    severity:
      logStatus === 'warning' ? 'warning' : 'success',
    module: createdTicket ? 'tickets' : 'admin',
    entityId: createdTicket?.id ?? connector.id,
    createdAt: nowIso,
    read: false,
  };

  const nextState: ItsmWorkspaceState = {
    ...state,
    tickets: createdTicket ? [createdTicket, ...state.tickets] : state.tickets,
    externalIntegrations: (state.externalIntegrations ?? []).map((item) =>
      item.id === connector.id
        ? {
            ...item,
            lastEventAt: nowIso,
            eventsProcessedCount: (item.eventsProcessedCount || 0) + 1,
            status: 'connected',
            updatedAt: nowIso,
          }
        : item
    ),
    integrationLogs: [logEntry, ...(state.integrationLogs ?? [])].slice(0, 120),
    notifications: [notification, ...state.notifications].slice(0, 60),
  };

  return { nextState, logEntry, createdTicket, notification };
}
