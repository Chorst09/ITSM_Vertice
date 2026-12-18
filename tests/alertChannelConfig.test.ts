import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAlertChannelsConfigView,
  getChannelSetting,
  resetAlertChannelsConfigCache,
  updateAlertChannelsConfig,
} from '../server/alertChannelConfig';
import {
  deliverGoogleChatAlert,
  deliverMicrosoftTeamsAlert,
  deliverWhatsAppAlert,
} from '../server/alertChannels';

const ticket = { code: 'INC-1', priority: 'P1', title: 'Queda', channel: 'Portal' } as const;
const noValidation = () => null;

describe('Configuração dos canais de alerta pela interface', () => {
  let tempDir: string;
  let prevDataDir: string | undefined;
  const envKeys = [
    'MICROSOFT_TEAMS_WEBHOOK_URL',
    'GOOGLE_CHAT_WEBHOOK_URL',
    'WHATSAPP_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_TEMPLATE_NAME',
    'WHATSAPP_GATEWAY_WEBHOOK_URL',
  ];
  const prevEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertice-alerts-'));
    prevDataDir = process.env['VERTICE_DATA_DIR'];
    process.env['VERTICE_DATA_DIR'] = tempDir;
    for (const k of envKeys) {
      prevEnv[k] = process.env[k];
      delete process.env[k];
    }
    resetAlertChannelsConfigCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (prevDataDir === undefined) delete process.env['VERTICE_DATA_DIR'];
    else process.env['VERTICE_DATA_DIR'] = prevDataDir;
    for (const k of envKeys) {
      if (prevEnv[k] === undefined) delete process.env[k];
      else process.env[k] = prevEnv[k];
    }
    resetAlertChannelsConfigCache();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('valor salvo na interface tem prioridade sobre o .env e segredos ficam cifrados no disco', () => {
    process.env['WHATSAPP_ACCESS_TOKEN'] = 'token-do-env';
    expect(getChannelSetting('WHATSAPP_ACCESS_TOKEN')).toBe('token-do-env');

    const result = updateAlertChannelsConfig(
      { WHATSAPP_ACCESS_TOKEN: 'EAAG-token-da-interface-1234', WHATSAPP_PHONE_NUMBER_ID: '998877' },
      'Admin',
      noValidation
    );
    expect(result.ok).toBe(true);
    expect(getChannelSetting('WHATSAPP_ACCESS_TOKEN')).toBe('EAAG-token-da-interface-1234');

    const raw = fs.readFileSync(path.join(tempDir, 'alert-channels.json'), 'utf8');
    expect(raw).not.toContain('EAAG-token-da-interface-1234');
    expect(raw).toContain('998877');

    // Relê do disco
    resetAlertChannelsConfigCache();
    expect(getChannelSetting('WHATSAPP_ACCESS_TOKEN')).toBe('EAAG-token-da-interface-1234');

    const view = getAlertChannelsConfigView();
    const tokenView = view.find((f) => f.key === 'WHATSAPP_ACCESS_TOKEN')!;
    expect(tokenView.source).toBe('ui');
    expect(tokenView.display).toBe('••••1234');
    expect(JSON.stringify(view)).not.toContain('EAAG-token-da-interface-1234');

    // Limpar volta a valer o .env
    updateAlertChannelsConfig({ WHATSAPP_ACCESS_TOKEN: null }, 'Admin', noValidation);
    expect(getChannelSetting('WHATSAPP_ACCESS_TOKEN')).toBe('token-do-env');
  });

  it('rejeita campos desconhecidos e valores reprovados pela validação', () => {
    expect(updateAlertChannelsConfig({ PATH: '/tmp' }, 'Admin', noValidation).ok).toBe(false);
    const res = updateAlertChannelsConfig(
      { GOOGLE_CHAT_WEBHOOK_URL: 'https://evil.example.com' },
      'Admin',
      () => 'host inválido'
    );
    expect(res.ok).toBe(false);
    expect(getChannelSetting('GOOGLE_CHAT_WEBHOOK_URL')).toBeUndefined();
  });

  it('Teams envia Adaptive Card (formato aceito pelos webhooks do Workflows)', async () => {
    updateAlertChannelsConfig(
      { MICROSOFT_TEAMS_WEBHOOK_URL: 'https://prod-00.westus.logic.azure.com/workflows/abc' },
      'Admin',
      noValidation
    );
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await deliverMicrosoftTeamsAlert({ ticket, actorName: 'Ana', eventLabel: 'Teste', message: 'oi' });
    expect(out.status).toBe('sent');
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
    expect(body.attachments[0].content.type).toBe('AdaptiveCard');
  });

  it('Google Chat agrupa alertas do mesmo chamado em uma conversa', async () => {
    updateAlertChannelsConfig(
      { GOOGLE_CHAT_WEBHOOK_URL: 'https://chat.googleapis.com/v1/spaces/AAA/messages?key=k&token=t' },
      'Admin',
      noValidation
    );
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await deliverGoogleChatAlert({ ticket, actorName: 'Ana', eventLabel: 'Teste', message: 'oi' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD');
    expect(JSON.parse(init.body as string).thread.threadKey).toBe('vertice-INC-1');
  });

  it('WhatsApp usa modelo aprovado quando configurado e mostra o erro devolvido pela Meta', async () => {
    updateAlertChannelsConfig(
      {
        WHATSAPP_ACCESS_TOKEN: 'tok-123456789',
        WHATSAPP_PHONE_NUMBER_ID: '998877665544',
        WHATSAPP_TEMPLATE_NAME: 'alerta_chamado',
      },
      'Admin',
      noValidation
    );
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: 132001, message: 'Template name does not exist' } }), {
          status: 400,
        })
    );
    vi.stubGlobal('fetch', fetchMock);
    const out = await deliverWhatsAppAlert({
      toPhone: '+55 11 99800-4400',
      ticket,
      actorName: 'Ana',
      eventLabel: 'Teste',
      message: 'linha 1\nlinha 2',
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('graph.facebook.com/v23.0/998877665544/messages');
    const body = JSON.parse(init.body as string);
    expect(body.type).toBe('template');
    expect(body.template.name).toBe('alerta_chamado');
    expect(body.template.components[0].parameters[3].text).toBe('linha 1 linha 2');
    expect(out.status).toBe('error');
    expect(out.detail).toContain('Template name does not exist');
  });
});
