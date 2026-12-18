import { escapeHtml } from './oauthHelpers.ts';
import { validateIntegrationApiUrl } from './integrations.ts';
import { getChannelSetting } from './alertChannelConfig.ts';
import type {
  AlertDeliveryProvider,
  EmailAlertEventType,
  EmailAlertLog,
  ItsmWorkspaceState,
  Ticket,
} from '../src/types/itsm.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const DEFAULT_WHATSAPP_API_VERSION = 'v23.0';
export const WHATSAPP_API_VERSION_REGEX = /^v\d{2}\.\d$/;
export const WHATSAPP_PHONE_ID_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;

/** Dados do chamado usados para montar os alertas. */
export type AlertTicketInfo = Pick<Ticket, 'code' | 'priority' | 'title' | 'channel'>;

function setting(key: string): string | undefined {
  return getChannelSetting(key);
}

/** Lê um trecho do corpo de erro para mostrar ao operador (sem expor tokens). */
async function readErrorDetail(resp: Response): Promise<string> {
  try {
    const text = (await resp.text()).slice(0, 2000);
    try {
      const json = JSON.parse(text) as {
        error?: { message?: string; code?: number | string; error_user_msg?: string } | string;
        message?: string;
      };
      if (typeof json.error === 'string') return json.error.slice(0, 200);
      const msg = json.error?.error_user_msg || json.error?.message || json.message;
      if (msg) {
        const code = json.error && typeof json.error === 'object' && json.error.code;
        return `${code ? `[${code}] ` : ''}${msg}`.slice(0, 200);
      }
    } catch {
      // não é JSON
    }
    return text.replace(/\s+/g, ' ').trim().slice(0, 160);
  } catch {
    return '';
  }
}

function priorityColor(priority: string): 'Attention' | 'Warning' | 'Good' | 'Accent' {
  if (priority === 'P1') return 'Attention';
  if (priority === 'P2') return 'Warning';
  if (priority === 'P3') return 'Accent';
  return 'Good';
}

export interface AlertChannelsStatus {
  microsoftOAuthConfigured: boolean;
  microsoftOAuthConnected: boolean;
  microsoftTeamsConfigured: boolean;
  googleChatConfigured: boolean;
  gmailEnabled: false;
  whatsappCloudConfigured: boolean;
  whatsappGatewayConfigured: boolean;
}

export function normalizeWhatsAppPhone(raw: string): string | null {
  const digits = (raw || '').replace(/[^\d]/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export function validateWebhookEnvUrl(
  rawUrl: string | undefined,
  requiredHostSuffix?: string
): { ok: boolean; url?: string; error?: string } {
  if (!rawUrl || !rawUrl.trim()) {
    return { ok: false, error: 'URL de webhook não configurada no servidor.' };
  }
  const check = validateIntegrationApiUrl(rawUrl.trim());
  if (!check.ok || !check.parsedUrl) {
    return { ok: false, error: check.error };
  }
  const host = check.parsedUrl.hostname.toLowerCase();
  if (
    requiredHostSuffix &&
    host !== requiredHostSuffix &&
    !host.endsWith(`.${requiredHostSuffix}`)
  ) {
    return {
      ok: false,
      error: `Host inválido para este canal (esperado ${requiredHostSuffix}).`,
    };
  }
  return { ok: true, url: check.parsedUrl.toString() };
}

export function getAlertChannelsStatus(
  microsoftSessionActive: boolean
): AlertChannelsStatus {
  const msConfigured = Boolean(
    setting('MICROSOFT_CLIENT_ID') && setting('MICROSOFT_CLIENT_SECRET')
  );
  const teamsCheck = validateWebhookEnvUrl(setting('MICROSOFT_TEAMS_WEBHOOK_URL'));
  const gchatCheck = validateWebhookEnvUrl(
    setting('GOOGLE_CHAT_WEBHOOK_URL'),
    'chat.googleapis.com'
  );
  const waPhoneId = setting('WHATSAPP_PHONE_NUMBER_ID');
  const waCloud = Boolean(
    setting('WHATSAPP_ACCESS_TOKEN') &&
      waPhoneId &&
      WHATSAPP_PHONE_ID_REGEX.test(waPhoneId)
  );
  const waGw = validateWebhookEnvUrl(setting('WHATSAPP_GATEWAY_WEBHOOK_URL'));

  return {
    microsoftOAuthConfigured: msConfigured,
    microsoftOAuthConnected: microsoftSessionActive,
    microsoftTeamsConfigured: teamsCheck.ok,
    googleChatConfigured: gchatCheck.ok,
    gmailEnabled: false,
    whatsappCloudConfigured: waCloud,
    whatsappGatewayConfigured: waGw.ok,
  };
}

interface ChannelDeliveryOutcome {
  provider: AlertDeliveryProvider;
  recipient: string;
  status: EmailAlertLog['status'];
  detail: string;
}

export async function deliverMicrosoftTeamsAlert(params: {
  ticket: AlertTicketInfo;
  actorName: string;
  eventLabel: string;
  message: string;
}): Promise<ChannelDeliveryOutcome> {
  const recipient = 'Canal do Teams (Webhook)';
  const webhookCheck = validateWebhookEnvUrl(setting('MICROSOFT_TEAMS_WEBHOOK_URL'));
  if (!webhookCheck.ok || !webhookCheck.url) {
    return {
      provider: 'Microsoft Teams',
      recipient,
      status: 'simulated',
      detail:
        'Canal preparado: clique em "Configurar" no card Microsoft e informe a URL do Webhook do Teams.',
    };
  }

  // Adaptive Card no formato "message + attachments": aceito pelos webhooks
  // do Workflows (Power Automate), que substituíram os conectores do Office 365.
  const card = {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          msteams: { width: 'Full' },
          body: [
            {
              type: 'TextBlock',
              text: `Vértice ITSM · ${params.eventLabel}`,
              size: 'Small',
              weight: 'Bolder',
              color: priorityColor(params.ticket.priority),
              wrap: true,
            },
            {
              type: 'TextBlock',
              text: `${params.ticket.code} · ${params.ticket.title}`,
              size: 'Medium',
              weight: 'Bolder',
              wrap: true,
            },
            {
              type: 'FactSet',
              facts: [
                { title: 'Prioridade', value: params.ticket.priority },
                { title: 'Interação por', value: params.actorName },
                { title: 'Canal', value: String(params.ticket.channel || '-') },
              ],
            },
            {
              type: 'TextBlock',
              text: params.message.slice(0, 1200),
              wrap: true,
            },
          ],
        },
      },
    ],
  };

  try {
    const resp = await fetch(webhookCheck.url, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify(card),
    });
    if (!resp.ok) {
      const extra = await readErrorDetail(resp);
      return {
        provider: 'Microsoft Teams',
        recipient,
        status: 'error',
        detail: `Webhook do Teams retornou HTTP ${resp.status}${extra ? `: ${extra}` : ''}.`,
      };
    }
    return {
      provider: 'Microsoft Teams',
      recipient,
      status: 'sent',
      detail: 'Card entregue ao canal do Microsoft Teams.',
    };
  } catch {
    return {
      provider: 'Microsoft Teams',
      recipient,
      status: 'error',
      detail: 'Timeout ou falha de conexão com o webhook do Microsoft Teams.',
    };
  }
}

export async function deliverGoogleChatAlert(params: {
  ticket: AlertTicketInfo;
  actorName: string;
  eventLabel: string;
  message: string;
}): Promise<ChannelDeliveryOutcome> {
  const recipient = 'Espaço do Google Chat (Webhook)';
  const webhookCheck = validateWebhookEnvUrl(
    setting('GOOGLE_CHAT_WEBHOOK_URL'),
    'chat.googleapis.com'
  );
  if (!webhookCheck.ok || !webhookCheck.url) {
    return {
      provider: 'Google Chat',
      recipient,
      status: 'simulated',
      detail:
        'Canal preparado: clique em "Configurar" no card Google Chat e informe a URL do webhook do Espaço.',
    };
  }

  // Agrupa os alertas do mesmo chamado em uma única conversa do Espaço.
  const threadPerTicket = setting('GOOGLE_CHAT_THREAD_PER_TICKET') !== 'false';
  const url = new URL(webhookCheck.url);
  if (threadPerTicket) {
    url.searchParams.set('messageReplyOption', 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD');
  }

  try {
    const resp = await fetch(url.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        text: `*[Vértice ITSM · ${params.ticket.priority}]* ${params.ticket.code} — ${params.eventLabel}\n*Chamado:* ${params.ticket.title}\n*Interação por:* ${params.actorName}\n${params.message.slice(0, 1200)}`,
        ...(threadPerTicket
          ? { thread: { threadKey: `vertice-${params.ticket.code}`.slice(0, 120) } }
          : {}),
      }),
    });
    if (!resp.ok) {
      const extra = await readErrorDetail(resp);
      return {
        provider: 'Google Chat',
        recipient,
        status: 'error',
        detail: `Google Chat retornou HTTP ${resp.status}${extra ? `: ${extra}` : ''}.`,
      };
    }
    return {
      provider: 'Google Chat',
      recipient,
      status: 'sent',
      detail: threadPerTicket
        ? `Mensagem entregue no Espaço do Google Chat (conversa do ${params.ticket.code}).`
        : 'Mensagem entregue no Espaço do Google Chat.',
    };
  } catch {
    return {
      provider: 'Google Chat',
      recipient,
      status: 'error',
      detail: 'Falha de rede ao enviar alerta ao Google Chat.',
    };
  }
}

export async function deliverWhatsAppAlert(params: {
  toPhone: string;
  ticket: AlertTicketInfo;
  actorName: string;
  eventLabel: string;
  message: string;
}): Promise<ChannelDeliveryOutcome> {
  const normalizedPhone = normalizeWhatsAppPhone(params.toPhone);
  if (!normalizedPhone) {
    return {
      provider: 'WhatsApp Business',
      recipient: params.toPhone || 'Telefone inválido',
      status: 'error',
      detail:
        'Número WhatsApp inválido. Informe DDI + DDD + número (10 a 15 dígitos, ex: +5511998004400).',
    };
  }
  const recipient = `+${normalizedPhone}`;

  const waToken = setting('WHATSAPP_ACCESS_TOKEN');
  const waPhoneId = setting('WHATSAPP_PHONE_NUMBER_ID');
  const rawVersion = setting('WHATSAPP_API_VERSION') || DEFAULT_WHATSAPP_API_VERSION;
  const waVersion = WHATSAPP_API_VERSION_REGEX.test(rawVersion)
    ? rawVersion
    : DEFAULT_WHATSAPP_API_VERSION;
  const templateName = setting('WHATSAPP_TEMPLATE_NAME');
  const templateLanguage = setting('WHATSAPP_TEMPLATE_LANGUAGE') || 'pt_BR';
  const waGateway = validateWebhookEnvUrl(setting('WHATSAPP_GATEWAY_WEBHOOK_URL'));
  const gatewayToken = setting('WHATSAPP_GATEWAY_TOKEN');

  const formattedBody = [
    `*Vértice ITSM · ${params.eventLabel}*`,
    `*Chamado:* ${params.ticket.code} (${params.ticket.priority})`,
    `*Título:* ${params.ticket.title}`,
    `*Interação por:* ${params.actorName}`,
    '',
    params.message.slice(0, 1000),
  ].join('\n');

  if (waToken && waPhoneId && WHATSAPP_PHONE_ID_REGEX.test(waPhoneId)) {
    // Fora da janela de 24h a Meta só aceita modelos aprovados; com um modelo
    // configurado, ele é usado sempre (entrega garantida).
    const oneLine = (v: string, max: number) =>
      v.replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, max) || '-';
    const messagePayload = templateName
      ? {
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLanguage },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: oneLine(`${params.ticket.code} (${params.ticket.priority})`, 60) },
                  { type: 'text', text: oneLine(params.eventLabel, 120) },
                  { type: 'text', text: oneLine(params.ticket.title, 200) },
                  { type: 'text', text: oneLine(params.message, 700) },
                ],
              },
            ],
          },
        }
      : {
          type: 'text',
          text: { preview_url: false, body: formattedBody },
        };

    try {
      const resp = await fetch(
        `https://graph.facebook.com/${waVersion}/${encodeURIComponent(waPhoneId)}/messages`,
        {
          method: 'POST',
          redirect: 'manual',
          headers: {
            Authorization: `Bearer ${waToken}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(6000),
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: normalizedPhone,
            ...messagePayload,
          }),
        }
      );
      if (!resp.ok) {
        const extra = await readErrorDetail(resp);
        const hint =
          !templateName && /131047|24 hours|re-engagement/i.test(extra)
            ? ' Fora da janela de 24h: configure um modelo aprovado.'
            : '';
        return {
          provider: 'WhatsApp Business',
          recipient,
          status: 'error',
          detail: `WhatsApp Cloud API retornou HTTP ${resp.status}${extra ? `: ${extra}` : ''}.${hint}`,
        };
      }
      return {
        provider: 'WhatsApp Business',
        recipient,
        status: 'sent',
        detail: templateName
          ? `Modelo "${templateName}" enviado via WhatsApp Cloud API.`
          : 'Mensagem enviada via WhatsApp Cloud API.',
      };
    } catch {
      return {
        provider: 'WhatsApp Business',
        recipient,
        status: 'error',
        detail: 'Timeout/erro de comunicação com WhatsApp Cloud API.',
      };
    }
  }

  if (waGateway.ok && waGateway.url) {
    try {
      const resp = await fetch(waGateway.url, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          ...(gatewayToken ? { Authorization: `Bearer ${gatewayToken}` } : {}),
        },
        signal: AbortSignal.timeout(6000),
        body: JSON.stringify({
          to: normalizedPhone,
          ticketCode: params.ticket.code,
          priority: params.ticket.priority,
          eventLabel: params.eventLabel,
          message: formattedBody,
        }),
      });
      if (!resp.ok) {
        const extra = await readErrorDetail(resp);
        return {
          provider: 'WhatsApp Business',
          recipient,
          status: 'error',
          detail: `Gateway WhatsApp retornou HTTP ${resp.status}${extra ? `: ${extra}` : ''}.`,
        };
      }
      return {
        provider: 'WhatsApp Business',
        recipient,
        status: 'sent',
        detail: 'Mensagem entregue via Gateway WhatsApp configurado.',
      };
    } catch {
      return {
        provider: 'WhatsApp Business',
        recipient,
        status: 'error',
        detail: 'Erro ao chamar Gateway WhatsApp configurado.',
      };
    }
  }

  return {
    provider: 'WhatsApp Business',
    recipient,
    status: 'simulated',
    detail:
      'Canal preparado: clique em "Configurar" no card WhatsApp e informe o Access Token e o Phone Number ID.',
  };
}

export async function deliverMicrosoft365EmailAlert(params: {
  accessToken?: string;
  senderName?: string;
  senderEmail?: string;
  toEmail: string;
  ticket: AlertTicketInfo;
  eventLabel: string;
  message: string;
}): Promise<ChannelDeliveryOutcome> {
  const to = (params.toEmail || '').trim();
  if (!to || !EMAIL_REGEX.test(to)) {
    return {
      provider: 'Microsoft 365',
      recipient: to || 'E-mail inválido',
      status: 'error',
      detail: 'Endereço de e-mail destinatário inválido.',
    };
  }
  if (!params.accessToken) {
    return {
      provider: 'Microsoft 365',
      recipient: to,
      status: 'simulated',
      detail:
        'Sessão Microsoft 365 não conectada nesta estação; conecte sua conta Microsoft para enviar via Outlook.',
    };
  }

  const subject = `[Vértice ITSM · ${params.ticket.priority}] ${params.ticket.code} — ${params.ticket.title}`;
  const htmlContent = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; max-width: 600px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
      <div style="background: #0B1216; color: #ffffff; padding: 16px 20px; border-bottom: 2px solid #10B981;">
        <div style="font-size: 12px; color: #34D399; font-weight: 600;">Vértice ITSM · ${escapeHtml(params.eventLabel)}</div>
        <div style="font-size: 16px; font-weight: 700; margin-top: 4px;">${escapeHtml(params.ticket.code)} — ${escapeHtml(params.ticket.title)}</div>
      </div>
      <div style="padding: 20px; font-size: 14px; line-height: 1.6;">
        <p style="margin: 0 0 12px 0;"><strong>Prioridade:</strong> ${escapeHtml(params.ticket.priority)}</p>
        <p style="margin: 0 0 16px 0; white-space: pre-line;">${escapeHtml(params.message)}</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 16px 0;" />
        <p style="margin: 0; font-size: 12px; color: #64748b;">
          Alerta disparado via Microsoft 365 por ${escapeHtml(params.senderName || 'Operador')}${params.senderEmail ? ` (${escapeHtml(params.senderEmail)})` : ''}.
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
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(4500),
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
    if (!graphResp.ok) {
      return {
        provider: 'Microsoft 365',
        recipient: to,
        status: 'error',
        detail: `Microsoft Graph retornou HTTP ${graphResp.status}.`,
      };
    }
    return {
      provider: 'Microsoft 365',
      recipient: to,
      status: 'sent',
      detail: 'Enviado via Microsoft Graph /me/sendMail.',
    };
  } catch {
    return {
      provider: 'Microsoft 365',
      recipient: to,
      status: 'error',
      detail: 'Falha ao enviar e-mail via Microsoft Graph.',
    };
  }
}

export async function dispatchTicketInteractionAlerts(params: {
  state: ItsmWorkspaceState;
  ticket: Ticket;
  interactionEvent: EmailAlertEventType;
  interactionLabel: string;
  actorName: string;
  message: string;
  microsoftSession?: {
    accessToken: string;
    userName: string;
    userEmail: string;
  } | null;
}): Promise<{
  nextState: ItsmWorkspaceState;
  logsCreated: EmailAlertLog[];
}> {
  const { state, ticket, interactionEvent, interactionLabel, actorName, message } =
    params;
  const nowIso = new Date().toISOString();

  const matchingRule = (state.emailAlertRules ?? []).find(
    (r) => r.event === interactionEvent && r.enabled
  );
  if (!matchingRule) {
    return { nextState: state, logsCreated: [] };
  }

  const channels = matchingRule.channels ?? {
    microsoft365: true,
    microsoftTeams: true,
    googleChat: true,
    whatsapp: true,
  };

  const requester = state.users.find((u) => u.id === ticket.requesterId);
  const client = state.clients.find((c) => c.id === ticket.clientId);

  const targetEmail =
    matchingRule.recipientEmail?.trim() ||
    client?.primaryContactEmail ||
    requester?.email ||
    '';
  const targetPhone =
    matchingRule.recipientPhone?.trim() || requester?.phone || '';

  const tasks: Array<Promise<ChannelDeliveryOutcome>> = [];

  if (channels.microsoftTeams) {
    tasks.push(
      deliverMicrosoftTeamsAlert({
        ticket,
        actorName,
        eventLabel: interactionLabel,
        message,
      })
    );
  }
  if (channels.googleChat) {
    tasks.push(
      deliverGoogleChatAlert({
        ticket,
        actorName,
        eventLabel: interactionLabel,
        message,
      })
    );
  }
  if (channels.whatsapp && targetPhone) {
    tasks.push(
      deliverWhatsAppAlert({
        toPhone: targetPhone,
        ticket,
        actorName,
        eventLabel: interactionLabel,
        message,
      })
    );
  }
  if (channels.microsoft365 && targetEmail) {
    tasks.push(
      deliverMicrosoft365EmailAlert({
        accessToken: params.microsoftSession?.accessToken,
        senderName: params.microsoftSession?.userName,
        senderEmail: params.microsoftSession?.userEmail,
        toEmail: targetEmail,
        ticket,
        eventLabel: interactionLabel,
        message,
      })
    );
  }

  const outcomes = await Promise.all(tasks);
  if (outcomes.length === 0) {
    return { nextState: state, logsCreated: [] };
  }

  const logsCreated: EmailAlertLog[] = outcomes.map((out, idx) => ({
    id: `alog-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    ticketCode: ticket.code,
    recipient: out.recipient,
    provider: out.provider,
    eventLabel: interactionLabel,
    interactionType: interactionEvent,
    sentAt: nowIso,
    status: out.status,
    detail: out.detail,
  }));

  const usedProviders = new Set(outcomes.map((o) => o.provider));

  const nextState: ItsmWorkspaceState = {
    ...state,
    emailAlertLogs: [...logsCreated, ...(state.emailAlertLogs ?? [])].slice(
      0,
      100
    ),
    externalIntegrations: (state.externalIntegrations ?? []).map((conn) => {
      if (
        (conn.provider === 'Microsoft Teams' &&
          usedProviders.has('Microsoft Teams')) ||
        (conn.provider === 'Google Chat' && usedProviders.has('Google Chat')) ||
        (conn.provider === 'WhatsApp Business' &&
          usedProviders.has('WhatsApp Business'))
      ) {
        return {
          ...conn,
          lastEventAt: nowIso,
          eventsProcessedCount: (conn.eventsProcessedCount || 0) + 1,
        };
      }
      return conn;
    }),
  };

  return { nextState, logsCreated };
}
