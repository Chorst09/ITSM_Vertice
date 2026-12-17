import { describe, expect, it } from 'vitest';
import { createInitialSeedState } from '../src/data/seedData';
import {
  dispatchTicketInteractionAlerts,
  getAlertChannelsStatus,
  normalizeWhatsAppPhone,
  validateWebhookEnvUrl,
} from '../server/alertChannels';

describe('Canais de Alerta Multicanal (Google Chat, Microsoft Teams/365 e WhatsApp)', () => {
  it('normaliza telefones WhatsApp para padrão internacional de dígitos (10 a 15 dígitos)', () => {
    expect(normalizeWhatsAppPhone('+55 (11) 99800-4400')).toBe('5511998004400');
    expect(normalizeWhatsAppPhone('5511987654321')).toBe('5511987654321');
    expect(normalizeWhatsAppPhone('12345')).toBeNull();
    expect(normalizeWhatsAppPhone('')).toBeNull();
    expect(normalizeWhatsAppPhone('123456789012345678')).toBeNull();
  });

  it('valida URLs de webhook contra HTTP, endereços internos e garante host chat.googleapis.com para Google Chat', () => {
    expect(
      validateWebhookEnvUrl(
        'https://chat.googleapis.com/v1/spaces/AAA123/messages?key=k&token=t',
        'chat.googleapis.com'
      ).ok
    ).toBe(true);

    expect(
      validateWebhookEnvUrl(
        'https://evil.example.com/v1/spaces/AAA123/messages',
        'chat.googleapis.com'
      ).ok
    ).toBe(false);

    expect(
      validateWebhookEnvUrl('http://chat.googleapis.com/v1/spaces/x', 'chat.googleapis.com').ok
    ).toBe(false);

    expect(
      validateWebhookEnvUrl('https://127.0.0.1/webhook').ok
    ).toBe(false);

    expect(
      validateWebhookEnvUrl('https://169.254.169.254/latest/meta-data').ok
    ).toBe(false);
  });

  it('mantém gmailEnabled sempre desativado e expõe apenas booleanos de prontidão sem vazar segredos', () => {
    const prevGChat = process.env['GOOGLE_CHAT_WEBHOOK_URL'];
    const prevTeams = process.env['MICROSOFT_TEAMS_WEBHOOK_URL'];
    const prevWaToken = process.env['WHATSAPP_ACCESS_TOKEN'];
    const prevWaPhone = process.env['WHATSAPP_PHONE_NUMBER_ID'];

    process.env['GOOGLE_CHAT_WEBHOOK_URL'] =
      'https://chat.googleapis.com/v1/spaces/SPACE1/messages?key=secret-gchat-val';
    process.env['MICROSOFT_TEAMS_WEBHOOK_URL'] =
      'https://outlook.office.com/webhook/teams-secret-path';
    process.env['WHATSAPP_ACCESS_TOKEN'] = 'wa-token-secret-value';
    process.env['WHATSAPP_PHONE_NUMBER_ID'] = '998877665544';

    const status = getAlertChannelsStatus(false);

    if (prevGChat === undefined) delete process.env['GOOGLE_CHAT_WEBHOOK_URL'];
    else process.env['GOOGLE_CHAT_WEBHOOK_URL'] = prevGChat;
    if (prevTeams === undefined) delete process.env['MICROSOFT_TEAMS_WEBHOOK_URL'];
    else process.env['MICROSOFT_TEAMS_WEBHOOK_URL'] = prevTeams;
    if (prevWaToken === undefined) delete process.env['WHATSAPP_ACCESS_TOKEN'];
    else process.env['WHATSAPP_ACCESS_TOKEN'] = prevWaToken;
    if (prevWaPhone === undefined) delete process.env['WHATSAPP_PHONE_NUMBER_ID'];
    else process.env['WHATSAPP_PHONE_NUMBER_ID'] = prevWaPhone;

    expect(status.gmailEnabled).toBe(false);
    expect(status.googleChatConfigured).toBe(true);
    expect(status.microsoftTeamsConfigured).toBe(true);
    expect(status.whatsappCloudConfigured).toBe(true);
    expect(status.microsoftOAuthConnected).toBe(false);

    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain('secret-gchat-val');
    expect(serialized).not.toContain('teams-secret-path');
    expect(serialized).not.toContain('wa-token-secret-value');
  });

  it('dispara alertas automáticos nas interações de chamado para Teams, Google Chat, WhatsApp e Microsoft 365', async () => {
    const seed = createInitialSeedState();
    const ticket = seed.tickets[0]!;

    const result = await dispatchTicketInteractionAlerts({
      state: seed,
      ticket,
      interactionEvent: 'ticket_comment_public',
      interactionLabel: 'Nova Resposta Pública no Chamado',
      actorName: 'Analista N2 Teste',
      message: 'Substituição de módulo SFP+ realizada; link em monitoramento.',
      microsoftSession: null,
    });

    const providers = result.logsCreated.map((l) => l.provider);
    expect(providers).toContain('Microsoft Teams');
    expect(providers).toContain('Google Chat');
    expect(providers).toContain('WhatsApp Business');
    expect(providers).toContain('Microsoft 365');
    expect(result.logsCreated.every((l) => l.ticketCode === ticket.code)).toBe(
      true
    );
    expect(
      result.nextState.emailAlertLogs.length
    ).toBeGreaterThanOrEqual(seed.emailAlertLogs.length + 4);
  });

  it('não gera disparos quando a regra do evento está pausada ou desativada', async () => {
    const seed = createInitialSeedState();
    const pausedState = {
      ...seed,
      emailAlertRules: seed.emailAlertRules.map((r) =>
        r.event === 'ticket_comment_internal' ? { ...r, enabled: false } : r
      ),
    };
    const ticket = pausedState.tickets[0]!;

    const result = await dispatchTicketInteractionAlerts({
      state: pausedState,
      ticket,
      interactionEvent: 'ticket_comment_internal',
      interactionLabel: 'Nota Técnica Interna',
      actorName: 'Operador',
      message: 'Nota interna confidencial.',
      microsoftSession: null,
    });

    expect(result.logsCreated).toHaveLength(0);
    expect(result.nextState.emailAlertLogs).toHaveLength(
      pausedState.emailAlertLogs.length
    );
  });
});
