import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Mail,
  MessageCircle,
  MessageSquare,
  Phone,
  Send,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useItsm } from '../context/ItsmContext';
import { useMicrosoftOAuth } from '../hooks/useMicrosoftOAuth';
import { sendMicrosoftAlert } from '../lib/microsoftMail';
import type { AlertDeliveryProvider, Ticket } from '../types/itsm';
import { TICKET_STATUS_LABELS, formatDateTimeBr } from '../utils/itil';

interface MicrosoftAlertModalProps {
  open: boolean;
  ticket: Ticket | null;
  defaultRecipient?: string;
  defaultEventLabel?: string;
  defaultProvider?: AlertDeliveryProvider;
  onClose: () => void;
  onSent?: (recipient: string) => void;
}

const EVENT_PRESETS = [
  'Alerta de Interação no Chamado',
  'Alerta de Incidente Crítico',
  'Risco / Escalonamento de SLA',
  'Atualização de Atendimento',
  'Solicitação de Aprovação CAB',
  'Notificação de Resolução',
];

const PROVIDERS: Array<{
  id: AlertDeliveryProvider;
  label: string;
  short: string;
}> = [
  { id: 'WhatsApp Business', label: 'WhatsApp Business', short: 'WhatsApp' },
  { id: 'Microsoft Teams', label: 'Microsoft Teams', short: 'Teams' },
  { id: 'Google Chat', label: 'Google Chat (Webhook)', short: 'Google Chat' },
  { id: 'Microsoft 365', label: 'Microsoft 365 (Outlook)', short: 'Outlook 365' },
];

export function MicrosoftAlertModal({
  open,
  ticket,
  defaultRecipient,
  defaultEventLabel = 'Alerta de Interação no Chamado',
  defaultProvider = 'WhatsApp Business',
  onClose,
  onSent,
}: MicrosoftAlertModalProps) {
  const { state, recordEmailAlertLog, sendMultichannelAlert } = useItsm();
  const { status, connecting, error: oauthError, connectWithPopup } =
    useMicrosoftOAuth();

  const requester = ticket
    ? state.users.find((u) => u.id === ticket.requesterId)
    : undefined;

  const [provider, setProvider] = useState<AlertDeliveryProvider>(defaultProvider);
  const [recipient, setRecipient] = useState('');
  const [eventLabel, setEventLabel] = useState(defaultEventLabel);
  const [message, setMessage] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentResult, setSentResult] = useState<{
    provider: AlertDeliveryProvider;
    recipient: string;
    sentAt: string;
    status: 'sent' | 'simulated' | 'error';
    detail?: string;
  } | null>(null);

  useEffect(() => {
    if (!open || !ticket) return;
    setProvider(defaultProvider);
    setEventLabel(defaultEventLabel);
    setMessage(
      `Olá,\n\nAtualização referente ao chamado ${ticket.code} (${ticket.title}).\nEstágio atual: ${TICKET_STATUS_LABELS[ticket.status]} · Prioridade: ${ticket.priority}.\nPrazo de resolução SLA: ${formatDateTimeBr(ticket.slaResolutionDueAt)}.\n\nResumo:\n${ticket.description}`
    );
    setConfirmed(false);
    setSendError(null);
    setSentResult(null);
  }, [open, ticket, defaultProvider, defaultEventLabel]);

  useEffect(() => {
    if (!open || !ticket) return;
    if (provider === 'WhatsApp Business') {
      const looksLikePhone =
        defaultRecipient && /^[\d+\s()-]{8,}$/.test(defaultRecipient.trim());
      setRecipient(
        looksLikePhone
          ? defaultRecipient!.trim()
          : requester?.phone || '+5511998004400'
      );
    } else if (provider === 'Microsoft 365') {
      const looksLikeEmail =
        defaultRecipient && defaultRecipient.includes('@');
      setRecipient(
        looksLikeEmail
          ? defaultRecipient!.trim()
          : requester?.email || status.userEmail || ''
      );
    } else if (provider === 'Microsoft Teams') {
      setRecipient('Canal NOC (Microsoft Teams Webhook)');
    } else {
      setRecipient('Espaço Google Chat (Webhook · Gmail desativado)');
    }
    setSendError(null);
    setConfirmed(false);
  }, [
    open,
    ticket,
    provider,
    defaultRecipient,
    requester?.email,
    requester?.phone,
    status.userEmail,
  ]);

  if (!open || !ticket) return null;

  const isEmailMode = provider === 'Microsoft 365';
  const isPhoneMode = provider === 'WhatsApp Business';
  const isWebhookChannel =
    provider === 'Microsoft Teams' || provider === 'Google Chat';

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmed) return;
    setSending(true);
    setSendError(null);

    try {
      if (isEmailMode) {
        if (!status.connected) {
          setSendError(
            'Conecte sua conta Microsoft 365 antes de disparar por Outlook.'
          );
          return;
        }
        const resp = await sendMicrosoftAlert({
          to: recipient.trim(),
          ticketCode: ticket.code,
          ticketTitle: ticket.title,
          priority: ticket.priority,
          eventLabel,
          message: message.trim(),
        });

        recordEmailAlertLog(
          {
            ticketCode: ticket.code,
            recipient: resp.recipient,
            provider: 'Microsoft 365',
            eventLabel,
            sentAt: resp.sentAt,
            status: 'sent',
            detail: 'Enviado via Microsoft Graph /me/sendMail',
          },
          ticket.id
        );

        setSentResult({
          provider: 'Microsoft 365',
          recipient: resp.recipient,
          sentAt: resp.sentAt,
          status: 'sent',
          detail: 'Enviado via Microsoft Graph /me/sendMail',
        });
        onSent?.(resp.recipient);
      } else {
        const result = await sendMultichannelAlert({
          ticketId: ticket.id,
          provider,
          recipient: recipient.trim(),
          eventLabel,
          message: message.trim(),
        });

        if (!result.ok || !result.logEntry) {
          setSendError(
            result.error || `Falha ao enviar alerta via ${provider}.`
          );
          return;
        }

        setSentResult({
          provider: result.logEntry.provider,
          recipient: result.logEntry.recipient,
          sentAt: result.logEntry.sentAt,
          status: result.logEntry.status,
          detail: result.logEntry.detail,
        });
        onSent?.(result.logEntry.recipient);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Erro ao disparar alerta via ${provider}.`;
      setSendError(msg);
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Enviar alerta multicanal sobre ${ticket.code}`}
    >
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#18262C] px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <MessageSquare className="w-4 h-4 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                Enviar Alerta Multicanal · Google / Microsoft / WhatsApp
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {ticket.code} · {ticket.title}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal de alerta"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#101A1F]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Seletor de Canal */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {PROVIDERS.map((item) => {
              const active = provider === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setProvider(item.id);
                    setSentResult(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] text-slate-600 dark:text-slate-300 hover:border-slate-300'
                  }`}
                >
                  {item.id === 'WhatsApp Business' ? (
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
                  ) : item.id === 'Microsoft Teams' ? (
                    <Users className="w-3.5 h-3.5 text-sky-500" />
                  ) : item.id === 'Google Chat' ? (
                    <MessageSquare className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Mail className="w-3.5 h-3.5 text-sky-500" />
                  )}
                  <span className="truncate">{item.short}</span>
                </button>
              );
            })}
          </div>

          {isEmailMode && !status.connected ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs text-slate-700 dark:text-slate-200 space-y-1">
                  <div className="font-semibold">
                    Conta Microsoft 365 (Outlook) não conectada nesta sessão
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">
                    {status.configured
                      ? 'Conecte sua conta Microsoft 365 para enviar por e-mail, ou selecione WhatsApp, Microsoft Teams ou Google Chat acima.'
                      : 'As credenciais MICROSOFT_CLIENT_ID e MICROSOFT_CLIENT_SECRET ainda não foram definidas no servidor. Você pode enviar imediatamente via WhatsApp, Teams ou Google Chat acima.'}
                  </p>
                </div>
              </div>

              {oauthError && (
                <div className="text-xs text-red-700 dark:text-red-400">
                  {oauthError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 dark:border-[#18262C] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  disabled={!status.configured || connecting}
                  onClick={() => void connectWithPopup()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-40 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {connecting ? 'Aguardando Microsoft...' : 'Conectar Microsoft 365'}
                </button>
              </div>
            </div>
          ) : sentResult ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 p-5 space-y-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <div className="text-xs space-y-1">
                  <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                    {sentResult.status === 'sent'
                      ? `Alerta enviado via ${sentResult.provider}`
                      : `Alerta preparado e auditado (${sentResult.provider})`}
                  </div>
                  <div className="text-slate-600 dark:text-slate-300">
                    Destino: <span className="font-medium">{sentResult.recipient}</span>
                  </div>
                  {sentResult.detail && (
                    <div className="text-slate-600 dark:text-slate-300">
                      {sentResult.detail}
                    </div>
                  )}
                  <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Horário: {formatDateTimeBr(sentResult.sentAt)}
                  </div>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Concluir
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleDispatch} className="space-y-4">
              {provider === 'Google Chat' && (
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                  Canal conectado ao webhook de Espaços do Google Chat (<code className="font-mono">GOOGLE_CHAT_WEBHOOK_URL</code>). O Gmail permanece desativado conforme solicitado.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {isPhoneMode
                      ? 'Telefone WhatsApp (com DDI + DDD)'
                      : isEmailMode
                        ? 'E-mail do Destinatário'
                        : 'Destino do Canal'}
                  </label>
                  <div className="relative">
                    {isPhoneMode && (
                      <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    )}
                    <input
                      type={isEmailMode ? 'email' : 'text'}
                      required={!isWebhookChannel}
                      readOnly={isWebhookChannel}
                      value={recipient}
                      onChange={(e) => setRecipient(e.target.value)}
                      placeholder={
                        isPhoneMode
                          ? '+5511998004400'
                          : isEmailMode
                            ? 'nome@empresa.com.br'
                            : ''
                      }
                      className={`w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none ${
                        isPhoneMode ? 'pl-8 pr-3 font-mono' : 'px-3'
                      } ${isWebhookChannel ? 'opacity-80' : ''}`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Tipo de Alerta
                  </label>
                  <select
                    value={eventLabel}
                    onChange={(e) => setEventLabel(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
                  >
                    {EVENT_PRESETS.map((preset) => (
                      <option key={preset} value={preset}>
                        {preset}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  <span>Conteúdo da Notificação</span>
                  <span className="font-mono">
                    [{ticket.priority}] {ticket.code}
                  </span>
                </div>
                <textarea
                  rows={5}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3 py-2 text-xs leading-relaxed text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50/70 dark:bg-[#101A1F] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  Confirmo o disparo deste alerta via{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {provider}
                  </span>{' '}
                  para{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {recipient.trim() || 'o canal selecionado'}
                  </span>
                  .
                </span>
              </label>

              {sendError && (
                <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {sendError}
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-[#18262C]">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  Disparo autenticado e registrado na trilha do chamado
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-200 dark:border-[#18262C] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={
                      !confirmed ||
                      sending ||
                      (!isWebhookChannel && !recipient.trim()) ||
                      !message.trim()
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sending ? 'Enviando...' : 'Confirmar e Enviar'}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
