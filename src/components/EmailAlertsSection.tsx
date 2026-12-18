import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Inbox,
  LogOut,
  Mail,
  MessageCircle,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Terminal,
  Users,
} from 'lucide-react';
import {
  useItsm,
  type AlertChannelsStatusClient,
} from '../context/ItsmContext';
import { useMicrosoftOAuth } from '../hooks/useMicrosoftOAuth';
import type { AlertDeliveryProvider, EmailAlertRule } from '../types/itsm';
import { formatDateTimeBr } from '../utils/itil';
import { MicrosoftAlertModal } from './MicrosoftAlertModal';
import {
  AlertChannelConfigModal,
  type AlertChannelGroup,
} from './AlertChannelConfigModal';

function ConfigureButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#101A1F]"
    >
      <Settings2 className="w-3 h-3" />
      Configurar
    </button>
  );
}

const PROVIDER_SHORT_OPTIONS: Array<{
  key: keyof NonNullable<EmailAlertRule['channels']>;
  label: string;
}> = [
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'microsoftTeams', label: 'MS Teams' },
  { key: 'googleChat', label: 'Google Chat' },
  { key: 'microsoft365', label: 'Outlook 365' },
];

export function EmailAlertsSection() {
  const {
    state,
    updateEmailAlertRule,
    fetchAlertChannelsStatus,
    triggerInboundEmailWebhook,
    triggerChatOpsCommand,
    toggleChatOpsConnector,
    activeUser,
  } = useItsm();
  const canConfigureChannels =
    activeUser.role === 'master' || activeUser.role === 'admin';
  const [configGroup, setConfigGroup] = useState<AlertChannelGroup | null>(null);
  const {
    status,
    loading,
    connecting,
    error,
    refreshStatus,
    connectWithPopup,
    disconnect,
  } = useMicrosoftOAuth();

  const [channelReadiness, setChannelReadiness] =
    useState<AlertChannelsStatusClient | null>(null);
  const [refreshingChannels, setRefreshingChannels] = useState(false);

  const [copiedUri, setCopiedUri] = useState(false);
  const [selectedTicketId, setSelectedTicketId] = useState<string>(
    state.tickets[0]?.id ?? ''
  );
  const [selectedProvider, setSelectedProvider] =
    useState<AlertDeliveryProvider>('WhatsApp Business');
  const [customRecipient, setCustomRecipient] = useState<string>('+5511998004400');
  const [modalOpen, setModalOpen] = useState(false);

  // Gateway Omnichannel Inbound Email + ChatOps
  const [inboundFrom, setInboundFrom] = useState('juliana.costa@vidaplus.com.br');
  const [inboundSubject, setInboundSubject] = useState('Erro ao emitir guia TISS no PEP');
  const [inboundBody, setInboundBody] = useState(
    'Pacientes da recepção central estão recebendo timeout HTTP 504 ao validar guias.'
  );
  const [inboundResult, setInboundResult] = useState<string | null>(null);

  const [chatProvider, setChatProvider] = useState<
    'Microsoft Teams' | 'Slack' | 'WhatsApp Business'
  >('Microsoft Teams');
  const [chatCommand, setChatCommand] = useState(
    '/incidente Latência elevada no gateway PIX da Matriz'
  );
  const [chatResult, setChatResult] = useState<string | null>(null);

  const callbackUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : '/auth/callback';

  const loadChannelsStatus = useCallback(async () => {
    setRefreshingChannels(true);
    try {
      const res = await fetchAlertChannelsStatus();
      if (res) setChannelReadiness(res);
    } finally {
      setRefreshingChannels(false);
    }
  }, [fetchAlertChannelsStatus]);

  useEffect(() => {
    void loadChannelsStatus();
  }, [loadChannelsStatus, status.connected]);

  useEffect(() => {
    if (selectedProvider === 'Microsoft 365') {
      if (!customRecipient || !customRecipient.includes('@')) {
        setCustomRecipient(status.userEmail || 'noc@verticeitsm.com.br');
      }
    } else if (selectedProvider === 'WhatsApp Business') {
      if (!customRecipient || customRecipient.includes('@')) {
        setCustomRecipient('+5511998004400');
      }
    }
  }, [selectedProvider, status.userEmail, customRecipient]);

  const selectedTicket =
    state.tickets.find((t) => t.id === selectedTicketId) ??
    state.tickets[0] ??
    null;

  const handleCopyUri = async () => {
    try {
      await navigator.clipboard.writeText(callbackUri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho Status dos Provedores Multicanal */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold font-display text-slate-900 dark:text-slate-100">
            Central de Alertas Multicanal · Google, Microsoft &amp; WhatsApp
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Notificações automáticas em interações de chamados (novas respostas, notas, mudanças de status e P1)
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void loadChannelsStatus();
            void refreshStatus();
          }}
          disabled={refreshingChannels}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#101A1F] disabled:opacity-60"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${refreshingChannels ? 'animate-spin' : ''}`}
          />
          Verificar Status no Servidor
        </button>
      </div>

      {/* Grid 3 Canais Principais: Microsoft (Outlook + Teams) · Google (Chat Webhook) · WhatsApp Business */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
        {/* Card 1: Microsoft (Outlook 365 + Microsoft Teams) */}
        <section className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] overflow-hidden flex flex-col justify-between">
          <div>
            <div className="h-1 bg-sky-600" />
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="h-9 w-9 rounded-lg border border-sky-500/30 bg-sky-500/10 flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Microsoft 365 &amp; Teams
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Outlook OAuth 2.0 + Cards no Microsoft Teams
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap ${
                    status.connected || channelReadiness?.microsoftTeamsConfigured
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {status.connected
                    ? 'Outlook Ativo'
                    : channelReadiness?.microsoftTeamsConfigured
                      ? 'Teams Webhook Ativo'
                      : 'Não configurado'}
                </span>
                {canConfigureChannels && (
                  <ConfigureButton onClick={() => setConfigGroup('microsoft')} />
                )}
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 text-[11px] text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Microsoft Teams Webhook status */}
              <div className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] p-3 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Microsoft Teams Webhook
                  </span>
                  <span
                    className={
                      channelReadiness?.microsoftTeamsConfigured
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : 'text-amber-600 dark:text-amber-400'
                    }
                  >
                    {channelReadiness?.microsoftTeamsConfigured
                      ? 'Configurado'
                      : 'Pendente'}
                  </span>
                </div>
                <p className="text-slate-500 dark:text-slate-400">
                  Adaptive Cards via Workflows do Teams (substitui os conectores do Office 365).
                </p>
              </div>

              {/* Microsoft Outlook OAuth */}
              {status.connected ? (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {status.userName || 'Conta Microsoft 365'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {status.userEmail || 'Sessão ativa (Mail.Send)'}
                  </div>
                  <button
                    type="button"
                    onClick={() => void disconnect()}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-2.5 py-1 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <LogOut className="w-3 h-3" />
                    Desconectar Outlook
                  </button>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] p-3 space-y-2 text-[11px]">
                  <div className="text-slate-600 dark:text-slate-300">
                    {loading
                      ? 'Verificando OAuth Microsoft...'
                      : status.configured
                        ? 'OAuth configurado. Conecte para enviar também via Outlook 365.'
                        : 'Clique em Configurar e informe o Client ID e o Client Secret do aplicativo para habilitar o Outlook.'}
                  </div>
                  <button
                    type="button"
                    disabled={!status.configured || connecting}
                    onClick={() => void connectWithPopup()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-40"
                  >
                    <ExternalLink className="w-3 h-3" />
                    {connecting ? 'Autenticando...' : 'Conectar Microsoft 365'}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="px-5 py-3 border-t border-slate-100 dark:border-[#18262C] flex items-center justify-between gap-2 text-[11px]">
            <code className="truncate font-mono text-slate-500 dark:text-slate-400">
              {callbackUri}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyUri()}
              className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium shrink-0 hover:underline"
            >
              {copiedUri ? (
                <>
                  <Check className="w-3 h-3" />
                  Copiado
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  Callback
                </>
              )}
            </button>
          </div>
        </section>

        {/* Card 2: Google (Google Chat Webhook · Gmail Desativado) */}
        <section className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] overflow-hidden flex flex-col justify-between">
          <div>
            <div className="h-1 bg-emerald-600" />
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="h-9 w-9 rounded-lg border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-center shrink-0">
                    <MessageSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Google Chat (Webhook)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Espaços do Google Chat · Gmail desativado
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap ${
                    channelReadiness?.googleChatConfigured
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {channelReadiness?.googleChatConfigured
                    ? 'Webhook Ativo'
                    : 'Não configurado'}
                </span>
                {canConfigureChannels && (
                  <ConfigureButton onClick={() => setConfigGroup('googleChat')} />
                )}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] p-3 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Espaço Google Chat (chat.googleapis.com)
                  </span>
                  <span
                    className={
                      channelReadiness?.googleChatConfigured
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : 'text-amber-600 dark:text-amber-400'
                    }
                  >
                    {channelReadiness?.googleChatConfigured
                      ? 'Configurado'
                      : 'Pendente'}
                  </span>
                </div>
                <p className="text-slate-500 dark:text-slate-400">
                  Cada chamado vira uma conversa no Espaço; novas interações chegam como respostas.
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#18262C] p-3 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Google Gmail (OAuth)
                  </span>
                  <span className="font-medium text-slate-400">
                    Desativado
                  </span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  Conforme sua solicitação, o Gmail e permissões OAuth Google não estão habilitados. Os alertas Google operam diretamente via Incoming Webhook no Google Chat.
                </p>
              </div>
            </div>
          </div>

          <div className="px-5 py-3 border-t border-slate-100 dark:border-[#18262C] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Validação estrita HTTPS · chat.googleapis.com</span>
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
          </div>
        </section>

        {/* Card 3: WhatsApp Business (Cloud API v21 / Gateway) */}
        <section className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] overflow-hidden flex flex-col justify-between">
          <div>
            <div className="h-1 bg-emerald-500" />
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="h-9 w-9 rounded-lg border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-center shrink-0">
                    <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      WhatsApp Business
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Meta Cloud API (com modelos aprovados) ou Gateway Corporativo
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap ${
                    channelReadiness?.whatsappCloudConfigured ||
                    channelReadiness?.whatsappGatewayConfigured
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {channelReadiness?.whatsappCloudConfigured
                    ? 'Cloud API Ativa'
                    : channelReadiness?.whatsappGatewayConfigured
                      ? 'Gateway Ativo'
                      : 'Não configurado'}
                </span>
                {canConfigureChannels && (
                  <ConfigureButton onClick={() => setConfigGroup('whatsapp')} />
                )}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] p-3 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    WhatsApp Cloud API (Meta Graph)
                  </span>
                  <span
                    className={
                      channelReadiness?.whatsappCloudConfigured
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : 'text-amber-600 dark:text-amber-400'
                    }
                  >
                    {channelReadiness?.whatsappCloudConfigured
                      ? 'Configurado'
                      : 'Pendente'}
                  </span>
                </div>
                <p className="text-slate-500 dark:text-slate-400">
                  Access Token + Phone Number ID. Use um modelo aprovado para avisar contatos fora da janela de 24h.
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#18262C] p-3 space-y-1 text-[11px]">
                <div className="font-semibold text-slate-700 dark:text-slate-300">
                  Disparo em Interações de Chamados
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  Ao adicionar respostas, trocar status ou escalar P1, o sistema envia alertas automáticos para o WhatsApp configurado na regra ou do solicitante (padrão internacional DDI+DDD).
                </p>
              </div>
            </div>
          </div>

          <div className="px-5 py-3 border-t border-slate-100 dark:border-[#18262C] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Alternativa: gateway corporativo (Z-API, Twilio, Evolution)</span>
            <Phone className="w-3.5 h-3.5 text-emerald-500" />
          </div>
        </section>
      </div>

      {/* Disparo Manual Multicanal */}
      <section className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-emerald-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Disparo Manual Multicanal de Alerta
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Escolha o chamado, selecione o provedor (WhatsApp, Teams, Google Chat ou Outlook) e revise antes de confirmar
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            Exige confirmação antes do envio
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Chamado de Referência
            </label>
            <select
              value={selectedTicket?.id ?? ''}
              onChange={(e) => setSelectedTicketId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
            >
              {state.tickets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code} ({t.priority}) — {t.title}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Canal de Entrega
            </label>
            <select
              value={selectedProvider}
              onChange={(e) =>
                setSelectedProvider(e.target.value as AlertDeliveryProvider)
              }
              className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
            >
              <option value="WhatsApp Business">WhatsApp Business</option>
              <option value="Microsoft Teams">Microsoft Teams</option>
              <option value="Google Chat">Google Chat (Webhook)</option>
              <option value="Microsoft 365">Microsoft 365 (Outlook)</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              {selectedProvider === 'WhatsApp Business'
                ? 'WhatsApp (+55...)'
                : selectedProvider === 'Microsoft 365'
                  ? 'E-mail Destino'
                  : 'Canal / Espaço'}
            </label>
            <input
              type="text"
              disabled={
                selectedProvider === 'Microsoft Teams' ||
                selectedProvider === 'Google Chat'
              }
              value={
                selectedProvider === 'Microsoft Teams'
                  ? 'Canal NOC Teams'
                  : selectedProvider === 'Google Chat'
                    ? 'Espaço Google Chat'
                    : customRecipient
              }
              onChange={(e) => setCustomRecipient(e.target.value)}
              placeholder={
                selectedProvider === 'WhatsApp Business'
                  ? '+5511998004400'
                  : 'plantao@empresa.com'
              }
              className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="button"
              disabled={!selectedTicket}
              onClick={() => setModalOpen(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-40 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              Revisar e Enviar
            </button>
          </div>
        </div>
      </section>

      {/* Regras de Gatilho por Interação nos Chamados */}
      <section className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#18262C]">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-500" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Gatilhos Automáticos em Interações nos Chamados
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configure e-mail, WhatsApp e canais ativos (Teams, Google Chat, Outlook, WhatsApp) para cada interação ITIL
              </p>
            </div>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-[#18262C]">
          {state.emailAlertRules.map((rule) => {
            const ch = rule.channels ?? {
              microsoft365: true,
              microsoftTeams: true,
              googleChat: true,
              whatsapp: true,
            };

            return (
              <div
                key={rule.id}
                className="px-5 py-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4"
              >
                <div className="min-w-0 max-w-md space-y-1.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {rule.label}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {rule.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {PROVIDER_SHORT_OPTIONS.map((opt) => {
                      const active = Boolean(ch[opt.key]);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() =>
                            updateEmailAlertRule(rule.id, {
                              channels: { ...ch, [opt.key]: !active },
                            })
                          }
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-[#18262C] bg-slate-50 dark:bg-[#101A1F] text-slate-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
                  <input
                    type="email"
                    aria-label={`E-mail destinatário para ${rule.label}`}
                    value={rule.recipientEmail}
                    onChange={(e) =>
                      updateEmailAlertRule(rule.id, {
                        recipientEmail: e.target.value,
                      })
                    }
                    placeholder="E-mail de alerta"
                    className="w-full sm:w-52 rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    aria-label={`Telefone WhatsApp para ${rule.label}`}
                    value={rule.recipientPhone ?? ''}
                    onChange={(e) =>
                      updateEmailAlertRule(rule.id, {
                        recipientPhone: e.target.value,
                      })
                    }
                    placeholder="+5511998004400"
                    className="w-full sm:w-40 rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateEmailAlertRule(rule.id, { enabled: !rule.enabled })
                    }
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      rule.enabled
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-[#18262C] dark:bg-[#101A1F] dark:text-slate-400'
                    }`}
                  >
                    {rule.enabled ? 'Ativo' : 'Pausado'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Histórico Real de Disparos */}
      <section className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#18262C] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Registro de Alertas Multicanal Enviados
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Auditoria dos disparos automáticos e manuais por Google Chat, Microsoft Teams/Outlook e WhatsApp Business
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {state.emailAlertLogs.length} registros
          </span>
        </div>

        {state.emailAlertLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Nenhum alerta foi disparado ainda. Comente em um chamado, altere seu status ou use o Disparo Manual Multicanal acima.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4">Data / Hora</th>
                  <th className="py-2.5 px-4">Chamado</th>
                  <th className="py-2.5 px-4">Evento / Interação</th>
                  <th className="py-2.5 px-4">Destinatário</th>
                  <th className="py-2.5 px-4">Canal</th>
                  <th className="py-2.5 px-4">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#18262C] text-xs">
                {state.emailAlertLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDateTimeBr(log.sentAt)}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {log.ticketCode}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                      <div>{log.eventLabel}</div>
                      {log.detail && (
                        <div className="text-[11px] text-slate-400 truncate max-w-xs">
                          {log.detail}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                      {log.recipient}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {log.provider}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {log.status === 'sent' ? (
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                          Enviado
                        </span>
                      ) : log.status === 'simulated' ? (
                        <span
                          title={log.detail}
                          className="font-semibold text-amber-600 dark:text-amber-400"
                        >
                          Preparado (.env)
                        </span>
                      ) : (
                        <span
                          title={log.detail}
                          className="font-semibold text-red-600 dark:text-red-400"
                        >
                          Falha no envio
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Gateway Omnichannel: E-mail Inbound & ChatOps */}
      <section className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Gateway Omnichannel, E-mail Inbound &amp; ChatOps
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Conectores ativos para abertura de chamados por e-mail (/api/inbound/email) e comandos slash (/api/chatops/webhook)
              </p>
            </div>
          </div>
        </div>

        {/* Conectores */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {state.chatOpsConnectors.map((conn) => (
            <div
              key={conn.id}
              className="rounded-lg border border-slate-200 dark:border-[#18262C] p-3.5 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {conn.provider}
                </span>
                <button
                  type="button"
                  onClick={() => toggleChatOpsConnector(conn.id)}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium border ${
                    conn.enabled
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-[#18262C] dark:bg-[#101A1F]'
                  }`}
                >
                  {conn.enabled ? 'Ativo' : 'Pausado'}
                </button>
              </div>
              <div className="text-[11px] font-mono text-slate-500 truncate">
                {conn.channelName}
              </div>
              <div className="text-[10px] font-mono text-slate-400 truncate">
                {conn.webhookEndpoint}
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
          {/* Simulador Inbound Email */}
          <div className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] p-4 space-y-3 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
              <Inbox className="w-4 h-4 text-sky-600" />
              Testar Recebimento de E-mail → Chamado Automático
            </div>
            <input
              type="email"
              value={inboundFrom}
              onChange={(e) => setInboundFrom(e.target.value)}
              placeholder="Remetente"
              className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-3 py-1.5"
            />
            <input
              type="text"
              value={inboundSubject}
              onChange={(e) => setInboundSubject(e.target.value)}
              placeholder="Assunto (use [CHM-2026-XXXX] para responder em chamado existente)"
              className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-3 py-1.5"
            />
            <textarea
              rows={2}
              value={inboundBody}
              onChange={(e) => setInboundBody(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-3 py-1.5"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Identifica o cliente pelo domínio do e-mail
              </span>
              <button
                type="button"
                onClick={async () => {
                  const res = await triggerInboundEmailWebhook({
                    fromEmail: inboundFrom,
                    subject: inboundSubject,
                    body: inboundBody,
                  });
                  setInboundResult(res.message);
                }}
                className="rounded-lg bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-700"
              >
                Simular E-mail Inbound
              </button>
            </div>
            {inboundResult && (
              <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-[11px] text-emerald-800 dark:text-emerald-300">
                {inboundResult}
              </div>
            )}
          </div>

          {/* Terminal ChatOps */}
          <div className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] p-4 space-y-3 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
              <Terminal className="w-4 h-4 text-cyan-600" />
              Testar Comando ChatOps (Teams / Slack / WhatsApp)
            </div>
            <div className="flex gap-2">
              <select
                value={chatProvider}
                onChange={(e) =>
                  setChatProvider(e.target.value as typeof chatProvider)
                }
                className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-2.5 py-1.5"
              >
                <option value="Microsoft Teams">Microsoft Teams</option>
                <option value="Slack">Slack</option>
                <option value="WhatsApp Business">WhatsApp Business</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  setChatCommand('/aprovar CHG-2026-0019 Validado no comitê via ChatOps')
                }
                className="rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-2.5 py-1 text-[11px]"
              >
                Exemplo /aprovar
              </button>
            </div>
            <input
              type="text"
              value={chatCommand}
              onChange={(e) => setChatCommand(e.target.value)}
              placeholder="/incidente <descrição> ou /status CHM-2026-0142"
              className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] px-3 py-2 font-mono"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Suporta /incidente, /status e /aprovar (com RBAC)
              </span>
              <button
                type="button"
                onClick={async () => {
                  const res = await triggerChatOpsCommand({
                    provider: chatProvider,
                    command: chatCommand,
                  });
                  setChatResult(res.message);
                }}
                className="rounded-lg bg-cyan-600 px-3 py-1.5 font-semibold text-white hover:bg-cyan-700"
              >
                Executar Comando
              </button>
            </div>
            {chatResult && (
              <div className="rounded border border-cyan-500/30 bg-cyan-500/10 p-2 text-[11px] text-cyan-800 dark:text-cyan-300 font-mono">
                {chatResult}
              </div>
            )}
          </div>
        </div>
      </section>

      <AlertChannelConfigModal
        open={configGroup !== null}
        group={configGroup ?? 'microsoft'}
        defaultEmail={status.userEmail || activeUser.email}
        onClose={() => setConfigGroup(null)}
        onSaved={(channels) => {
          if (channels) setChannelReadiness(channels);
          void refreshStatus();
        }}
      />
      <MicrosoftAlertModal
        open={modalOpen}
        ticket={selectedTicket}
        defaultProvider={selectedProvider}
        defaultRecipient={customRecipient}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}
