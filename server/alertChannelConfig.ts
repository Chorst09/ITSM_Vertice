/**
 * Configuração dos canais de alerta (Microsoft 365/Teams, Google Chat e
 * WhatsApp) feita pela interface, no botão "Configurar" da Central de Alertas.
 *
 * Cada campo usa o mesmo nome da variável de ambiente correspondente. O valor
 * salvo pela interface tem prioridade; sem ele, vale o `.env` do servidor.
 * Segredos (tokens, client secret e URLs de webhook, que carregam chaves) são
 * gravados cifrados com AES-256-GCM e nunca voltam para o navegador.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  isPostgresEnabled,
  loadAlertChannelsConfigFromPostgres,
  saveAlertChannelsConfigToPostgres,
} from './db/postgres.ts';

export type AlertChannelGroup = 'microsoft' | 'googleChat' | 'whatsapp';

export interface AlertChannelFieldDef {
  key: string;
  group: AlertChannelGroup;
  label: string;
  secret: boolean;
  placeholder?: string;
  help?: string;
}

export const ALERT_CHANNEL_FIELDS: AlertChannelFieldDef[] = [
  {
    key: 'MICROSOFT_TEAMS_WEBHOOK_URL',
    group: 'microsoft',
    label: 'URL do Webhook do Teams (Workflows)',
    secret: true,
    placeholder: 'https://...powerplatform.com/... ou https://...logic.azure.com/...',
    help: 'No canal do Teams: ••• > Workflows > "Enviar alertas de webhook para um canal". Cole a URL gerada.',
  },
  {
    key: 'MICROSOFT_CLIENT_ID',
    group: 'microsoft',
    label: 'Client ID do aplicativo (Entra ID)',
    secret: false,
    placeholder: '00000000-0000-0000-0000-000000000000',
    help: 'Usado para enviar e-mails pelo Outlook 365 (permissão Mail.Send).',
  },
  {
    key: 'MICROSOFT_CLIENT_SECRET',
    group: 'microsoft',
    label: 'Client Secret do aplicativo',
    secret: true,
  },
  {
    key: 'MICROSOFT_TENANT_ID',
    group: 'microsoft',
    label: 'Tenant ID',
    secret: false,
    placeholder: 'common',
    help: 'Use o ID do seu tenant para restringir o login à sua organização.',
  },
  {
    key: 'GOOGLE_CHAT_WEBHOOK_URL',
    group: 'googleChat',
    label: 'URL do Webhook do Espaço',
    secret: true,
    placeholder: 'https://chat.googleapis.com/v1/spaces/.../messages?key=...&token=...',
    help: 'No Espaço do Google Chat: Apps e integrações > Webhooks > Adicionar webhook.',
  },
  {
    key: 'GOOGLE_CHAT_THREAD_PER_TICKET',
    group: 'googleChat',
    label: 'Agrupar alertas do mesmo chamado em uma conversa',
    secret: false,
  },
  {
    key: 'WHATSAPP_ACCESS_TOKEN',
    group: 'whatsapp',
    label: 'Access Token (usuário do sistema)',
    secret: true,
    help: 'Meta Business Suite > Usuários do sistema > Gerar token com whatsapp_business_messaging.',
  },
  {
    key: 'WHATSAPP_PHONE_NUMBER_ID',
    group: 'whatsapp',
    label: 'Phone Number ID',
    secret: false,
    placeholder: '123456789012345',
  },
  {
    key: 'WHATSAPP_API_VERSION',
    group: 'whatsapp',
    label: 'Versão da Graph API',
    secret: false,
    placeholder: 'v23.0',
  },
  {
    key: 'WHATSAPP_TEMPLATE_NAME',
    group: 'whatsapp',
    label: 'Modelo de mensagem aprovado (opcional)',
    secret: false,
    placeholder: 'alerta_chamado',
    help: 'Fora da janela de 24h a Meta só entrega modelos aprovados. O modelo recebe 4 variáveis: chamado, evento, título e mensagem.',
  },
  {
    key: 'WHATSAPP_TEMPLATE_LANGUAGE',
    group: 'whatsapp',
    label: 'Idioma do modelo',
    secret: false,
    placeholder: 'pt_BR',
  },
  {
    key: 'WHATSAPP_GATEWAY_WEBHOOK_URL',
    group: 'whatsapp',
    label: 'URL do Gateway corporativo (alternativa)',
    secret: true,
    placeholder: 'https://gateway.suaempresa.com.br/whatsapp/send',
    help: 'Usado quando a Cloud API não está configurada (Z-API, Twilio, Evolution API etc.).',
  },
  {
    key: 'WHATSAPP_GATEWAY_TOKEN',
    group: 'whatsapp',
    label: 'Token do Gateway (enviado como Bearer)',
    secret: true,
  },
];

const FIELD_BY_KEY = new Map(ALERT_CHANNEL_FIELDS.map((f) => [f.key, f]));

interface StoredValue {
  /** Texto puro (campos comuns) ou `enc:v1:<iv>:<tag>:<dados>` (segredos). */
  value: string;
  updatedAt: string;
  updatedBy: string;
}

export interface AlertChannelsConfigSnapshot {
  values: Record<string, StoredValue>;
  /** Chave gerada automaticamente quando VERTICE_CONFIG_KEY não existe. */
  generatedKey?: string;
}

let memory: AlertChannelsConfigSnapshot = { values: {} };
let loadedFromFile = false;

function dataDir(): string {
  return path.resolve(process.env['VERTICE_DATA_DIR'] || 'data');
}

function configFile(): string {
  return path.join(dataDir(), 'alert-channels.json');
}

function readFileSnapshot(): AlertChannelsConfigSnapshot {
  try {
    const file = configFile();
    if (!fs.existsSync(file)) return { values: {} };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<AlertChannelsConfigSnapshot>;
    return {
      values: parsed.values && typeof parsed.values === 'object' ? parsed.values : {},
      generatedKey: typeof parsed.generatedKey === 'string' ? parsed.generatedKey : undefined,
    };
  } catch (err) {
    console.error('[alert-channels] falha ao ler configuração:', err instanceof Error ? err.message : err);
    return { values: {} };
  }
}

function ensureLoaded(): void {
  if (isPostgresEnabled() || loadedFromFile) return;
  memory = readFileSnapshot();
  loadedFromFile = true;
}

function persist(): void {
  if (isPostgresEnabled()) {
    void saveAlertChannelsConfigToPostgres(memory).catch((err) =>
      console.error('[alert-channels] falha ao gravar no PostgreSQL:', err instanceof Error ? err.message : err)
    );
    return;
  }
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(memory, null, 2), { mode: 0o600 });
}

/** Carrega a configuração do PostgreSQL na inicialização. */
export async function primeAlertChannelsConfigFromPostgres(): Promise<void> {
  memory =
    (await loadAlertChannelsConfigFromPostgres<AlertChannelsConfigSnapshot>()) ?? { values: {} };
}

/** Apenas para testes. */
export function resetAlertChannelsConfigCache(): void {
  memory = { values: {} };
  loadedFromFile = false;
}

function encryptionKey(): Buffer {
  const fromEnv = process.env['VERTICE_CONFIG_KEY']?.trim();
  if (fromEnv) return crypto.createHash('sha256').update(fromEnv).digest();
  if (!memory.generatedKey) {
    memory.generatedKey = crypto.randomBytes(32).toString('hex');
  }
  return Buffer.from(memory.generatedKey, 'hex');
}

function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${data.toString('base64')}`;
}

function decrypt(stored: string): string | null {
  if (!stored.startsWith('enc:v1:')) return stored;
  const [, , ivB64, tagB64, dataB64] = stored.split(':');
  if (!ivB64 || !tagB64 || dataB64 === undefined) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    console.error('[alert-channels] não foi possível decifrar um valor salvo (VERTICE_CONFIG_KEY mudou?).');
    return null;
  }
}

function storedValue(key: string): string | null {
  ensureLoaded();
  const entry = memory.values[key];
  if (!entry) return null;
  const plain = decrypt(entry.value);
  return plain && plain.trim() ? plain.trim() : null;
}

/**
 * Valor efetivo de um campo: o salvo pela interface ou, na falta dele, a
 * variável de ambiente de mesmo nome.
 */
export function getChannelSetting(key: string): string | undefined {
  if (FIELD_BY_KEY.has(key)) {
    const fromUi = storedValue(key);
    if (fromUi) return fromUi;
  }
  const fromEnv = process.env[key];
  return fromEnv && fromEnv.trim() ? fromEnv.trim() : undefined;
}

export function isChannelSettingKey(key: string): boolean {
  return FIELD_BY_KEY.has(key);
}

export interface AlertChannelFieldView extends AlertChannelFieldDef {
  source: 'ui' | 'env' | 'none';
  /** Valor visível (campos comuns) ou máscara com os 4 últimos caracteres. */
  display: string;
  updatedAt?: string;
  updatedBy?: string;
}

function mask(value: string): string {
  if (value.length <= 8) return '••••';
  return `••••${value.slice(-4)}`;
}

/** Visão segura para o navegador: segredos chegam apenas mascarados. */
export function getAlertChannelsConfigView(): AlertChannelFieldView[] {
  ensureLoaded();
  return ALERT_CHANNEL_FIELDS.map((field) => {
    const fromUi = storedValue(field.key);
    const fromEnv = process.env[field.key]?.trim() || '';
    const effective = fromUi ?? fromEnv;
    const source: AlertChannelFieldView['source'] = fromUi ? 'ui' : fromEnv ? 'env' : 'none';
    const entry = memory.values[field.key];
    return {
      ...field,
      source,
      display: effective ? (field.secret ? mask(effective) : effective) : '',
      updatedAt: fromUi ? entry?.updatedAt : undefined,
      updatedBy: fromUi ? entry?.updatedBy : undefined,
    };
  });
}

export type AlertChannelValidator = (key: string, value: string) => string | null;

/**
 * Aplica alterações vindas da interface. `null` ou texto vazio remove o valor
 * salvo (volta a valer o `.env`); chaves ausentes ficam como estão.
 */
export function updateAlertChannelsConfig(
  changes: Record<string, unknown>,
  actorName: string,
  validate: AlertChannelValidator
): { ok: true; changedKeys: string[] } | { ok: false; error: string; field?: string } {
  ensureLoaded();
  const pending: Array<[string, string | null]> = [];
  for (const [key, raw] of Object.entries(changes)) {
    const field = FIELD_BY_KEY.get(key);
    if (!field) return { ok: false, error: `Campo desconhecido: ${key}.`, field: key };
    if (raw !== null && typeof raw !== 'string') {
      return { ok: false, error: `Valor inválido para ${field.label}.`, field: key };
    }
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value.length > 2048) {
      return { ok: false, error: `${field.label}: valor muito longo.`, field: key };
    }
    if (value) {
      const error = validate(key, value);
      if (error) return { ok: false, error: `${field.label}: ${error}`, field: key };
    }
    pending.push([key, value || null]);
  }

  const nowIso = new Date().toISOString();
  const changedKeys: string[] = [];
  for (const [key, value] of pending) {
    const field = FIELD_BY_KEY.get(key)!;
    if (value === null) {
      if (memory.values[key]) {
        delete memory.values[key];
        changedKeys.push(key);
      }
      continue;
    }
    memory.values[key] = {
      value: field.secret ? encrypt(value) : value,
      updatedAt: nowIso,
      updatedBy: actorName.slice(0, 120),
    };
    changedKeys.push(key);
  }
  if (changedKeys.length > 0) persist();
  return { ok: true, changedKeys };
}
