import { escapeHtml } from './oauthHelpers.ts';
import { validateIntegrationApiUrl } from './integrations.ts';
import type {
  AlertDeliveryProvider,
  EmailAlertEventType,
  EmailAlertLog,
  ItsmWorkspaceState,
  Ticket,
} from '../src/types/itsm.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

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
    process.env['MICROSOFT_CLIENT_ID']?.trim() &&
      process.env['MICROSOFT_CLIENT_SECRET']?.trim()
  );
  const teamsCheck = validateWebhookEnvUrl(
    process.env['MICROSOFT_TEAMS_WEBHOOK_URL']
  );
  const gchatCheck = validateWebhookEnvUrl(
    process.env['GOOGLE_CHAT_WEBHOOK_URL'],
    'chat.googleapis.com'
  );
  const waCloud = Boolean(
    process.env['WHATSAPP_ACCESS_TOKEN']?.trim() &&
      process.env['WHATSAPP_PHONE_NUMBER_ID']?.trim()
  );
  const waGw = validateWebhookEnvUrl(
    process.env['WHATSAPP_GATEWAY_WEBHOOK_URL']
  );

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
  ticket: Ticket;
  actorName: string;
  eventLabel: string;
  message: string;
}): Promise<ChannelDeliveryOutcome> {
  const webhookCheck = validateWebhookEnvUrl(
    process.env['MICROSOFT_TEAMS_WEBHOOK_URL']
  );
  if (!webhookCheck.ok || !webhookCheck.url) {
    return {
      provider: 'Microsoft Teams',
      recipient: 'Canal NOC (Teams Webhook)',
      status: 'simulated',
      detail:
        'Canal preparado — defina MICROSOFT_TEAMS_WEBHOOK_URL nas variáveis do servidor para envio real ao Teams.',
    };
  }

  try {
    const resp = await fetch(webhookCheck.url, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        '@type': 'MessageCard',
        '@context': 'https://schema.org/extensions',
        themeColor: params.ticket.priority === 'P1' ? 'EF4444' : '10B981',
        summary: `[${params.ticket.priority}] ${params.ticket.code} — ${params.eventLabel}`,
        sections: [
          {
            activityTitle: `Vértice ITSM · ${params.eventLabel}`,
            activitySubtitle: `${params.ticket.code} (${params.ticket.priority}) · ${params.ticket.title}`,
            facts: [
              { name: 'Autor da interação', value: params.actorName },
              { name: 'Canal', value: params.ticket.channel },
            ],
            text: params.message.slice(0, 1200),
            markdown: false,
          },
        ],
      }),
    });
    if (!resp.ok) {
      return {
        provider: 'Microsoft Teams',
        recipient: 'Canal NOC (Teams Webhook)',
        status: 'error',
        detail: `Webhook Teams retornou HTTP ${resp.status}.`,
      };
    }
    return {
      provider: 'Microsoft Teams',
      recipient: 'Canal NOC (Teams Webhook)',
      status: 'sent',
      detail: 'Card entregue ao canal Microsoft Teams.',
    };
  } catch {
    return {
      provider: 'Microsoft Teams',
      recipient: 'Canal NOC (Teams Webhook)',
      status: 'error',
      detail: 'Timeout ou falha de conexão com webhook Microsoft Teams.',
    };
  }
}

export async function deliverGoogleChatAlert(params: {
  ticket: Ticket;
  actorName: string;
  eventLabel: string;
  message: string;
}): Promise<ChannelDeliveryOutcome> {
  const webhookCheck = validateWebhookEnvUrl(
    process.env['GOOGLE_CHAT_WEBHOOK_URL'],
    'chat.googleapis.com'
  );
  if (!webhookCheck.ok || !webhookCheck.url) {
    return {
      provider: 'Google Chat',
      recipient: 'Espaço Google Chat (Webhook)',
      status: 'simulated',
      detail:
        'Canal preparado — defina GOOGLE_CHAT_WEBHOOK_URL no servidor (Gmail permanece desativado).',
    };
  }

  try {
    const resp = await fetch(webhookCheck.url, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        text: `*[Vértice ITSM · ${params.ticket.priority}]* ${params.ticket.code} — ${params.eventLabel}\n*Chamado:* ${params.ticket.title}\n*Interação por:* ${params.actorName}\n${params.message.slice(0, 1200)}`,
      }),
    });
    if (!resp.ok) {
      return {
        provider: 'Google Chat',
        recipient: 'Espaço Google Chat (Webhook)',
        status: 'error',
        detail: `Google Chat Webhook retornou HTTP ${resp.status}.`,
      };
    }
    return {
      provider: 'Google Chat',
      recipient: 'Espaço Google Chat (Webhook)',
      status: 'sent',
      detail: 'Mensagem entregue ao Espaço Google Chat.',
    };
  } catch {
    return {
      provider: 'Google Chat',
      recipient: 'Espaço Google Chat (Webhook)',
      status: 'error',
      detail: 'Falha de rede ao enviar alerta ao Google Chat.',
    };
  }
}

export async function deliverWhatsAppAlert(params: {
  toPhone: string;
  ticket: Ticket;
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

  const waToken = process.env['WHATSAPP_ACCESS_TOKEN']?.trim();
  const waPhoneId = process.env['WHATSAPP_PHONE_NUMBER_ID']?.trim();
  const waGateway = validateWebhookEnvUrl(
    process.env['WHATSAPP_GATEWAY_WEBHOOK_URL']
  );

  const formattedBody = [
    `*Vértice ITSM · ${params.eventLabel}*`,
    `*Chamado:* ${params.ticket.code} (${params.ticket.priority})`,
    `*Título:* ${params.ticket.title}`,
    `*Interação por:* ${params.actorName}`,
    '',
    params.message.slice(0, 1000),
  ].join('\n');

  if (waToken && waPhoneId && /^[a-zA-Z0-9_-]{4,64}$/.test(waPhoneId)) {
    try {
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(waPhoneId)}/messages`,
        {
          method: 'POST',
          redirect: 'manual',
          headers: {
            Authorization: `Bearer ${waToken}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(4500),
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: normalizedPhone,
            type: 'text',
            text: {
              preview_url: false,
              body: formattedBody,
            },
          }),
        }
      );
      if (!resp.ok) {
        return {
          provider: 'WhatsApp Business',
          recipient: `+${normalizedPhone}`,
          status: 'error',
          detail: `WhatsApp Cloud API retornou HTTP ${resp.status}.`,
        };
      }
      return {
        provider: 'WhatsApp Business',
        recipient: `+${normalizedPhone}`,
        status: 'sent',
        detail: 'Mensagem enviada via WhatsApp Business Cloud API.',
      };
    } catch {
      return {
        provider: 'WhatsApp Business',
        recipient: `+${normalizedPhone}`,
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
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(4000),
        body: JSON.stringify({
          to: normalizedPhone,
          ticketCode: params.ticket.code,
          priority: params.ticket.priority,
          eventLabel: params.eventLabel,
          message: formattedBody,
        }),
      });
      if (!resp.ok) {
        return {
          provider: 'WhatsApp Business',
          recipient: `+${normalizedPhone}`,
          status: 'error',
          detail: `Gateway WhatsApp retornou HTTP ${resp.status}.`,
        };
      }
      return {
        provider: 'WhatsApp Business',
        recipient: `+${normalizedPhone}`,
        status: 'sent',
        detail: 'Mensagem entregue via Gateway WhatsApp configurado.',
      };
    } catch {
      return {
        provider: 'WhatsApp Business',
        recipient: `+${normalizedPhone}`,
        status: 'error',
        detail: 'Erro ao chamar Gateway WhatsApp configurado.',
      };
    }
  }

  return {
    provider: 'WhatsApp Business',
    recipient: `+${normalizedPhone}`,
    status: 'simulated',
    detail:
      'Canal preparado — configure WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID no servidor para entrega real.',
  };
}

export async function deliverMicrosoft365EmailAlert(params: {
  accessToken?: string;
  senderName?: string;
  senderEmail?: string;
  toEmail: string;
  ticket: Ticket;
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
