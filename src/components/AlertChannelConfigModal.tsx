import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  RotateCcw,
  Save,
  Send,
  Settings2,
  X,
} from 'lucide-react';
import { authFetch } from '../utils/authToken';
import type { AlertChannelsStatusClient } from '../context/ItsmContext';

export type AlertChannelGroup = 'microsoft' | 'googleChat' | 'whatsapp';

interface FieldView {
  key: string;
  group: AlertChannelGroup;
  label: string;
  secret: boolean;
  placeholder?: string;
  help?: string;
  source: 'ui' | 'env' | 'none';
  display: string;
  updatedAt?: string;
  updatedBy?: string;
}

interface ConfigResponse {
  ok?: boolean;
  canEdit?: boolean;
  fields?: FieldView[];
  channels?: AlertChannelsStatusClient;
  callbackUri?: string;
  error?: string;
}

interface TestOutcome {
  status: 'sent' | 'simulated' | 'error';
  detail: string;
  recipient: string;
}

const GROUP_META: Record<
  AlertChannelGroup,
  {
    title: string;
    subtitle: string;
    steps: string[];
    tests: Array<{ channel: string; label: string; needsRecipient?: 'phone' | 'email' }>;
  }
> = {
  microsoft: {
    title: 'Configurar Microsoft 365 & Teams',
    subtitle: 'Cards no canal do Teams e e-mail pelo Outlook 365',
    steps: [
      'Teams: no canal desejado, abra ••• > Workflows > "Enviar alertas de webhook para um canal", conclua o assistente e copie a URL gerada.',
      'Outlook: no portal Entra ID, registre um aplicativo, adicione a permissão delegada Mail.Send e cadastre a URL de callback abaixo como "Web redirect URI".',
      'Gere um Client Secret em "Certificados e segredos" e cole o valor (não o ID) aqui.',
    ],
    tests: [
      { channel: 'teams', label: 'Testar Teams' },
      { channel: 'outlook', label: 'Testar Outlook', needsRecipient: 'email' },
    ],
  },
  googleChat: {
    title: 'Configurar Google Chat',
    subtitle: 'Alertas em um Espaço do Google Chat via webhook',
    steps: [
      'Abra o Espaço do Google Chat que receberá os alertas.',
      'Clique no nome do Espaço > Apps e integrações > Webhooks > Adicionar webhook.',
      'Dê um nome (ex: Vértice ITSM), salve e copie a URL gerada (começa com https://chat.googleapis.com).',
    ],
    tests: [{ channel: 'googleChat', label: 'Testar Google Chat' }],
  },
  whatsapp: {
    title: 'Configurar WhatsApp Business',
    subtitle: 'Meta Cloud API (recomendado) ou gateway corporativo',
    steps: [
      'No Meta for Developers, abra seu app > WhatsApp > Configuração da API e copie o Phone Number ID.',
      'Em Meta Business Suite > Usuários do sistema, gere um token permanente com a permissão whatsapp_business_messaging.',
      'Para avisar quem não falou com sua empresa nas últimas 24h, crie e aprove um modelo (categoria Utilidade) com 4 variáveis: {{1}} chamado, {{2}} evento, {{3}} título, {{4}} mensagem.',
    ],
    tests: [{ channel: 'whatsapp', label: 'Testar WhatsApp', needsRecipient: 'phone' }],
  },
};

interface Props {
  open: boolean;
  group: AlertChannelGroup;
  defaultEmail?: string;
  onClose: () => void;
  onSaved?: (channels: AlertChannelsStatusClient | undefined) => void;
}

export function AlertChannelConfigModal({ open, group, defaultEmail, onClose, onSaved }: Props) {
  const [fields, setFields] = useState<FieldView[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [callbackUri, setCallbackUri] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string | null>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestOutcome | null>(null);
  const [testPhone, setTestPhone] = useState('');
  const [testEmail, setTestEmail] = useState(defaultEmail ?? '');

  const meta = GROUP_META[group];

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await authFetch('/api/alerts/channels-config');
      const data = (await resp.json().catch(() => ({}))) as ConfigResponse;
      if (!resp.ok || !data.fields) {
        setError(data.error || 'Não foi possível carregar a configuração.');
        return;
      }
      setFields(data.fields);
      setCanEdit(Boolean(data.canEdit));
      setCallbackUri(data.callbackUri || '');
    } catch {
      setError('Falha de rede ao carregar a configuração.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setDrafts({});
    setRevealed({});
    setSavedMsg(null);
    setTestResult(null);
    void load();
  }, [open, group, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const groupFields = useMemo(() => fields.filter((f) => f.group === group), [fields, group]);
  const dirty = Object.keys(drafts).length > 0;

  if (!open) return null;

  const setDraft = (key: string, value: string | null) => {
    setSavedMsg(null);
    setDrafts((prev) => ({ ...prev, [key]: value }));
  };

  const discardDraft = (key: string) => {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSave = async () => {
    if (!dirty) return;
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const resp = await authFetch('/api/alerts/channels-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: drafts }),
      });
      const data = (await resp.json().catch(() => ({}))) as ConfigResponse;
      if (!resp.ok || !data.fields) {
        setError(data.error || 'Não foi possível salvar.');
        return;
      }
      setFields(data.fields);
      setDrafts({});
      setRevealed({});
      setSavedMsg('Configuração salva. Já vale para os próximos alertas.');
      onSaved?.(data.channels);
    } catch {
      setError('Falha de rede ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (channel: string, needsRecipient?: 'phone' | 'email') => {
    setTesting(channel);
    setTestResult(null);
    try {
      const resp = await authFetch('/api/alerts/channels-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel,
          recipient:
            needsRecipient === 'phone' ? testPhone : needsRecipient === 'email' ? testEmail : undefined,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { outcome?: TestOutcome; error?: string };
      if (data.outcome) setTestResult(data.outcome);
      else setTestResult({ status: 'error', detail: data.error || 'Falha no teste.', recipient: '' });
    } catch {
      setTestResult({ status: 'error', detail: 'Falha de rede ao testar.', recipient: '' });
    } finally {
      setTesting(null);
    }
  };

  const sourceBadge = (f: FieldView) => {
    if (f.key in drafts) {
      return drafts[f.key] === null ? (
        <span className="text-red-600 dark:text-red-400">Será removido</span>
      ) : (
        <span className="text-sky-600 dark:text-sky-400">Alterado</span>
      );
    }
    if (f.source === 'ui') return <span className="text-emerald-600 dark:text-emerald-400">Salvo na interface</span>;
    if (f.source === 'env') return <span className="text-slate-500 dark:text-slate-400">Definido no .env</span>;
    return <span className="text-slate-400">Não definido</span>;
  };

  const inputClass =
    'w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 disabled:opacity-60';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#2B3820] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-center">
              <Settings2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{meta.title}</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{meta.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1B2513]"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4 space-y-4">
          <details className="rounded-lg border border-slate-200 dark:border-[#2B3820] bg-slate-50/70 dark:bg-[#1B2513] p-3 text-[11px]" open>
            <summary className="cursor-pointer font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5" /> Como obter os dados
            </summary>
            <ol className="mt-2 list-decimal pl-5 space-y-1 text-slate-600 dark:text-slate-300 leading-relaxed">
              {meta.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            {group === 'microsoft' && callbackUri && (
              <p className="mt-2 text-slate-500 dark:text-slate-400">
                URL de callback:{' '}
                <code className="font-mono text-slate-700 dark:text-slate-200 break-all">{callbackUri}</code>
              </p>
            )}
          </details>

          {!canEdit && !loading && fields.length > 0 && (
            <div className="rounded-lg border border-amber-300/50 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300 flex items-start gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              Apenas o perfil Master pode alterar estas credenciais. Você pode ver o estado e enviar testes.
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 text-[11px] text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Carregando configuração...
            </div>
          ) : (
            <div className="space-y-3">
              {groupFields.map((f) => {
                const draft = drafts[f.key];
                const isBoolean = f.key === 'GOOGLE_CHAT_THREAD_PER_TICKET';
                if (isBoolean) {
                  const current = draft !== undefined && draft !== null ? draft : f.display || 'true';
                  return (
                    <label key={f.key} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        disabled={!canEdit}
                        checked={current !== 'false'}
                        onChange={(e) => setDraft(f.key, e.target.checked ? 'true' : 'false')}
                      />
                      <span>
                        {f.label}
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          Cada chamado vira uma conversa no Espaço, e as novas interações chegam como respostas.
                        </span>
                      </span>
                    </label>
                  );
                }
                const value =
                  draft === undefined || draft === null ? (f.secret ? '' : f.display) : draft;
                return (
                  <div key={f.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <label htmlFor={`cfg-${f.key}`} className="font-semibold text-slate-700 dark:text-slate-200">
                        {f.label}
                      </label>
                      {sourceBadge(f)}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <input
                          id={`cfg-${f.key}`}
                          type={f.secret && !revealed[f.key] ? 'password' : 'text'}
                          autoComplete="off"
                          spellCheck={false}
                          disabled={!canEdit}
                          value={value}
                          placeholder={
                            f.secret && f.display
                              ? `${f.display} (deixe em branco para manter)`
                              : f.placeholder || ''
                          }
                          onChange={(e) => {
                            const v = e.target.value;
                            if (!f.secret && v === f.display) discardDraft(f.key);
                            else if (f.secret && v === '') discardDraft(f.key);
                            else setDraft(f.key, v);
                          }}
                          className={`${inputClass} font-mono ${f.secret ? 'pr-8' : ''}`}
                        />
                        {f.secret && (
                          <button
                            type="button"
                            onClick={() => setRevealed((p) => ({ ...p, [f.key]: !p[f.key] }))}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            aria-label={revealed[f.key] ? 'Ocultar' : 'Mostrar'}
                          >
                            {revealed[f.key] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </div>
                      {canEdit && f.source === 'ui' && draft === undefined && (
                        <button
                          type="button"
                          onClick={() => setDraft(f.key, null)}
                          title="Remover o valor salvo (volta a valer o .env)"
                          className="rounded-md border border-slate-200 dark:border-[#2B3820] p-2 text-slate-500 hover:text-red-600"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {f.help && <p className="text-[11px] text-slate-500 dark:text-slate-400">{f.help}</p>}
                    {f.source === 'ui' && f.updatedBy && draft === undefined && (
                      <p className="text-[10px] text-slate-400">
                        Alterado por {f.updatedBy}
                        {f.updatedAt ? ` em ${new Date(f.updatedAt).toLocaleString('pt-BR')}` : ''}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="rounded-lg border border-slate-200 dark:border-[#2B3820] p-3 space-y-2">
            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">Enviar mensagem de teste</div>
            {dirty && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">Salve as alterações antes de testar.</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {meta.tests.map((t) => (
                <React.Fragment key={t.channel}>
                  {t.needsRecipient === 'phone' && (
                    <input
                      className={`${inputClass} max-w-[200px]`}
                      placeholder="+55 11 99999-0000"
                      value={testPhone}
                      onChange={(e) => setTestPhone(e.target.value)}
                    />
                  )}
                  {t.needsRecipient === 'email' && (
                    <input
                      className={`${inputClass} max-w-[220px]`}
                      placeholder="voce@empresa.com.br"
                      value={testEmail}
                      onChange={(e) => setTestEmail(e.target.value)}
                    />
                  )}
                  <button
                    type="button"
                    disabled={Boolean(testing) || dirty}
                    onClick={() => void handleTest(t.channel, t.needsRecipient)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2B3820] px-3 py-2 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2513] disabled:opacity-50"
                  >
                    {testing === t.channel ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Send className="w-3 h-3" />
                    )}
                    {t.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
            {testResult && (
              <div
                className={`rounded-md px-3 py-2 text-[11px] flex items-start gap-2 ${
                  testResult.status === 'sent'
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : testResult.status === 'simulated'
                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'bg-red-500/10 text-red-700 dark:text-red-300'
                }`}
              >
                {testResult.status === 'sent' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                <span>
                  {testResult.recipient ? `${testResult.recipient}: ` : ''}
                  {testResult.detail}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 dark:border-[#2B3820] px-5 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {savedMsg ? (
              <span className="text-emerald-600 dark:text-emerald-400">{savedMsg}</span>
            ) : (
              'Tokens e URLs são guardados cifrados e nunca são exibidos por completo.'
            )}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 dark:border-[#2B3820] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2513]"
            >
              Fechar
            </button>
            {canEdit && (
              <button
                type="button"
                disabled={!dirty || saving}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Salvar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
