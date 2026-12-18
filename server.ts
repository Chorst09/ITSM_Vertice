import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { initStorage, shutdownStorage } from './server/storage.ts';
import { applyAssetHistory, buildWarrantyNotifications } from './src/utils/assetLifecycle.ts';
import {
  isGeminiConfigured,
  runTicketAutoTriage,
  runTicketCopilot,
} from './server/aiCopilot.ts';
import {
  bootstrapMasterCredential,
  getUsersWithPasswordMap,
  hasMasterCredential,
  setUserPassword,
  verifyUserCredentials,
} from './server/authCredentials.ts';
import {
  assertRole,
  clearAppSessionCookie,
  createAppSession,
  destroyAppSession,
  getAuthenticatedUser,
  requireAuthenticatedUser,
  resolveAppSessionFromUpgradeReq,
  resolveSessionByRawToken,
  revokeUserSessions,
  setAppSessionCookie,
} from './server/authRbac.ts';
import {
  applyServerGovernanceTransition,
  applyServerGovernanceVote,
  ingestInboundEmailIntoState,
  ingestMonitoringAlertInState,
  processChatOpsCommandInState,
} from './server/domainActions.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionEntry,
  escapeHtml,
  getRedirectUri,
  getSessionEntry,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionEntry,
} from './server/oauthHelpers.ts';
import {
  getAttachmentFromDisk,
  getWorkspaceRevision,
  loadWorkspaceState,
  readAuditTrailVerification,
  saveAttachmentToDisk,
  saveWorkspaceState,
} from './server/persistence.ts';
import {
  applyProbeResultsToWorkspace,
  buildAssetProbeInput,
  executeReachabilityProbe,
  sanitizeProbeInput,
} from './server/monitoringProbes.ts';
import {
  getIntegrationSecretReadiness,
  processIntegrationWebhookInState,
  runConnectorHealthCheck,
} from './server/integrations.ts';
import {
  deliverGoogleChatAlert,
  deliverMicrosoft365EmailAlert,
  deliverMicrosoftTeamsAlert,
  deliverWhatsAppAlert,
  dispatchTicketInteractionAlerts,
  getAlertChannelsStatus,
  validateWebhookEnvUrl,
  WHATSAPP_API_VERSION_REGEX,
  WHATSAPP_PHONE_ID_REGEX,
  type AlertTicketInfo,
} from './server/alertChannels.ts';
import {
  getAlertChannelsConfigView,
  getChannelSetting,
  updateAlertChannelsConfig,
} from './server/alertChannelConfig.ts';
import { RealtimeHub } from './server/realtime.ts';
import {
  API_SCOPE_LABELS,
  API_SCOPES,
  createApiKey,
  getApiKeyRecord,
  isApiScope,
  listApiKeys,
  revokeApiKey,
} from './server/apiKeys.ts';
import { createPublicApiRouter, publicApiErrorHandler } from './server/publicApi.ts';
import { createInitialSeedState } from './src/data/seedData.ts';
import {
  buildDefaultMonitoringConfig,
  generateCollectorManifest,
  type CollectorManifestFormat,
} from './src/utils/monitoring.ts';
import {
  mergeScopedWorkspaceUpdate,
  resolveCompanyScopeIds,
  scopeWorkspaceForUser,
} from './src/utils/rbac.ts';
import type {
  AlertDeliveryProvider,
  EmailAlertEventType,
  EmailAlertLog,
  GovernanceStatus,
  ItsmWorkspaceState,
  MonitoringEvent,
  ReachabilityProbeType,
  UserProfile,
} from './src/types/itsm.ts';

const MS_SCOPES = 'openid profile email User.Read Mail.Send';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function getTenantId(): string {
  const raw = (getChannelSetting('MICROSOFT_TENANT_ID') || 'common').trim();
  return /^[a-zA-Z0-9._-]+$/.test(raw) ? raw : 'common';
}

function hasValidWebhookKey(req: express.Request): boolean {
  const configuredSecret = process.env['VERTICE_WEBHOOK_SECRET']?.trim();
  const incomingKey = req.headers['x-vertice-webhook-key'];
  if (!configuredSecret || typeof incomingKey !== 'string') return false;
  const expectedBuf = Buffer.from(configuredSecret, 'utf8');
  const incomingBuf = Buffer.from(incomingKey.trim(), 'utf8');
  if (expectedBuf.length !== incomingBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, incomingBuf);
}

function isAllowedBrowserOrigin(req: express.Request): boolean {
  return isAllowedRequestOrigin(req.headers.origin, req.get('host'));
}

const app = express();
app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '4mb' }));
app.use(cookieParser());

let realtimeHub: RealtimeHub | null = null;

function buildScopedPasswordMap(
  actor: UserProfile,
  state: ItsmWorkspaceState
): Record<string, boolean> {
  const fullMap = getUsersWithPasswordMap(state.users);
  const scopeIds = resolveCompanyScopeIds(actor, state.clients);
  if (actor.role === 'master') return fullMap;
  if (actor.role === 'admin') {
    const scopeSet = new Set(scopeIds ?? []);
    const result: Record<string, boolean> = {};
    for (const u of state.users) {
      if (u.id === actor.id || (u.clientId && scopeSet.has(u.clientId))) {
        result[u.id] = Boolean(fullMap[u.id]);
      }
    }
    return result;
  }
  return { [actor.id]: Boolean(fullMap[actor.id]) };
}

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

// ============================================================================
// MICROSOFT ENTRA ID / OUTLOOK OAUTH 2.0 PKCE
// ============================================================================
app.get('/api/microsoft/auth/url', (_req, res) => {
  const clientId = getChannelSetting('MICROSOFT_CLIENT_ID');
  if (!clientId) {
    res.status(500).json({
      error:
        'Client ID da Microsoft não configurado. Use "Configurar" no card Microsoft da Central de Alertas.',
    });
    return;
  }

  const tenant = getTenantId();
  const { state, nonce, codeChallenge } = createOAuthState();

  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    response_mode: 'query',
    scope: MS_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  const authorizeUrl = `https://login.microsoftonline.com/${encodeURIComponent(
    tenant
  )}/oauth2/v2.0/authorize?${params.toString()}`;

  res.json({ url: authorizeUrl });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error =
    typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code =
    typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state =
    typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  const stateResult = consumeOAuthState(state, stateNonce);
  if (error || !code || !stateResult.valid) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'Estado OAuth inválido'));
    return;
  }

  const clientId = getChannelSetting('MICROSOFT_CLIENT_ID') || '';
  const clientSecret = getChannelSetting('MICROSOFT_CLIENT_SECRET') || '';
  if (!clientId || !clientSecret) {
    res
      .status(500)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          'Credenciais Microsoft não configuradas no servidor.'
        )
      );
    return;
  }

  try {
    const tenant = getTenantId();
    const tokenEndpoint = `https://login.microsoftonline.com/${encodeURIComponent(
      tenant
    )}/oauth2/v2.0/token`;

    const tokenResp = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
        code_verifier: stateResult.codeVerifier,
        scope: MS_SCOPES,
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(
        tokenData.error_description || tokenData.error || 'Token exchange failed'
      );
    }

    let userEmail = '';
    let userName = 'Conta Microsoft 365';
    try {
      const meResp = await fetch('https://graph.microsoft.com/v1.0/me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (meResp.ok) {
        const me = (await meResp.json()) as {
          displayName?: string;
          mail?: string;
          userPrincipalName?: string;
        };
        userName = me.displayName || userName;
        userEmail = me.mail || me.userPrincipalName || '';
      }
    } catch {
      // Segue mesmo se leitura de perfil falhar
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionEntry(sessionId, {
      accessToken: tokenData.access_token,
      userEmail,
      userName,
    });

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    // Sincronizar usuário SSO na sessão da plataforma caso o e-mail exista no diretório
    if (userEmail) {
      const ws = loadWorkspaceState();
      const matched = ws.users.find(
        (u) => u.email.toLowerCase() === userEmail.toLowerCase()
      );
      if (matched) {
        const { cookieValue } = createAppSession(matched.id, 'sso_microsoft');
        setAppSessionCookie(res, cookieValue);
      }
    }

    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('Microsoft OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(
        renderOAuthCallbackHtml(false, 'Erro na troca de token com a Microsoft')
      );
  }
});

app.get('/api/microsoft/auth/status', (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSessionEntry(sid);
  const configured = Boolean(
    getChannelSetting('MICROSOFT_CLIENT_ID') && getChannelSetting('MICROSOFT_CLIENT_SECRET')
  );
  res.json({
    connected: Boolean(session),
    configured,
    userEmail: session?.userEmail || null,
    userName: session?.userName || null,
  });
});

app.post('/api/microsoft/auth/logout', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionEntry(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.post('/api/microsoft/send-alert', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }

  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSessionEntry(sid);
  if (!session) {
    res.status(401).json({
      error:
        'Sessão Microsoft não conectada ou expirada. Conecte sua conta Microsoft 365.',
    });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const to = typeof body['to'] === 'string' ? body['to'].trim() : '';
  const ticketCode =
    typeof body['ticketCode'] === 'string'
      ? body['ticketCode'].trim().slice(0, 40)
      : 'CHAMADO';
  const ticketTitle =
    typeof body['ticketTitle'] === 'string'
      ? body['ticketTitle'].trim().slice(0, 200)
      : 'Alerta de Serviço de TI';
  const priority =
    typeof body['priority'] === 'string'
      ? body['priority'].trim().slice(0, 20)
      : 'P2';
  const eventLabel =
    typeof body['eventLabel'] === 'string'
      ? body['eventLabel'].trim().slice(0, 80)
      : 'Notificação de Chamado';
  const message =
    typeof body['message'] === 'string'
      ? body['message'].trim().slice(0, 4000)
      : '';

  if (!to || to.length > 254 || !EMAIL_REGEX.test(to)) {
    res.status(400).json({ error: 'Informe um e-mail de destinatário válido.' });
    return;
  }
  if (!message) {
    res.status(400).json({ error: 'O conteúdo do alerta não pode ficar vazio.' });
    return;
  }

  const subject = `[Vértice ITSM · ${priority}] ${ticketCode} — ${ticketTitle}`;
  const htmlContent = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; max-width: 600px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
      <div style="background: #10243e; color: #ffffff; padding: 16px 20px;">
        <div style="font-size: 12px; color: #7dd3fc; font-weight: 600;">Vértice ITSM · ${escapeHtml(eventLabel)}</div>
        <div style="font-size: 16px; font-weight: 700; margin-top: 4px;">${escapeHtml(ticketCode)} — ${escapeHtml(ticketTitle)}</div>
      </div>
      <div style="padding: 20px; font-size: 14px; line-height: 1.6;">
        <p style="margin: 0 0 12px 0;"><strong>Prioridade:</strong> ${escapeHtml(priority)}</p>
        <p style="margin: 0 0 16px 0; white-space: pre-line;">${escapeHtml(message)}</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 16px 0;" />
        <p style="margin: 0; font-size: 12px; color: #64748b;">
          Alerta disparado via Microsoft 365 por ${escapeHtml(session.userName)}${session.userEmail ? ` (${escapeHtml(session.userEmail)})` : ''}.
        </p>
      </div>
    </div>
  `;

  try {
    const graphResp = await fetch(
      'https://graph.microsoft.com/v1.0/me/sendMail',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            subject,
            body: { contentType: 'HTML', content: htmlContent },
            toRecipients: [{ emailAddress: { address: to } }],
          },
          saveToSentItems: true,
        }),
      }
    );

    if (graphResp.status === 401) {
      deleteSessionEntry(sid);
      res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
      res.status(401).json({
        error: 'Token Microsoft expirado. Reconecte sua conta para enviar.',
      });
      return;
    }

    if (!graphResp.ok) {
      const errText = await graphResp.text();
      throw new Error(`Microsoft Graph ${graphResp.status}: ${errText}`);
    }

    res.json({
      ok: true,
      sentAt: new Date().toISOString(),
      recipient: to,
      provider: 'Microsoft 365 / Outlook',
    });
  } catch (err) {
    console.error('Erro ao enviar alerta via Microsoft Graph:', err);
    res.status(500).json({
      error:
        'Não foi possível enviar o e-mail pelo Microsoft Graph. Verifique as permissões Mail.Send.',
    });
  }
});

// ============================================================================
// CENTRAL DE ALERTAS MULTICANAL: MICROSOFT, GOOGLE CHAT WEBHOOK & WHATSAPP
// ============================================================================
const ALLOWED_INTERACTION_EVENTS = new Set<EmailAlertEventType>([
  'p1_created',
  'ticket_created',
  'ticket_comment_public',
  'ticket_comment_internal',
  'ticket_status_changed',
  'sla_risk',
  'cab_pending',
  'ticket_resolved',
]);

app.get('/api/alerts/channels-status', (req, res) => {
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const msSession = getSessionEntry(sid);
  res.json({
    ok: true,
    channels: getAlertChannelsStatus(Boolean(msSession)),
  });
});

app.post('/api/alerts/dispatch-interaction', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;

  const body = (req.body || {}) as {
    ticketId?: string;
    interactionEvent?: string;
    interactionLabel?: string;
    message?: string;
  };

  const ticket = ws.tickets.find((t) => t.id === body.ticketId);
  if (!ticket) {
    res.status(404).json({ error: 'Chamado não localizado.' });
    return;
  }

  const scopeIds = resolveCompanyScopeIds(auth.user, ws.clients);
  if (
    scopeIds !== null &&
    !scopeIds.includes(ticket.clientId)
  ) {
    res.status(403).json({ error: 'Chamado fora do escopo autorizado.' });
    return;
  }

  const eventKey = (body.interactionEvent || 'ticket_comment_public') as EmailAlertEventType;
  if (!ALLOWED_INTERACTION_EVENTS.has(eventKey)) {
    res.status(400).json({ error: 'Tipo de evento de interação inválido.' });
    return;
  }

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const msSession = getSessionEntry(sid);

  const result = await dispatchTicketInteractionAlerts({
    state: ws,
    ticket,
    interactionEvent: eventKey,
    interactionLabel: (body.interactionLabel || 'Interação no Chamado').slice(0, 120),
    actorName: auth.user.name,
    message: (body.message || ticket.title).slice(0, 1600),
    microsoftSession: msSession
      ? {
          accessToken: msSession.accessToken,
          userName: msSession.userName,
          userEmail: msSession.userEmail,
        }
      : null,
  });

  if (result.logsCreated.length === 0) {
    res.json({ ok: true, logsCreated: [], skipped: true });
    return;
  }

  const revision = saveWorkspaceState(result.nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: auth.user.id,
    summary: `Alertas disparados (${result.logsCreated.length}) em ${ticket.code}`,
  });

  res.json({
    ok: true,
    logsCreated: result.logsCreated,
    state: scopeWorkspaceForUser(result.nextState, auth.user),
    revision,
  });
});

app.post('/api/alerts/send-direct', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;

  const body = (req.body || {}) as {
    ticketId?: string;
    provider?: AlertDeliveryProvider;
    recipient?: string;
    eventLabel?: string;
    message?: string;
  };

  const ticket = ws.tickets.find((t) => t.id === body.ticketId);
  if (!ticket) {
    res.status(404).json({ error: 'Chamado não localizado.' });
    return;
  }
  const scopeIds = resolveCompanyScopeIds(auth.user, ws.clients);
  if (scopeIds !== null && !scopeIds.includes(ticket.clientId)) {
    res.status(403).json({ error: 'Chamado fora do escopo autorizado.' });
    return;
  }

  const provider = body.provider ?? 'WhatsApp Business';
  const eventLabel = (body.eventLabel || 'Alerta Direto de Chamado').trim().slice(0, 100);
  const message = (body.message || '').trim().slice(0, 2000);
  if (!message) {
    res.status(400).json({ error: 'Informe o conteúdo da mensagem de alerta.' });
    return;
  }

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const msSession = getSessionEntry(sid);

  let outcome;
  if (provider === 'Microsoft Teams') {
    outcome = await deliverMicrosoftTeamsAlert({
      ticket,
      actorName: auth.user.name,
      eventLabel,
      message,
    });
  } else if (provider === 'Google Chat') {
    outcome = await deliverGoogleChatAlert({
      ticket,
      actorName: auth.user.name,
      eventLabel,
      message,
    });
  } else if (provider === 'Microsoft 365') {
    outcome = await deliverMicrosoft365EmailAlert({
      accessToken: msSession?.accessToken,
      senderName: msSession?.userName,
      senderEmail: msSession?.userEmail,
      toEmail: body.recipient || '',
      ticket,
      eventLabel,
      message,
    });
  } else {
    outcome = await deliverWhatsAppAlert({
      toPhone: body.recipient || '',
      ticket,
      actorName: auth.user.name,
      eventLabel,
      message,
    });
  }

  const nowIso = new Date().toISOString();
  const logEntry: EmailAlertLog = {
    id: `alog-direct-${Date.now()}`,
    ticketCode: ticket.code,
    recipient: outcome.recipient,
    provider: outcome.provider,
    eventLabel,
    interactionType: 'manual_dispatch',
    sentAt: nowIso,
    status: outcome.status,
    detail: outcome.detail,
  };

  const nextState: ItsmWorkspaceState = {
    ...ws,
    emailAlertLogs: [logEntry, ...(ws.emailAlertLogs ?? [])].slice(0, 100),
    tickets: ws.tickets.map((t) =>
      t.id === ticket.id
        ? {
            ...t,
            updatedAt: nowIso,
            history: [
              ...t.history,
              {
                id: `h-alrt-${Date.now()}`,
                actorName: auth.user.name,
                action: `Alerta enviado via ${outcome.provider}`,
                detail: `${outcome.recipient} (${outcome.status === 'sent' ? 'Entregue' : outcome.status === 'simulated' ? 'Simulado' : 'Erro'})`,
                timestamp: nowIso,
              },
            ],
          }
        : t
    ),
  };

  const revision = saveWorkspaceState(nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: auth.user.id,
    summary: `Alerta ${outcome.provider} em ${ticket.code}`,
  });

  res.json({
    ok: outcome.status !== 'error',
    logEntry,
    state: scopeWorkspaceForUser(nextState, auth.user),
    revision,
  });
});

// ----------------------------------------------------------------------------
// Configuração dos canais de alerta pela interface (botão "Configurar")
// ----------------------------------------------------------------------------

function validateAlertChannelValue(key: string, value: string): string | null {
  switch (key) {
    case 'MICROSOFT_TEAMS_WEBHOOK_URL':
    case 'WHATSAPP_GATEWAY_WEBHOOK_URL': {
      const check = validateWebhookEnvUrl(value);
      return check.ok ? null : check.error || 'URL inválida.';
    }
    case 'GOOGLE_CHAT_WEBHOOK_URL': {
      const check = validateWebhookEnvUrl(value, 'chat.googleapis.com');
      return check.ok ? null : check.error || 'URL inválida.';
    }
    case 'MICROSOFT_CLIENT_ID':
      return /^[0-9a-fA-F-]{32,36}$/.test(value) ? null : 'informe o GUID do aplicativo.';
    case 'MICROSOFT_TENANT_ID':
      return /^[a-zA-Z0-9._-]{2,100}$/.test(value) ? null : 'informe o GUID ou domínio do tenant.';
    case 'WHATSAPP_PHONE_NUMBER_ID':
      return WHATSAPP_PHONE_ID_REGEX.test(value) ? null : 'use apenas o ID numérico do número.';
    case 'WHATSAPP_API_VERSION':
      return WHATSAPP_API_VERSION_REGEX.test(value) ? null : 'use o formato v23.0.';
    case 'WHATSAPP_TEMPLATE_NAME':
      return /^[a-z0-9_]{1,512}$/.test(value)
        ? null
        : 'use o nome do modelo como aparece na Meta (minúsculas, números e _).';
    case 'WHATSAPP_TEMPLATE_LANGUAGE':
      return /^[a-z]{2,3}(_[A-Z]{2})?$/.test(value) ? null : 'use o código do idioma, ex: pt_BR.';
    case 'GOOGLE_CHAT_THREAD_PER_TICKET':
      return value === 'true' || value === 'false' ? null : 'valor deve ser true ou false.';
    default:
      return /[\r\n]/.test(value) ? 'não use quebras de linha.' : null;
  }
}

app.get('/api/alerts/channels-config', (req, res) => {
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;
  const roleCheck = assertRole(auth.user, ['master', 'admin']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  res.json({
    ok: true,
    canEdit: auth.user.role === 'master',
    fields: getAlertChannelsConfigView(),
    channels: getAlertChannelsStatus(Boolean(getSessionEntry(sid))),
    callbackUri: getRedirectUri('/auth/callback'),
  });
});

app.put('/api/alerts/channels-config', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;
  const roleCheck = assertRole(auth.user, ['master']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }
  const values = (req.body as { values?: unknown } | undefined)?.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    res.status(400).json({ error: 'Envie os campos em "values".' });
    return;
  }
  const result = updateAlertChannelsConfig(
    values as Record<string, unknown>,
    auth.user.name,
    validateAlertChannelValue
  );
  if (!result.ok) {
    res.status(400).json({ error: result.error, field: result.field });
    return;
  }
  if (result.changedKeys.length > 0) {
    console.log(
      `[alert-channels] ${auth.user.name} alterou: ${result.changedKeys.join(', ')}`
    );
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  res.json({
    ok: true,
    changedKeys: result.changedKeys,
    fields: getAlertChannelsConfigView(),
    channels: getAlertChannelsStatus(Boolean(getSessionEntry(sid))),
  });
});

app.post('/api/alerts/channels-test', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;
  const roleCheck = assertRole(auth.user, ['master', 'admin']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }
  const body = (req.body || {}) as { channel?: string; recipient?: string };
  const testTicket: AlertTicketInfo = {
    code: 'TESTE-0000',
    priority: 'P4',
    title: 'Teste de integração da Central de Alertas',
    channel: 'Portal',
  };
  const common = {
    ticket: testTicket,
    actorName: auth.user.name,
    eventLabel: 'Mensagem de teste',
    message: `Se você recebeu esta mensagem, o canal está configurado corretamente. Enviado por ${auth.user.name}.`,
  };

  let outcome;
  if (body.channel === 'teams') {
    outcome = await deliverMicrosoftTeamsAlert(common);
  } else if (body.channel === 'googleChat') {
    outcome = await deliverGoogleChatAlert(common);
  } else if (body.channel === 'whatsapp') {
    const phone = (body.recipient || auth.user.phone || '').toString().slice(0, 32);
    outcome = await deliverWhatsAppAlert({ ...common, toPhone: phone });
  } else if (body.channel === 'outlook') {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const msSession = getSessionEntry(sid);
    outcome = await deliverMicrosoft365EmailAlert({
      accessToken: msSession?.accessToken,
      senderName: msSession?.userName,
      senderEmail: msSession?.userEmail,
      toEmail: (body.recipient || msSession?.userEmail || auth.user.email || '').toString().slice(0, 254),
      ticket: testTicket,
      eventLabel: common.eventLabel,
      message: common.message,
    });
  } else {
    res.status(400).json({ error: 'Canal de teste inválido.' });
    return;
  }
  res.json({ ok: outcome.status === 'sent', outcome });
});

// ============================================================================
// PILAR 1: AUTENTICAÇÃO REAL, RBAC E ISOLAMENTO MULTI-TENANT (MATRIZ/FILIAIS)
// ============================================================================
app.get('/api/auth/session', (req, res) => {
  const ws = loadWorkspaceState();
  const masterSetupRequired = !hasMasterCredential(ws.users);
  const { user, session } = getAuthenticatedUser(req, ws);

  if (!user || !session) {
    res.json({
      authenticated: false,
      masterSetupRequired,
      geminiConfigured: isGeminiConfigured(),
      connectedSockets: 0,
    });
    return;
  }

  res.json({
    authenticated: true,
    masterSetupRequired,
    authMethod: session.authMethod,
    user,
    accessibleClientIds: resolveCompanyScopeIds(user, ws.clients),
    passwordStatusByUserId: buildScopedPasswordMap(user, ws),
    geminiConfigured: isGeminiConfigured(),
    connectedSockets: realtimeHub?.getConnectedClientsCount() ?? 1,
  });
});

app.post('/api/auth/bootstrap-master', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }

  const ws = loadWorkspaceState();
  const body = (req.body || {}) as {
    email?: string;
    name?: string;
    password?: string;
  };
  const result = bootstrapMasterCredential(ws, {
    email: String(body.email || ''),
    name: typeof body.name === 'string' ? body.name : undefined,
    password: String(body.password || ''),
  });

  if (!result.ok || !result.user || !result.nextState) {
    res.status(400).json({ error: result.error || 'Falha na configuração Master.' });
    return;
  }

  const revision = saveWorkspaceState(result.nextState);
  const { cookieValue } = createAppSession(result.user.id, 'session');
  setAppSessionCookie(res, cookieValue);

  res.status(201).json({
    ok: true,
    user: result.user,
    token: cookieValue,
    accessibleClientIds: null,
    passwordStatusByUserId: buildScopedPasswordMap(result.user, result.nextState),
    revision,
  });
});

app.post('/api/auth/login', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const ws = loadWorkspaceState();
  const body = (req.body || {}) as { email?: string; password?: string };
  const email = String(body.email || '');
  const password = String(body.password || '');

  const check = verifyUserCredentials(ws.users, email, password);
  if (!check.ok) {
    res.status(check.status).json({ error: check.error });
    return;
  }

  const { cookieValue } = createAppSession(check.user.id, 'session');
  setAppSessionCookie(res, cookieValue);

  res.json({
    ok: true,
    user: check.user,
    token: cookieValue,
    accessibleClientIds: resolveCompanyScopeIds(check.user, ws.clients),
    passwordStatusByUserId: buildScopedPasswordMap(check.user, ws),
  });
});

app.post('/api/auth/switch-user', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;

  const roleCheck = assertRole(auth.user, ['master']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }

  const userId = String((req.body as { userId?: string })?.userId || '').trim();
  const target = ws.users.find((u) => u.id === userId);
  if (!target) {
    res.status(404).json({ error: 'Perfil de usuário não encontrado.' });
    return;
  }
  const { cookieValue, session } = createAppSession(target.id, 'portal_switch');
  setAppSessionCookie(res, cookieValue);
  realtimeHub?.broadcastPresence();

  res.json({
    ok: true,
    user: target,
    token: cookieValue,
    authMethod: session.authMethod,
    accessibleClientIds: resolveCompanyScopeIds(target, ws.clients),
    passwordStatusByUserId: buildScopedPasswordMap(target, ws),
    revision: getWorkspaceRevision(),
  });
});

app.post('/api/auth/users/:id/password', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;

  const target = ws.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }

  const body = (req.body || {}) as { password?: string; currentPassword?: string };
  const newPassword = String(body.password || '');
  if (newPassword.length < 8) {
    res.status(400).json({ error: 'A senha deve conter no mínimo 8 caracteres.' });
    return;
  }

  const isSelf = target.id === auth.user.id;
  if (auth.user.role === 'master') {
    // Master pode definir/redefinir senha de qualquer usuário
  } else if (auth.user.role === 'admin') {
    const scopeIds = resolveCompanyScopeIds(auth.user, ws.clients) ?? [];
    const scopeSet = new Set(scopeIds);
    const targetInScope =
      isSelf ||
      (target.role !== 'master' &&
        Boolean(target.clientId) &&
        scopeSet.has(target.clientId as string));
    if (!targetInScope) {
      res.status(403).json({
        error:
          'Administrador só pode gerenciar senhas de usuários da sua própria empresa (Matriz e Filiais).',
      });
      return;
    }
  } else {
    if (!isSelf) {
      res.status(403).json({ error: 'Sem permissão para alterar senha de terceiros.' });
      return;
    }
    const existingMap = getUsersWithPasswordMap(ws.users);
    if (existingMap[auth.user.id]) {
      const checkCurrent = verifyUserCredentials(
        ws.users,
        auth.user.email,
        String(body.currentPassword || '')
      );
      if (!checkCurrent.ok) {
        res.status(401).json({ error: 'Senha atual inválida.' });
        return;
      }
    }
  }

  try {
    setUserPassword(target.id, newPassword);
    revokeUserSessions(target.id, isSelf ? auth.session.sessionId : undefined);
    res.json({
      ok: true,
      userId: target.id,
      passwordStatusByUserId: buildScopedPasswordMap(auth.user, ws),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Erro ao gravar senha.',
    });
  }
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  destroyAppSession(req);
  clearAppSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/workspace', (req, res) => {
  const fullState = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, fullState);
  if (!auth) return;

  const scopedState = scopeWorkspaceForUser(fullState, auth.user);
  res.json({
    state: scopedState,
    revision: getWorkspaceRevision(),
    presenceByTicket: realtimeHub?.getPresenceSnapshotForUser(auth.user.id) ?? {},
    geminiConfigured: isGeminiConfigured(),
    passwordStatusByUserId: buildScopedPasswordMap(auth.user, fullState),
  });
});

app.put('/api/workspace', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }

  const currentState = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, currentState);
  if (!auth) return;

  const body = req.body as {
    state?: ItsmWorkspaceState;
    summary?: string;
    clientTabId?: string;
  };

  if (!body?.state || !Array.isArray(body.state.tickets) || !Array.isArray(body.state.users)) {
    res.status(400).json({ error: 'Payload de workspace inválido.' });
    return;
  }

  const scopedMerge = mergeScopedWorkspaceUpdate(
    currentState,
    body.state,
    auth.user
  );
  // Histórico de ativos: só o servidor escreve, a partir do que mudou.
  const assetHistory = applyAssetHistory(
    currentState.assets,
    scopedMerge.assets,
    { id: auth.user.id, name: auth.user.name }
  );
  const mergedState = { ...scopedMerge, assets: assetHistory.assets };
  const revision = saveWorkspaceState(mergedState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: auth.user.id,
    clientTabId: body.clientTabId || null,
    summary: body.summary || 'Workspace atualizado',
  });
  if (assetHistory.changedIds.length > 0) scheduleWarrantySweep();
  res.json({
    ok: true,
    revision,
    rbacScoped: auth.user.role !== 'master',
    assetHistory: Object.fromEntries(
      assetHistory.changedIds.map((id) => [
        id,
        mergedState.assets.find((a) => a.id === id)?.history ?? [],
      ])
    ),
  });
});

// Reavalia garantias logo depois de uma edição de ativos (definido em startServer).
let warrantySweepTimer: ReturnType<typeof setTimeout> | null = null;
let warrantySweepImpl: (() => void) | null = null;
function scheduleWarrantySweep() {
  if (!warrantySweepImpl || warrantySweepTimer) return;
  warrantySweepTimer = setTimeout(() => {
    warrantySweepTimer = null;
    warrantySweepImpl?.();
  }, 2000);
  warrantySweepTimer.unref?.();
}

app.post('/api/workspace/reset', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const currentState = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, currentState);
  if (!auth) return;

  const roleCheck = assertRole(auth.user, ['master']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }

  const fresh = createInitialSeedState();
  const revision = saveWorkspaceState(fresh);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: auth.user.id,
    summary: 'Base restaurada para dados iniciais',
  });
  res.json({ ok: true, state: fresh, revision });
});

// Upload & download real de evidências em disco com SHA-256 e isolamento de tenant
app.post('/api/attachments', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;

  try {
    const body = req.body as {
      fileName?: string;
      mimeType?: string;
      base64Content?: string;
      clientId?: string | null;
    };
    if (!body.base64Content) {
      res.status(400).json({ error: 'Conteúdo do arquivo ausente.' });
      return;
    }
    const scopeIds = resolveCompanyScopeIds(auth.user, ws.clients);
    let scopedClientId: string | null = auth.user.clientId ?? null;
    if (typeof body.clientId === 'string' && body.clientId.trim()) {
      const candidate = body.clientId.trim();
      if (scopeIds === null || scopeIds.includes(candidate)) {
        scopedClientId = candidate;
      } else {
        res.status(403).json({ error: 'Empresa do anexo fora do escopo autorizado.' });
        return;
      }
    }
    const meta = saveAttachmentToDisk({
      fileName: body.fileName || 'evidencia.bin',
      mimeType: body.mimeType || 'application/octet-stream',
      base64Content: body.base64Content,
      uploadedById: auth.user.id,
      clientId: scopedClientId,
    });
    res.status(201).json({
      ok: true,
      attachment: meta,
      downloadUrl: `/api/attachments/${encodeURIComponent(meta.id)}`,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Falha ao salvar anexo no servidor.',
    });
  }
});

app.get('/api/attachments/:id', (req, res) => {
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;

  const found = getAttachmentFromDisk(req.params.id);
  if (!found) {
    res.status(404).json({ error: 'Anexo não encontrado no armazenamento.' });
    return;
  }

  const scopeIds = resolveCompanyScopeIds(auth.user, ws.clients);
  if (scopeIds !== null) {
    const isOwner = found.meta.uploadedById === auth.user.id;
    const isSameTenant =
      Boolean(found.meta.clientId) &&
      scopeIds.includes(found.meta.clientId as string);
    if (!isOwner && !isSameTenant) {
      res.status(403).json({ error: 'Anexo fora do escopo da sua empresa.' });
      return;
    }
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', found.meta.mimeType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${found.meta.fileName}"`
  );
  res.sendFile(found.filePath);
});

app.get('/api/audit/verify', (req, res) => {
  const ws = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, ws);
  if (!auth) return;
  const roleCheck = assertRole(auth.user, ['master', 'admin', 'agent']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }
  const report = readAuditTrailVerification();
  res.json(report);
});

// Endpoints dedicados de Governança com RBAC e SoD no servidor
app.post('/api/governance/:id/vote', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const proc = state.governanceProcesses.find((p) => p.id === req.params.id);
  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  if (proc && scopeIds !== null && !scopeIds.includes(proc.clientId)) {
    res.status(403).json({ error: 'Processo fora do escopo da sua empresa.' });
    return;
  }

  const body = req.body as {
    approvalId?: string;
    decision?: 'approved' | 'rejected';
    justification?: string;
  };
  if (!body.approvalId || !body.decision) {
    res.status(400).json({ error: 'Informe approvalId e decision.' });
    return;
  }
  const result = applyServerGovernanceVote(
    state,
    auth.user,
    req.params.id,
    body.approvalId,
    body.decision,
    body.justification || ''
  );
  if (!result.ok || !result.nextState) {
    res.status(403).json({ error: result.error });
    return;
  }
  const revision = saveWorkspaceState(result.nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: auth.user.id,
    summary: `Alçada votada em processo de governança`,
  });
  res.json({
    ok: true,
    state: scopeWorkspaceForUser(result.nextState, auth.user),
    revision,
  });
});

app.post('/api/governance/:id/transition', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const proc = state.governanceProcesses.find((p) => p.id === req.params.id);
  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  if (proc && scopeIds !== null && !scopeIds.includes(proc.clientId)) {
    res.status(403).json({ error: 'Processo fora do escopo da sua empresa.' });
    return;
  }

  const body = req.body as {
    nextStatus?: GovernanceStatus;
    justification?: string;
    evidenceIds?: string[];
  };
  if (!body.nextStatus) {
    res.status(400).json({ error: 'Informe nextStatus.' });
    return;
  }
  const result = applyServerGovernanceTransition(
    state,
    auth.user,
    req.params.id,
    body.nextStatus,
    body.justification || '',
    body.evidenceIds || []
  );
  if (!result.ok || !result.nextState) {
    res.status(403).json({ error: result.error });
    return;
  }
  const revision = saveWorkspaceState(result.nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: auth.user.id,
    summary: `Transição de governança aplicada`,
  });
  res.json({
    ok: true,
    state: scopeWorkspaceForUser(result.nextState, auth.user),
    revision,
  });
});

// ============================================================================
// PILAR 2 & 4: OMNICHANNEL (INBOUND E-MAIL / CHATOPS) & MONITORAÇÃO ITOM
// ============================================================================
app.post('/api/inbound/email', (req, res) => {
  const isWebhook = hasValidWebhookKey(req);
  if (!isWebhook && req.headers.origin && !isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem ou chave webhook não autorizada.' });
    return;
  }

  const state = loadWorkspaceState();
  const { user } = getAuthenticatedUser(req, state);
  if (!isWebhook && !user) {
    res.status(401).json({ error: 'Autenticação ou chave webhook obrigatória.' });
    return;
  }
  if (user) {
    const roleCheck = assertRole(user, ['master', 'admin', 'agent']);
    if (!roleCheck.ok) {
      res.status(403).json({ error: roleCheck.error });
      return;
    }
  }

  const body = req.body as {
    fromEmail?: string;
    subject?: string;
    body?: string;
    messageId?: string;
  };
  if (!body.fromEmail || !body.subject) {
    res.status(400).json({ error: 'Informe fromEmail e subject.' });
    return;
  }

  const { nextState, ticket, notification } = ingestInboundEmailIntoState(state, {
    fromEmail: body.fromEmail,
    subject: body.subject,
    body: body.body || body.subject,
    messageId: body.messageId,
  });

  if (user) {
    const scopeIds = resolveCompanyScopeIds(user, state.clients);
    if (scopeIds !== null && !scopeIds.includes(ticket.clientId)) {
      res.status(403).json({
        error: 'Remetente pertence a outra empresa fora do seu escopo.',
      });
      return;
    }
  }

  const revision = saveWorkspaceState(nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    summary: `E-mail convertido em ${ticket.code}`,
  });
  res.status(201).json({
    ok: true,
    ticket,
    notification,
    ...(user ? { state: scopeWorkspaceForUser(nextState, user) } : {}),
    revision,
  });
});

app.post('/api/chatops/webhook', (req, res) => {
  const isWebhook = hasValidWebhookKey(req);
  if (!isWebhook && req.headers.origin && !isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem ou chave webhook não autorizada.' });
    return;
  }
  const state = loadWorkspaceState();
  const { user } = getAuthenticatedUser(req, state);
  if (!user && !isWebhook) {
    res.status(401).json({ error: 'Autenticação ou chave webhook obrigatória.' });
    return;
  }

  const body = req.body as {
    provider?: 'Microsoft Teams' | 'Slack' | 'WhatsApp Business';
    channelName?: string;
    command?: string;
    actorId?: string;
  };

  let actor: UserProfile | undefined;
  if (user) {
    actor =
      user.role === 'master' && body.actorId
        ? state.users.find((u) => u.id === body.actorId) ?? user
        : user;
  } else if (isWebhook) {
    if (!body.actorId) {
      res.status(400).json({ error: 'Informe actorId válido para execução via webhook.' });
      return;
    }
    actor = state.users.find((u) => u.id === body.actorId);
    if (!actor) {
      res.status(400).json({ error: 'actorId informado não encontrado no diretório.' });
      return;
    }
  }

  if (!actor) {
    res.status(401).json({ error: 'Ator não autenticado.' });
    return;
  }

  if (!body.command) {
    res.status(400).json({ error: 'Comando ChatOps vazio.' });
    return;
  }
  const result = processChatOpsCommandInState(state, actor, {
    provider: body.provider || 'Microsoft Teams',
    channelName: body.channelName,
    command: body.command,
  });
  if (!result.ok || !result.nextState) {
    res.status(400).json({ error: result.message });
    return;
  }
  const revision = saveWorkspaceState(result.nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    summary: result.message,
  });
  res.json({
    ok: true,
    message: result.message,
    notification: result.notification,
    ...(user ? { state: scopeWorkspaceForUser(result.nextState, user) } : {}),
    revision,
  });
});

app.post('/api/monitoring/ingest', (req, res) => {
  const isWebhook = hasValidWebhookKey(req);
  if (!isWebhook && req.headers.origin && !isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem ou chave webhook não autorizada.' });
    return;
  }
  const state = loadWorkspaceState();
  const { user } = getAuthenticatedUser(req, state);
  if (!user && !isWebhook) {
    res.status(401).json({ error: 'Autenticação ou chave webhook obrigatória.' });
    return;
  }
  if (user) {
    const roleCheck = assertRole(user, ['master', 'admin', 'agent']);
    if (!roleCheck.ok) {
      res.status(403).json({ error: roleCheck.error });
      return;
    }
  }

  const body = req.body as {
    source?: MonitoringEvent['source'];
    assetIdOrTag?: string;
    metricName?: string;
    metricValue?: string;
    severity?: MonitoringEvent['severity'];
    message?: string;
    cpuPct?: number;
    tempC?: number;
    autoCreateIncident?: boolean;
  };
  if (!body.assetIdOrTag || !body.metricName) {
    res.status(400).json({ error: 'Informe assetIdOrTag e metricName.' });
    return;
  }

  if (user) {
    const scopeIds = resolveCompanyScopeIds(user, state.clients);
    if (scopeIds !== null) {
      const targetAsset = state.assets.find(
        (a) =>
          a.id === body.assetIdOrTag ||
          a.tag.toLowerCase() === body.assetIdOrTag!.toLowerCase()
      );
      if (
        targetAsset &&
        (!targetAsset.clientId || !scopeIds.includes(targetAsset.clientId))
      ) {
        res.status(403).json({ error: 'Ativo fora do escopo da sua empresa.' });
        return;
      }
    }
  }

  const result = ingestMonitoringAlertInState(state, {
    source: body.source || 'Prometheus',
    assetIdOrTag: body.assetIdOrTag,
    metricName: body.metricName,
    metricValue: body.metricValue || '95%',
    severity: body.severity || 'critical',
    message:
      body.message ||
      `Limite operacional ultrapassado em ${body.assetIdOrTag}.`,
    cpuPct: body.cpuPct,
    tempC: body.tempC,
    autoCreateIncident: body.autoCreateIncident,
  });
  if (!result.ok || !result.nextState) {
    res.status(404).json({ error: result.error });
    return;
  }
  const revision = saveWorkspaceState(result.nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    summary: `Telemetria ${result.event?.source} em ${result.event?.assetTag}`,
  });
  res.status(201).json({
    ok: true,
    event: result.event,
    createdTicket: result.createdTicket,
    notification: result.notification,
    ...(user ? { state: scopeWorkspaceForUser(result.nextState, user) } : {}),
    revision,
  });
});

app.post('/api/monitoring/probe', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const roleCheck = assertRole(auth.user, ['master', 'admin', 'agent']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }

  const body = (req.body || {}) as {
    assetId?: string;
    probeType?: ReachabilityProbeType;
    host?: string;
    port?: number;
    httpPath?: string;
    timeoutMs?: number;
    persist?: boolean;
    autoCreateIncident?: boolean;
  };

  let targetAsset = undefined;
  if (body.assetId) {
    targetAsset = state.assets.find((a) => a.id === body.assetId);
    if (!targetAsset) {
      res.status(404).json({ error: 'Ativo CMDB não encontrado.' });
      return;
    }
    const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
    if (
      scopeIds !== null &&
      (!targetAsset.clientId || !scopeIds.includes(targetAsset.clientId))
    ) {
      res.status(403).json({ error: 'Ativo fora do escopo da sua empresa.' });
      return;
    }
  }

  const assetCfg = targetAsset
    ? targetAsset.monitoringConfig ?? buildDefaultMonitoringConfig(targetAsset)
    : null;
  const allowCustomTargetOverride = !targetAsset || auth.user.role === 'master';

  const sanitized = sanitizeProbeInput({
    assetId: targetAsset?.id,
    assetTag: targetAsset?.tag,
    probeType:
      (allowCustomTargetOverride ? body.probeType : undefined) ??
      assetCfg?.probeType ??
      'tcp',
    host:
      (allowCustomTargetOverride ? body.host : undefined) ??
      assetCfg?.targetHost ??
      targetAsset?.ipOrEndpoint ??
      '',
    port:
      (allowCustomTargetOverride ? body.port : undefined) ??
      assetCfg?.targetPort ??
      443,
    httpPath:
      (allowCustomTargetOverride ? body.httpPath : undefined) ??
      assetCfg?.httpPath ??
      '/',
    timeoutMs: body.timeoutMs ?? 2500,
    latencyWarningMs: assetCfg?.thresholds?.latencyWarningMs ?? 150,
  });

  if (!sanitized.ok || !sanitized.normalized) {
    res.status(400).json({ error: sanitized.error || 'Parâmetros de sonda inválidos.' });
    return;
  }

  const result = await executeReachabilityProbe(sanitized.normalized);

  if (body.persist !== false && targetAsset) {
    const applied = applyProbeResultsToWorkspace(state, [result], {
      autoCreateIncidentOnUnreachable: Boolean(body.autoCreateIncident),
    });
    const revision = saveWorkspaceState(applied.nextState);
    realtimeHub?.broadcast({
      type: 'workspace:updated',
      revision,
      updatedByUserId: auth.user.id,
      summary: `Sonda ${result.probeType.toUpperCase()} em ${targetAsset.tag}: ${result.reachable ? `${result.latencyMs} ms` : result.errorCode || 'Inacessível'}`,
    });
    res.json({
      ok: true,
      result,
      incidentsCreated: applied.incidentsCreated,
      state: scopeWorkspaceForUser(applied.nextState, auth.user),
      revision,
    });
    return;
  }

  res.json({ ok: true, result });
});

app.post('/api/monitoring/probe-batch', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const roleCheck = assertRole(auth.user, ['master', 'admin', 'agent']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }

  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  const scopeSet = scopeIds !== null ? new Set(scopeIds) : null;

  const body = (req.body || {}) as {
    assetIds?: string[];
    timeoutMs?: number;
    autoCreateIncident?: boolean;
  };
  const requestedIds = Array.isArray(body.assetIds) ? new Set(body.assetIds) : null;
  const targets = state.assets
    .filter((a) => {
      if (scopeSet && (!a.clientId || !scopeSet.has(a.clientId))) return false;
      return requestedIds
        ? requestedIds.has(a.id)
        : a.monitoringConfig?.enabled !== false;
    })
    .slice(0, 32);

  const timeoutMs = Math.min(3500, Math.max(500, Number(body.timeoutMs ?? 1800)));

  const results = await Promise.all(
    targets.map(async (asset) => {
      const rawInput = buildAssetProbeInput(asset, timeoutMs);
      const sanitized = sanitizeProbeInput(rawInput);
      if (!sanitized.ok || !sanitized.normalized) {
        return {
          id: `probe-invalid-${asset.id}-${Date.now()}`,
          assetId: asset.id,
          assetTag: asset.tag,
          probeType: rawInput.probeType,
          targetHost: rawInput.host,
          targetPort: rawInput.port,
          reachable: false,
          status: 'unreachable' as const,
          latencyMs: 0,
          errorCode: 'INVALID_TARGET',
          errorMessage: sanitized.error || 'Destino inválido na configuração do ativo.',
          checkedAt: new Date().toISOString(),
        };
      }
      return executeReachabilityProbe(sanitized.normalized);
    })
  );

  const applied = applyProbeResultsToWorkspace(state, results, {
    autoCreateIncidentOnUnreachable: Boolean(body.autoCreateIncident),
  });
  const revision = saveWorkspaceState(applied.nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: auth.user.id,
    summary: `Varredura de sondas executada em ${results.length} equipamentos`,
  });

  res.json({
    ok: true,
    results,
    incidentsCreated: applied.incidentsCreated,
    state: scopeWorkspaceForUser(applied.nextState, auth.user),
    revision,
  });
});

app.get('/api/monitoring/manifest/:assetId', (req, res) => {
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const asset = state.assets.find((a) => a.id === req.params.assetId);
  if (!asset) {
    res.status(404).json({ error: 'Ativo CMDB não encontrado.' });
    return;
  }
  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  if (
    scopeIds !== null &&
    (!asset.clientId || !scopeIds.includes(asset.clientId))
  ) {
    res.status(403).json({ error: 'Ativo fora do escopo da sua empresa.' });
    return;
  }

  const rawFormat = String(req.query['format'] || 'prometheus');
  const allowed: CollectorManifestFormat[] = [
    'prometheus',
    'telegraf',
    'zabbix_snmp',
    'vertice_agent',
  ];
  const format: CollectorManifestFormat = allowed.includes(
    rawFormat as CollectorManifestFormat
  )
    ? (rawFormat as CollectorManifestFormat)
    : 'prometheus';
  const manifest = generateCollectorManifest(asset, format);
  if (req.query['download'] === '1') {
    const safeFileName = path
      .basename(manifest.fileName || 'collector.txt')
      .replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.send(manifest.content);
    return;
  }
  res.json({ ok: true, ...manifest });
});

// ============================================================================
// INTEGRAÇÕES EXTERNAS: PABX (NET2PHONE, GOTO CONNECT) & CRMS COMERCIAIS
// ============================================================================
app.get('/api/integrations/secret-status', (req, res) => {
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const roleCheck = assertRole(auth.user, ['master', 'admin']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }

  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  const scopeSet = scopeIds !== null ? new Set(scopeIds) : null;
  const visibleConnectors = (state.externalIntegrations ?? []).filter(
    (item) => !scopeSet || !item.clientId || scopeSet.has(item.clientId)
  );
  const envKeys = visibleConnectors.map((c) => c.secretEnvKey).filter(Boolean);

  res.json({
    ok: true,
    configuredByEnvKey: getIntegrationSecretReadiness(envKeys),
  });
});

app.post('/api/integrations/:id/test', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const roleCheck = assertRole(auth.user, ['master', 'admin']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }

  const connector = (state.externalIntegrations ?? []).find(
    (c) => c.id === req.params.id
  );
  if (!connector) {
    res.status(404).json({ error: 'Conector de integração não localizado.' });
    return;
  }

  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  if (scopeIds !== null && connector.clientId && !scopeIds.includes(connector.clientId)) {
    res.status(403).json({ error: 'Conector pertence a outra empresa fora do seu escopo.' });
    return;
  }

  const outcome = await runConnectorHealthCheck(connector);
  const canPersistConnector =
    auth.user.role === 'master' ||
    (scopeIds !== null &&
      connector.clientId !== null &&
      scopeIds.includes(connector.clientId));

  if (!canPersistConnector) {
    res.json({
      ok: outcome.ok,
      status: outcome.status,
      message: outcome.message,
      latencyMs: outcome.latencyMs,
      secretConfigured: outcome.secretConfigured,
      httpStatus: outcome.httpStatus,
      logEntry: outcome.logEntry,
    });
    return;
  }

  const nowIso = outcome.logEntry.timestamp;
  const nextState: ItsmWorkspaceState = {
    ...state,
    externalIntegrations: (state.externalIntegrations ?? []).map((item) =>
      item.id === connector.id
        ? {
            ...item,
            lastTestAt: nowIso,
            lastTestStatus: outcome.status,
            lastTestMessage: outcome.message,
            status:
              outcome.status === 'error'
                ? 'error'
                : item.enabled
                  ? 'connected'
                  : 'ready',
            updatedAt: nowIso,
            updatedByName: auth.user.name,
          }
        : item
    ),
    integrationLogs: [outcome.logEntry, ...(state.integrationLogs ?? [])].slice(
      0,
      120
    ),
  };

  const revision = saveWorkspaceState(nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: auth.user.id,
    summary: `Teste de conector ${connector.provider}: ${outcome.status.toUpperCase()}`,
  });

  res.json({
    ok: outcome.ok,
    status: outcome.status,
    message: outcome.message,
    latencyMs: outcome.latencyMs,
    secretConfigured: outcome.secretConfigured,
    httpStatus: outcome.httpStatus,
    logEntry: outcome.logEntry,
    state: scopeWorkspaceForUser(nextState, auth.user),
    revision,
  });
});

app.post('/api/integrations/webhook/:providerSlug', (req, res) => {
  const validWebhookKey = hasValidWebhookKey(req);
  const state = loadWorkspaceState();
  let browserAuth: { user: UserProfile } | null = null;

  if (!validWebhookKey) {
    if (!isAllowedBrowserOrigin(req)) {
      res.status(403).json({ error: 'Origem não autorizada para webhook.' });
      return;
    }
    const auth = requireAuthenticatedUser(req, res, state);
    if (!auth) return;
    const roleCheck = assertRole(auth.user, ['master', 'admin']);
    if (!roleCheck.ok) {
      res.status(403).json({ error: roleCheck.error });
      return;
    }
    browserAuth = { user: auth.user };
  }

  const slug = String(req.params.providerSlug || '').trim().toLowerCase();
  const body = (req.body || {}) as {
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
    priority?: 'P1' | 'P2' | 'P3' | 'P4';
  };

  const connectors = state.externalIntegrations ?? [];
  const connector =
    (body.connectorId
      ? connectors.find((c) => c.id === body.connectorId)
      : undefined) ||
    connectors.find((c) => c.providerSlug.toLowerCase() === slug);

  if (!connector) {
    res.status(404).json({ error: `Nenhum conector encontrado para "${slug}".` });
    return;
  }

  if (browserAuth) {
    const scopeIds = resolveCompanyScopeIds(browserAuth.user, state.clients);
    if (scopeIds !== null) {
      if (connector.clientId && !scopeIds.includes(connector.clientId)) {
        res.status(403).json({ error: 'Conector fora do escopo da sua empresa.' });
        return;
      }
      if (body.clientId && !scopeIds.includes(body.clientId)) {
        res.status(403).json({ error: 'Empresa de destino fora do seu escopo.' });
        return;
      }
    }
  }

  if (!connector.enabled) {
    res.status(409).json({
      error: `Conector "${connector.name}" está pausado. Ative-o antes de processar eventos.`,
    });
    return;
  }

  const targetClientId =
    body.clientId ??
    connector.clientId ??
    (browserAuth?.user.role === 'admin'
      ? browserAuth.user.clientId ?? undefined
      : undefined);

  const result = processIntegrationWebhookInState(state, connector, {
    ...body,
    clientId: targetClientId ?? undefined,
  });

  const revision = saveWorkspaceState(result.nextState);
  realtimeHub?.broadcast({
    type: 'workspace:updated',
    revision,
    updatedByUserId: browserAuth?.user.id ?? null,
    summary: result.notification.title,
  });

  res.status(result.createdTicket ? 201 : 200).json({
    ok: true,
    createdTicketCode: result.createdTicket?.code ?? null,
    logEntry: result.logEntry,
    revision,
    ...(browserAuth
      ? { state: scopeWorkspaceForUser(result.nextState, browserAuth.user) }
      : {}),
  });
});

// ============================================================================
// API PÚBLICA v1 (/api/v1) E GESTÃO DAS CHAVES
// ============================================================================
app.use(
  '/api/v1',
  createPublicApiRouter({
    loadState: loadWorkspaceState,
    saveState: (next, summary) => {
      const revision = saveWorkspaceState(next);
      realtimeHub?.broadcast({ type: 'workspace:updated', revision, summary });
      return revision;
    },
  }),
  publicApiErrorHandler
);

app.get('/api/api-keys', (req, res) => {
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;
  const roleCheck = assertRole(auth.user, ['master', 'admin']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }
  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  res.json({
    ok: true,
    scopes: API_SCOPES.map((id) => ({ id, label: API_SCOPE_LABELS[id] })),
    canCreateGlobal: auth.user.role === 'master',
    keys: listApiKeys((k) =>
      scopeIds === null ? true : Boolean(k.clientId) && scopeIds.includes(k.clientId!)
    ),
  });
});

app.post('/api/api-keys', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;
  const roleCheck = assertRole(auth.user, ['master', 'admin']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }
  const body = (req.body ?? {}) as {
    name?: unknown;
    scopes?: unknown;
    clientId?: unknown;
    expiresAt?: unknown;
  };
  const scopes = Array.isArray(body.scopes) ? body.scopes.filter(isApiScope) : [];
  let clientId = typeof body.clientId === 'string' && body.clientId.trim() ? body.clientId.trim() : null;
  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  if (scopeIds !== null) {
    // Administradores de empresa só criam chaves limitadas à própria empresa.
    clientId = clientId ?? auth.user.clientId ?? null;
    if (!clientId || !scopeIds.includes(clientId)) {
      res.status(403).json({ error: 'Escolha uma empresa dentro do seu escopo.' });
      return;
    }
  }
  if (clientId && !state.clients.some((c) => c.id === clientId)) {
    res.status(400).json({ error: 'Empresa não encontrada.' });
    return;
  }
  const result = createApiKey({
    name: typeof body.name === 'string' ? body.name : '',
    scopes,
    clientId,
    expiresAt: typeof body.expiresAt === 'string' && body.expiresAt ? body.expiresAt : null,
    createdBy: { id: auth.user.id, name: auth.user.name },
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  console.log(`[api-keys] ${auth.user.name} criou a chave "${result.key.name}" (${result.key.id}).`);
  res.status(201).json({ ok: true, token: result.token, key: result.key });
});

app.delete('/api/api-keys/:id', (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;
  const roleCheck = assertRole(auth.user, ['master', 'admin']);
  if (!roleCheck.ok) {
    res.status(403).json({ error: roleCheck.error });
    return;
  }
  const record = getApiKeyRecord(req.params.id);
  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  if (!record || (scopeIds !== null && !(record.clientId && scopeIds.includes(record.clientId)))) {
    res.status(404).json({ error: 'Chave não encontrada.' });
    return;
  }
  const key = revokeApiKey(record.id);
  console.log(`[api-keys] ${auth.user.name} revogou a chave "${record.name}" (${record.id}).`);
  res.json({ ok: true, key });
});

// ============================================================================
// PILAR 3: AIOPS COPILOT (@google/genai NO SERVIDOR)
// ============================================================================
app.post('/api/ai/triage', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const body = req.body as {
    title?: string;
    description?: string;
    clientId?: string;
    mode?: 'auto' | 'gemini' | 'deterministic';
  };
  if (!body.title || body.title.trim().length < 4) {
    res.status(400).json({ error: 'Informe um título com pelo menos 4 caracteres para triagem.' });
    return;
  }
  if (body.mode === 'gemini' && !isGeminiConfigured()) {
    res.status(400).json({
      error:
        'GEMINI_API_KEY não configurada em Settings > Secrets. Use o modo Determinístico ITIL ou configure a chave Gemini.',
    });
    return;
  }
  try {
    const scopedState = scopeWorkspaceForUser(state, auth.user);
    const suggestion = await runTicketAutoTriage({
      title: body.title,
      description: body.description || '',
      clientId: body.clientId,
      state: scopedState,
      preferDeterministic: body.mode === 'deterministic',
    });
    res.json({ ok: true, suggestion });
  } catch (err) {
    console.error('Erro no endpoint /api/ai/triage:', err);
    res.status(502).json({
      error:
        err instanceof Error
          ? `Falha ao consultar Gemini API: ${err.message}`
          : 'Erro ao executar triagem Gemini.',
    });
  }
});

app.post('/api/ai/ticket-copilot', async (req, res) => {
  if (!isAllowedBrowserOrigin(req)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const state = loadWorkspaceState();
  const auth = requireAuthenticatedUser(req, res, state);
  if (!auth) return;

  const body = req.body as {
    ticketId?: string;
    mode?: 'auto' | 'gemini' | 'deterministic';
  };
  const ticket = state.tickets.find((t) => t.id === body.ticketId);
  if (!ticket) {
    res.status(404).json({ error: 'Chamado não encontrado para análise.' });
    return;
  }
  const scopeIds = resolveCompanyScopeIds(auth.user, state.clients);
  if (scopeIds !== null && !scopeIds.includes(ticket.clientId)) {
    res.status(403).json({ error: 'Chamado fora do escopo da sua empresa.' });
    return;
  }
  if (body.mode === 'gemini' && !isGeminiConfigured()) {
    res.status(400).json({
      error:
        'GEMINI_API_KEY não configurada em Settings > Secrets. Use o modo Determinístico ITIL ou configure a chave Gemini.',
    });
    return;
  }
  try {
    const scopedState = scopeWorkspaceForUser(state, auth.user);
    const analysis = await runTicketCopilot({
      ticket,
      state: scopedState,
      preferDeterministic: body.mode === 'deterministic',
    });
    res.json({ ok: true, analysis });
  } catch (err) {
    console.error('Erro no endpoint /api/ai/ticket-copilot:', err);
    res.status(502).json({
      error:
        err instanceof Error
          ? `Falha ao consultar Gemini API: ${err.message}`
          : 'Erro ao executar Copiloto Gemini.',
    });
  }
});

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  await initStorage();
  const httpServer = http.createServer(app);
  realtimeHub = new RealtimeHub(httpServer, {
    isAllowedOrigin: isAllowedRequestOrigin,
    authenticateUpgrade: (req) => {
      const session = resolveAppSessionFromUpgradeReq(req);
      if (!session) return null;
      const wsState = loadWorkspaceState();
      return wsState.users.find((u) => u.id === session.userId) ?? null;
    },
    authenticateToken: (token) => {
      const session = resolveSessionByRawToken(token);
      if (!session) return null;
      const wsState = loadWorkspaceState();
      return wsState.users.find((u) => u.id === session.userId) ?? null;
    },
    // Resumos de "workspace:updated" citam códigos de chamado; só a equipe
    // com acesso a todas as empresas recebe o texto.
    unrestrictedUserIds: () => {
      const wsState = loadWorkspaceState();
      return new Set(
        wsState.users
          .filter((u) => resolveCompanyScopeIds(u, wsState.clients) === null)
          .map((u) => u.id)
      );
    },
    canAccessTicket: (userId, ticketId) => {
      const wsState = loadWorkspaceState();
      const user = wsState.users.find((u) => u.id === userId);
      const ticket = wsState.tickets.find((t) => t.id === ticketId);
      if (!user || !ticket) return false;
      const scopeIds = resolveCompanyScopeIds(user, wsState.clients);
      if (scopeIds === null) return true;
      return scopeIds.includes(ticket.clientId);
    },
  });

  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Vértice ITSM server + WS listening on http://0.0.0.0:${port}`);
  });

  // Avisos automáticos de garantia: na subida e a cada 6 horas.
  const runWarrantySweep = () => {
    try {
      const ws = loadWorkspaceState();
      const fresh = buildWarrantyNotifications(
        ws.assets,
        new Set(ws.notifications.map((n) => n.id))
      );
      if (fresh.length === 0) return;
      const revision = saveWorkspaceState({
        ...ws,
        notifications: [...fresh, ...ws.notifications].slice(0, 60),
      });
      realtimeHub?.broadcast({
        type: 'workspace:updated',
        revision,
        updatedByUserId: 'system',
        clientTabId: null,
        summary: `${fresh.length} aviso(s) de garantia`,
      });
      console.log(`[garantia] ${fresh.length} aviso(s) de garantia gerado(s).`);
    } catch (err) {
      console.error('[garantia] falha na verificação:', err);
    }
  };
  warrantySweepImpl = runWarrantySweep;
  runWarrantySweep();
  setInterval(runWarrantySweep, 6 * 60 * 60 * 1000).unref();

  // Desligamento limpo: grava o que estiver pendente antes de sair.
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Recebido ${signal}, encerrando...`);
    httpServer.close();
    shutdownStorage()
      .catch((err) => console.error('Erro ao encerrar armazenamento:', err))
      .finally(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Falha ao iniciar o servidor:', err);
  process.exit(1);
});
