import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Briefcase,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  KeyRound,
  Link2,
  Loader2,
  MessageSquare,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import { useItsm } from '../../context/ItsmContext';
import type {
  ExternalIntegrationConnector,
  IntegrationAuthMode,
  IntegrationCategory,
  IntegrationFeaturesConfig,
  IntegrationFieldMapping,
  IntegrationProvider,
  PriorityLevel,
} from '../../types/itsm';
import { getAccessibleClients, isMasterRole } from '../../utils/rbac';

interface ProviderPreset {
  provider: IntegrationProvider;
  providerSlug: string;
  category: IntegrationCategory;
  shortLabel: string;
  tagline: string;
  defaultBaseApiUrl: string;
  defaultAuthMode: IntegrationAuthMode;
  defaultSecretEnvKey: string;
  defaultSyncDirection: ExternalIntegrationConnector['syncDirection'];
  defaultFeatures: IntegrationFeaturesConfig;
  defaultMappings: Array<Omit<IntegrationFieldMapping, 'id'>>;
  accentClass: string;
  monogram: string;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    provider: 'Net2Phone',
    providerSlug: 'net2phone',
    category: 'pabx',
    shortLabel: 'PABX Cloud',
    tagline: 'Screen-Pop Caller ID, CDR e abertura de chamado em chamada perdida',
    defaultBaseApiUrl: 'https://api.net2phone.com/v2',
    defaultAuthMode: 'bearer_token',
    defaultSecretEnvKey: 'NET2PHONE_API_KEY',
    defaultSyncDirection: 'inbound',
    defaultFeatures: {
      screenPopCallerId: true,
      autoTicketOnMissedCall: true,
      callRecordingLink: true,
    },
    defaultMappings: [
      { sourceField: 'caller_number', targetField: 'requester.phone', required: true },
      { sourceField: 'extension', targetField: 'ticket.externalRef', required: true },
      { sourceField: 'call_duration_sec', targetField: 'ticket.timeSpentSeconds' },
      { sourceField: 'recording_url', targetField: 'ticket.description' },
    ],
    accentClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
    monogram: 'N2P',
  },
  {
    provider: 'GoTo Connect',
    providerSlug: 'goto-connect',
    category: 'pabx',
    shortLabel: 'PABX Cloud',
    tagline: 'Call Events OAuth2, filas N1/N2 e registro de gravações',
    defaultBaseApiUrl: 'https://api.goto.com/call-events/v1',
    defaultAuthMode: 'oauth2_client_credentials',
    defaultSecretEnvKey: 'GOTO_CONNECT_CLIENT_SECRET',
    defaultSyncDirection: 'bidirectional',
    defaultFeatures: {
      screenPopCallerId: true,
      autoTicketOnMissedCall: true,
      callRecordingLink: true,
    },
    defaultMappings: [
      { sourceField: 'callerIdNumber', targetField: 'requester.phone', required: true },
      { sourceField: 'lineId', targetField: 'ticket.externalRef' },
      { sourceField: 'disposition', targetField: 'ticket.subcategory' },
    ],
    accentClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    monogram: 'GTC',
  },
  {
    provider: '3CX / SIP',
    providerSlug: '3cx-sip',
    category: 'pabx',
    shortLabel: 'PABX SIP',
    tagline: 'Ramais IP corporativos, trunking e callbacks de atendimento',
    defaultBaseApiUrl: 'https://pbx.empresa-exemplo.com.br/xapi/v1',
    defaultAuthMode: 'api_key_header',
    defaultSecretEnvKey: 'THREECX_API_KEY',
    defaultSyncDirection: 'inbound',
    defaultFeatures: {
      screenPopCallerId: true,
      autoTicketOnMissedCall: true,
      callRecordingLink: false,
    },
    defaultMappings: [
      { sourceField: 'CallOrigin', targetField: 'requester.phone', required: true },
      { sourceField: 'QueueNumber', targetField: 'ticket.groupId' },
    ],
    accentClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
    monogram: '3CX',
  },
  {
    provider: 'Twilio Voice',
    providerSlug: 'twilio-voice',
    category: 'pabx',
    shortLabel: 'Voice API',
    tagline: 'URA programável, eventos de voz e transcrição de chamados',
    defaultBaseApiUrl: 'https://api.twilio.com/2010-04-01',
    defaultAuthMode: 'basic_auth',
    defaultSecretEnvKey: 'TWILIO_AUTH_TOKEN',
    defaultSyncDirection: 'bidirectional',
    defaultFeatures: {
      screenPopCallerId: true,
      autoTicketOnMissedCall: true,
      callRecordingLink: true,
    },
    defaultMappings: [
      { sourceField: 'From', targetField: 'requester.phone', required: true },
      { sourceField: 'CallSid', targetField: 'ticket.externalRef', required: true },
    ],
    accentClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    monogram: 'TWL',
  },
  {
    provider: 'HubSpot',
    providerSlug: 'hubspot',
    category: 'crm',
    shortLabel: 'CRM B2B',
    tagline: 'Sincronia de empresas, contatos, deals ganhos e status de SLA',
    defaultBaseApiUrl: 'https://api.hubapi.com/crm/v3',
    defaultAuthMode: 'bearer_token',
    defaultSecretEnvKey: 'HUBSPOT_ACCESS_TOKEN',
    defaultSyncDirection: 'bidirectional',
    defaultFeatures: {
      syncCompanyAndContacts: true,
      escalateDealToTicket: true,
      syncTicketStatusToCrm: true,
    },
    defaultMappings: [
      { sourceField: 'company.domain', targetField: 'client.code', required: true },
      { sourceField: 'contact.email', targetField: 'requester.email', required: true },
      { sourceField: 'deal.dealname', targetField: 'ticket.title' },
    ],
    accentClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    monogram: 'HUB',
  },
  {
    provider: 'Salesforce',
    providerSlug: 'salesforce',
    category: 'crm',
    shortLabel: 'CRM Enterprise',
    tagline: 'Accounts, Contacts e sincronização bidirecional de Cases',
    defaultBaseApiUrl: 'https://sua-org.my.salesforce.com/services/data/v60.0',
    defaultAuthMode: 'oauth2_client_credentials',
    defaultSecretEnvKey: 'SALESFORCE_CLIENT_SECRET',
    defaultSyncDirection: 'bidirectional',
    defaultFeatures: {
      syncCompanyAndContacts: true,
      escalateDealToTicket: true,
      syncTicketStatusToCrm: true,
    },
    defaultMappings: [
      { sourceField: 'Account.CNPJ__c', targetField: 'client.cnpj', required: true },
      { sourceField: 'Contact.Email', targetField: 'requester.email', required: true },
      { sourceField: 'Case.Subject', targetField: 'ticket.title' },
    ],
    accentClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    monogram: 'SF',
  },
  {
    provider: 'Pipedrive',
    providerSlug: 'pipedrive',
    category: 'crm',
    shortLabel: 'CRM Vendas',
    tagline: 'Handoff automático de negócios ganhos para onboarding técnico',
    defaultBaseApiUrl: 'https://api.pipedrive.com/v1',
    defaultAuthMode: 'api_key_header',
    defaultSecretEnvKey: 'PIPEDRIVE_API_TOKEN',
    defaultSyncDirection: 'inbound',
    defaultFeatures: {
      syncCompanyAndContacts: true,
      escalateDealToTicket: true,
      syncTicketStatusToCrm: false,
    },
    defaultMappings: [
      { sourceField: 'current.org_name', targetField: 'client.name', required: true },
      { sourceField: 'current.person_email', targetField: 'requester.email' },
      { sourceField: 'current.title', targetField: 'ticket.title' },
    ],
    accentClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    monogram: 'PPD',
  },
  {
    provider: 'RD Station',
    providerSlug: 'rd-station',
    category: 'crm',
    shortLabel: 'CRM Brasil',
    tagline: 'Oportunidades, Customer Success e carteira recorrente',
    defaultBaseApiUrl: 'https://crm.rdstation.com/api/v1',
    defaultAuthMode: 'bearer_token',
    defaultSecretEnvKey: 'RD_STATION_API_TOKEN',
    defaultSyncDirection: 'inbound',
    defaultFeatures: {
      syncCompanyAndContacts: true,
      escalateDealToTicket: true,
      syncTicketStatusToCrm: false,
    },
    defaultMappings: [
      { sourceField: 'organization.name', targetField: 'client.name', required: true },
      { sourceField: 'contact.email', targetField: 'requester.email' },
      { sourceField: 'deal.name', targetField: 'ticket.title' },
    ],
    accentClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
    monogram: 'RD',
  },
  {
    provider: 'Zoho CRM',
    providerSlug: 'zoho-crm',
    category: 'crm',
    shortLabel: 'CRM Cloud',
    tagline: 'Leads, contas corporativas e contratos de suporte',
    defaultBaseApiUrl: 'https://www.zohoapis.com/crm/v6',
    defaultAuthMode: 'oauth2_client_credentials',
    defaultSecretEnvKey: 'ZOHO_CRM_CLIENT_SECRET',
    defaultSyncDirection: 'bidirectional',
    defaultFeatures: {
      syncCompanyAndContacts: true,
      escalateDealToTicket: true,
      syncTicketStatusToCrm: true,
    },
    defaultMappings: [
      { sourceField: 'Account_Name', targetField: 'client.name', required: true },
      { sourceField: 'Email', targetField: 'requester.email' },
    ],
    accentClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    monogram: 'ZOH',
  },
  {
    provider: 'Bitrix24',
    providerSlug: 'bitrix24',
    category: 'crm',
    shortLabel: 'CRM & Deals',
    tagline: 'Webhooks de negócios e sincronia de contatos empresariais',
    defaultBaseApiUrl: 'https://seu-portal.bitrix24.com.br/rest',
    defaultAuthMode: 'api_key_header',
    defaultSecretEnvKey: 'BITRIX24_WEBHOOK_TOKEN',
    defaultSyncDirection: 'inbound',
    defaultFeatures: {
      syncCompanyAndContacts: true,
      escalateDealToTicket: true,
      syncTicketStatusToCrm: false,
    },
    defaultMappings: [
      { sourceField: 'COMPANY_TITLE', targetField: 'client.name', required: true },
      { sourceField: 'EMAIL', targetField: 'requester.email' },
    ],
    accentClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
    monogram: 'B24',
  },
  {
    provider: 'Microsoft Teams',
    providerSlug: 'microsoft-teams',
    category: 'messaging',
    shortLabel: 'Teams Webhook',
    tagline: 'Cards automáticos no canal do NOC e escalonamento em interações',
    defaultBaseApiUrl: 'https://outlook.office.com/webhook/seu-canal',
    defaultAuthMode: 'hmac_sha256',
    defaultSecretEnvKey: 'MICROSOFT_TEAMS_WEBHOOK_URL',
    defaultSyncDirection: 'outbound',
    defaultFeatures: {
      syncTicketStatusToCrm: true,
    },
    defaultMappings: [
      { sourceField: 'ticket.code', targetField: 'teams.summary', required: true },
      { sourceField: 'ticket.title', targetField: 'teams.activitySubtitle', required: true },
    ],
    accentClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    monogram: 'MST',
  },
  {
    provider: 'Google Chat',
    providerSlug: 'google-chat',
    category: 'messaging',
    shortLabel: 'Chat Webhook',
    tagline: 'Alertas em Espaços Google Chat (Gmail mantido desativado)',
    defaultBaseApiUrl: 'https://chat.googleapis.com/v1/spaces/SEU_SPACE/messages',
    defaultAuthMode: 'api_key_header',
    defaultSecretEnvKey: 'GOOGLE_CHAT_WEBHOOK_URL',
    defaultSyncDirection: 'outbound',
    defaultFeatures: {
      syncTicketStatusToCrm: true,
    },
    defaultMappings: [
      { sourceField: 'ticket.code', targetField: 'gchat.text', required: true },
      { sourceField: 'interaction.message', targetField: 'gchat.text', required: true },
    ],
    accentClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    monogram: 'GCH',
  },
  {
    provider: 'WhatsApp Business',
    providerSlug: 'whatsapp-business',
    category: 'messaging',
    shortLabel: 'WhatsApp Cloud',
    tagline: 'Alertas automáticos de chamados e interações via Cloud API v21',
    defaultBaseApiUrl: 'https://graph.facebook.com/v21.0',
    defaultAuthMode: 'bearer_token',
    defaultSecretEnvKey: 'WHATSAPP_ACCESS_TOKEN',
    defaultSyncDirection: 'bidirectional',
    defaultFeatures: {
      syncTicketStatusToCrm: true,
    },
    defaultMappings: [
      { sourceField: 'requester.phone', targetField: 'whatsapp.to', required: true },
      { sourceField: 'interaction.message', targetField: 'whatsapp.text.body', required: true },
    ],
    accentClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    monogram: 'WPP',
  },
  {
    provider: 'Webhook Customizado',
    providerSlug: 'custom-webhook',
    category: 'webhook_api',
    shortLabel: 'REST / HMAC',
    tagline: 'ERP, faturamento, portal de parceiros ou barramento próprio',
    defaultBaseApiUrl: 'https://api.parceiro-externo.com.br/v1',
    defaultAuthMode: 'hmac_sha256',
    defaultSecretEnvKey: 'VERTICE_WEBHOOK_SECRET',
    defaultSyncDirection: 'inbound',
    defaultFeatures: {
      syncCompanyAndContacts: false,
      escalateDealToTicket: true,
      syncTicketStatusToCrm: false,
    },
    defaultMappings: [
      { sourceField: 'event.id', targetField: 'ticket.externalRef', required: true },
      { sourceField: 'event.summary', targetField: 'ticket.title', required: true },
    ],
    accentClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
    monogram: 'API',
  },
];

const AUTH_MODE_LABELS: Record<IntegrationAuthMode, string> = {
  bearer_token: 'Bearer Token',
  oauth2_client_credentials: 'OAuth 2.0 Client Credentials',
  api_key_header: 'API Key (Header)',
  hmac_sha256: 'Assinatura HMAC-SHA256',
  basic_auth: 'Basic Auth (Account / Token)',
};

const CATEGORY_LABELS: Record<IntegrationCategory, string> = {
  pabx: 'PABX & Telefonia',
  crm: 'CRM Comercial',
  messaging: 'Google / Microsoft / WhatsApp',
  webhook_api: 'Webhook / API REST',
};

const ENV_KEY_REGEX = /^[A-Z][A-Z0-9_]{2,63}$/;

interface ConnectorDraft {
  id: string | null;
  name: string;
  provider: IntegrationProvider;
  providerSlug: string;
  category: IntegrationCategory;
  clientId: string | null;
  enabled: boolean;
  baseApiUrl: string;
  webhookPath: string;
  accountOrTenantId: string;
  authMode: IntegrationAuthMode;
  secretEnvKey: string;
  syncDirection: ExternalIntegrationConnector['syncDirection'];
  features: IntegrationFeaturesConfig;
  defaultTicketPriority: PriorityLevel;
  defaultGroupId: string;
  fieldMappings: IntegrationFieldMapping[];
  notes: string;
}

function formatTimestampShort(iso: string | null): string {
  if (!iso) return 'Nunca';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function createDraftFromPreset(
  preset: ProviderPreset,
  defaultClientId: string | null
): ConnectorDraft {
  return {
    id: null,
    name: `${preset.provider} · Integração Principal`,
    provider: preset.provider,
    providerSlug: preset.providerSlug,
    category: preset.category,
    clientId: defaultClientId,
    enabled: true,
    baseApiUrl: preset.defaultBaseApiUrl,
    webhookPath: `/api/integrations/webhook/${preset.providerSlug}`,
    accountOrTenantId: '',
    authMode: preset.defaultAuthMode,
    secretEnvKey: preset.defaultSecretEnvKey,
    syncDirection: preset.defaultSyncDirection,
    features: { ...preset.defaultFeatures },
    defaultTicketPriority: preset.category === 'pabx' ? 'P2' : 'P3',
    defaultGroupId: 'grp-n1',
    fieldMappings: preset.defaultMappings.map((m, idx) => ({
      id: `map-new-${Date.now()}-${idx}`,
      ...m,
    })),
    notes: preset.tagline,
  };
}

interface IntegrationsHubPanelProps {
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}

export function IntegrationsHubPanel({
  onFeedback,
  onError,
}: IntegrationsHubPanelProps) {
  const {
    state,
    activeUser,
    createExternalIntegration,
    updateExternalIntegration,
    deleteExternalIntegration,
    fetchIntegrationSecretStatus,
    testExternalIntegration,
    triggerIntegrationWebhookSimulation,
  } = useItsm();

  const isMaster = isMasterRole(activeUser.role);
  const accessibleClients = useMemo(
    () => getAccessibleClients(activeUser, state.clients),
    [activeUser, state.clients]
  );

  const connectors = state.externalIntegrations ?? [];
  const logs = state.integrationLogs ?? [];

  const [categoryFilter, setCategoryFilter] = useState<'all' | IntegrationCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [secretStatusMap, setSecretStatusMap] = useState<Record<string, boolean>>({});
  const [checkingSecrets, setCheckingSecrets] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [copiedPathId, setCopiedPathId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Modal de edição / criação de conector
  const [draft, setDraft] = useState<ConnectorDraft | null>(null);
  const [newMapSource, setNewMapSource] = useState('');
  const [newMapTarget, setNewMapTarget] = useState('');

  // Modal de simulação & documentação de webhook
  const [simConnector, setSimConnector] =
    useState<ExternalIntegrationConnector | null>(null);
  const [simEventType, setSimEventType] = useState('call.missed');
  const [simCallerOrEmail, setSimCallerOrEmail] = useState('+55 11 98765-4321');
  const [simExtension, setSimExtension] = useState('2040');
  const [simClientId, setSimClientId] = useState('');
  const [simTitle, setSimTitle] = useState('');
  const [simSummary, setSimSummary] = useState('');
  const [simRunning, setSimRunning] = useState(false);

  const refreshSecretStatus = useCallback(async () => {
    setCheckingSecrets(true);
    try {
      const map = await fetchIntegrationSecretStatus();
      setSecretStatusMap(map);
    } finally {
      setCheckingSecrets(false);
    }
  }, [fetchIntegrationSecretStatus]);

  useEffect(() => {
    refreshSecretStatus();
  }, [refreshSecretStatus, connectors.length]);

  const filteredConnectors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return connectors.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return `${item.code} ${item.name} ${item.provider} ${item.providerSlug} ${item.notes}`
        .toLowerCase()
        .includes(q);
    });
  }, [connectors, categoryFilter, searchQuery]);

  const stats = useMemo(() => {
    const activeCount = connectors.filter((c) => c.enabled).length;
    const pabxCount = connectors.filter((c) => c.category === 'pabx').length;
    const crmCount = connectors.filter((c) => c.category === 'crm').length;
    const totalEvents = connectors.reduce(
      (acc, c) => acc + (c.eventsProcessedCount || 0),
      0
    );
    return { activeCount, pabxCount, crmCount, totalEvents };
  }, [connectors]);

  const canModifyConnector = (item: ExternalIntegrationConnector): boolean => {
    if (isMaster) return true;
    return Boolean(item.clientId) && accessibleClients.some((c) => c.id === item.clientId);
  };

  const openEditModal = (item: ExternalIntegrationConnector) => {
    setDraft({
      id: item.id,
      name: item.name,
      provider: item.provider,
      providerSlug: item.providerSlug,
      category: item.category,
      clientId: item.clientId,
      enabled: item.enabled,
      baseApiUrl: item.baseApiUrl,
      webhookPath: item.webhookPath,
      accountOrTenantId: item.accountOrTenantId,
      authMode: item.authMode,
      secretEnvKey: item.secretEnvKey,
      syncDirection: item.syncDirection,
      features: { ...item.features },
      defaultTicketPriority: item.defaultTicketPriority,
      defaultGroupId: item.defaultGroupId,
      fieldMappings: item.fieldMappings.map((m) => ({ ...m })),
      notes: item.notes,
    });
    setNewMapSource('');
    setNewMapTarget('');
  };

  const openSimulator = (item: ExternalIntegrationConnector) => {
    setSimConnector(item);
    const defaultClient =
      item.clientId || accessibleClients[0]?.id || state.clients[0]?.id || '';
    setSimClientId(defaultClient);
    if (item.category === 'pabx') {
      setSimEventType('call.missed');
      setSimCallerOrEmail('+55 11 98765-4321');
      setSimExtension('2040');
      setSimTitle('');
      setSimSummary(
        `Chamada recebida via ${item.provider} sem atendimento dentro de 25s no ramal 2040.`
      );
    } else if (item.category === 'crm') {
      setSimEventType('deal.escalated');
      setSimCallerOrEmail('compras@bandeiranteslog.com.br');
      setSimExtension('');
      setSimTitle(`[${item.provider}] Implantação Contrato Cloud & Rede SD-WAN`);
      setSimSummary(
        `Negócio marcado como Ganho no pipeline B2B do ${item.provider}; iniciar onboarding técnico N1/N2.`
      );
    } else {
      setSimEventType('incident.webhook');
      setSimCallerOrEmail('integracao@parceiro.com.br');
      setSimExtension('');
      setSimTitle(`[Webhook] Alerta automatizado via ${item.name}`);
      setSimSummary('Evento JSON recebido via barramento REST autenticado.');
    }
  };

  const handleCopyWebhookUrl = async (item: ExternalIntegrationConnector) => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://app.vertice';
    const fullUrl = `${origin}${item.webhookPath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedPathId(item.id);
      setTimeout(() => setCopiedPathId(null), 1800);
    } catch {
      onFeedback(`Endpoint do webhook: ${fullUrl}`);
    }
  };

  const handleSaveDraft = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;

    const cleanName = draft.name.trim();
    const cleanUrl = draft.baseApiUrl.trim();
    const cleanSlug = draft.providerSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    const cleanEnvKey = draft.secretEnvKey.trim().toUpperCase();

    if (cleanName.length < 3) {
      onError('Informe um nome identificador válido para a integração.');
      return;
    }
    if (!cleanUrl.startsWith('https://')) {
      onError('Por segurança, a URL base da API externa deve utilizar HTTPS.');
      return;
    }
    if (!ENV_KEY_REGEX.test(cleanEnvKey)) {
      onError(
        'O identificador da variável de ambiente deve usar maiúsculas e sublinhados (ex: NET2PHONE_API_KEY).'
      );
      return;
    }

    const webhookPath =
      draft.webhookPath.trim() || `/api/integrations/webhook/${cleanSlug}`;

    if (draft.id) {
      updateExternalIntegration(draft.id, {
        name: cleanName,
        provider: draft.provider,
        providerSlug: cleanSlug,
        category: draft.category,
        clientId: isMaster
          ? draft.clientId
          : draft.clientId ?? accessibleClients[0]?.id ?? activeUser.clientId ?? null,
        enabled: draft.enabled,
        baseApiUrl: cleanUrl,
        webhookPath,
        accountOrTenantId: draft.accountOrTenantId.trim(),
        authMode: draft.authMode,
        secretEnvKey: cleanEnvKey,
        syncDirection: draft.syncDirection,
        features: draft.features,
        defaultTicketPriority: draft.defaultTicketPriority,
        defaultGroupId: draft.defaultGroupId,
        fieldMappings: draft.fieldMappings,
        notes: draft.notes.trim(),
      });
      onFeedback(`Conector "${cleanName}" atualizado com sucesso.`);
    } else {
      const created = createExternalIntegration({
        name: cleanName,
        provider: draft.provider,
        providerSlug: cleanSlug,
        category: draft.category,
        clientId: isMaster
          ? draft.clientId
          : draft.clientId ?? accessibleClients[0]?.id ?? activeUser.clientId ?? null,
        status: draft.enabled ? 'ready' : 'paused',
        enabled: draft.enabled,
        baseApiUrl: cleanUrl,
        webhookPath,
        accountOrTenantId: draft.accountOrTenantId.trim(),
        authMode: draft.authMode,
        secretEnvKey: cleanEnvKey,
        syncDirection: draft.syncDirection,
        features: draft.features,
        defaultTicketPriority: draft.defaultTicketPriority,
        defaultGroupId: draft.defaultGroupId,
        fieldMappings: draft.fieldMappings,
        notes: draft.notes.trim(),
      });
      onFeedback(`Novo conector ${created.code} (${created.provider}) preparado.`);
    }

    setDraft(null);
  };

  const handleRunTest = async (item: ExternalIntegrationConnector) => {
    setTestingId(item.id);
    try {
      const res = await testExternalIntegration(item.id);
      if (res.ok) {
        onFeedback(
          `[${item.provider}] ${res.message}${res.latencyMs ? ` (${res.latencyMs} ms)` : ''}`
        );
      } else {
        onError(`[${item.provider}] ${res.message}`);
      }
      await refreshSecretStatus();
    } finally {
      setTestingId(null);
    }
  };

  const handleDispatchSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simConnector) return;
    setSimRunning(true);
    try {
      const isPabx = simConnector.category === 'pabx';
      const res = await triggerIntegrationWebhookSimulation(simConnector, {
        eventType: simEventType,
        callerNumber: isPabx ? simCallerOrEmail : undefined,
        callerEmail: !isPabx ? simCallerOrEmail : undefined,
        extension: isPabx ? simExtension : undefined,
        clientId: simClientId || undefined,
        title: simTitle.trim() || undefined,
        summary: simSummary.trim() || undefined,
        durationSeconds: simEventType === 'call.ended' ? 194 : 0,
      });
      if (res.ok) {
        onFeedback(
          res.createdTicketCode
            ? `Webhook ${simConnector.provider} processado · Chamado ${res.createdTicketCode} aberto automaticamente!`
            : res.message
        );
        setSimConnector(null);
      } else {
        onError(res.message);
      }
    } finally {
      setSimRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho Estratégico do Hub de Integrações */}
      <section className="rounded-xl border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <Webhook className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold font-display text-slate-900 dark:text-slate-100">
                  Hub de Integrações · PABX Cloud &amp; CRMs Comerciais
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Conectores padronizados para telefonia IP (Net2Phone, GoTo Connect, 3CX) e CRMs (HubSpot, Salesforce, Pipedrive, RD Station). Segredos ficam isolados no servidor.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={refreshSecretStatus}
              disabled={checkingSecrets}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2B3820] bg-slate-50 dark:bg-[#1B2513] px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#152229] disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingSecrets ? 'animate-spin' : ''}`} />
              Verificar Variáveis .env
            </button>
            <button
              type="button"
              onClick={() =>
                setDraft(
                  createDraftFromPreset(
                    PROVIDER_PRESETS[0],
                    isMaster ? null : accessibleClients[0]?.id ?? null
                  )
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Nova Integração
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="mt-4 pt-4 border-t border-slate-100 dark:border-[#2B3820] grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200/80 dark:border-[#2B3820] bg-slate-50/60 dark:bg-[#1B2513] px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Conectores Ativos
            </div>
            <div className="mt-0.5 text-lg font-bold font-display tabular-nums text-emerald-600 dark:text-emerald-400">
              {stats.activeCount}{' '}
              <span className="text-xs font-normal text-slate-400">
                / {connectors.length}
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200/80 dark:border-[#2B3820] bg-slate-50/60 dark:bg-[#1B2513] px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              PABX &amp; Telefonia
            </div>
            <div className="mt-0.5 text-lg font-bold font-display tabular-nums text-cyan-600 dark:text-cyan-400">
              {stats.pabxCount}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200/80 dark:border-[#2B3820] bg-slate-50/60 dark:bg-[#1B2513] px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              CRMs Comerciais
            </div>
            <div className="mt-0.5 text-lg font-bold font-display tabular-nums text-amber-600 dark:text-amber-400">
              {stats.crmCount}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200/80 dark:border-[#2B3820] bg-slate-50/60 dark:bg-[#1B2513] px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Eventos Processados
            </div>
            <div className="mt-0.5 text-lg font-bold font-display tabular-nums text-slate-900 dark:text-slate-100">
              {stats.totalEvents}
            </div>
          </div>
        </div>
      </section>

      {/* Atalhos de Templates Prontos (1 Clique) */}
      <section className="rounded-xl border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Catálogo Rápido de Conectores Prontos
          </h3>
          <span className="text-[11px] text-slate-400">
            Clique em um provedor para adicionar nova instância
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {PROVIDER_PRESETS.slice(0, 6).map((preset) => (
            <button
              key={preset.provider}
              type="button"
              onClick={() =>
                setDraft(
                  createDraftFromPreset(
                    preset,
                    isMaster ? null : accessibleClients[0]?.id ?? null
                  )
                )
              }
              className="group text-left rounded-lg border border-slate-200 dark:border-[#2B3820] bg-slate-50/70 dark:bg-[#1B2513] hover:border-emerald-500/60 dark:hover:border-emerald-500/50 p-2.5 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-mono font-bold border ${preset.accentClass}`}
                >
                  {preset.monogram}
                </span>
                <Plus className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-500" />
              </div>
              <div className="mt-2 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {preset.provider}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                {preset.shortLabel}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Filtros & Busca */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] p-1">
          {(
            [
              { id: 'all', label: 'Todos Conectores', icon: SlidersHorizontal },
              { id: 'pabx', label: 'PABX & Telefonia', icon: PhoneCall },
              { id: 'crm', label: 'CRMs Comerciais', icon: Briefcase },
              { id: 'messaging', label: 'Google / Microsoft / WhatsApp', icon: MessageSquare },
              { id: 'webhook_api', label: 'Webhooks & APIs', icon: Webhook },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2513]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Buscar Net2Phone, GoTo, HubSpot, Salesforce..."
          className="w-full sm:w-72 rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
        />
      </div>

      {/* Grid de Conectores Configurados */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {filteredConnectors.map((item) => {
          const preset =
            PROVIDER_PRESETS.find((p) => p.provider === item.provider) ??
            PROVIDER_PRESETS[PROVIDER_PRESETS.length - 1];
          const clientObj = item.clientId
            ? state.clients.find((c) => c.id === item.clientId)
            : null;
          const secretConfigured = Boolean(secretStatusMap[item.secretEnvKey]);
          const editable = canModifyConnector(item);
          const isTesting = testingId === item.id;

          const activeFeatures: string[] = [];
          if (item.features.screenPopCallerId) activeFeatures.push('Screen-Pop Caller ID');
          if (item.features.autoTicketOnMissedCall) activeFeatures.push('Ticket em Chamada Perdida');
          if (item.features.callRecordingLink) activeFeatures.push('Gravação CDR');
          if (item.features.syncCompanyAndContacts) activeFeatures.push('Empresas & Contatos');
          if (item.features.escalateDealToTicket) activeFeatures.push('Deal → Onboarding');
          if (item.features.syncTicketStatusToCrm) activeFeatures.push('Sync SLA → CRM');

          return (
            <article
              key={item.id}
              className="rounded-xl border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] p-4 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                {/* Top row: Brand monogram, Title, Status & Toggle */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-lg border flex items-center justify-center font-mono text-xs font-bold shrink-0 ${preset.accentClass}`}
                    >
                      {preset.monogram}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {item.name}
                        </h3>
                        <span className="font-mono text-[10px] text-slate-400">
                          {item.code}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{CATEGORY_LABELS[item.category]}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <ArrowLeftRight className="w-3 h-3" />
                          {item.syncDirection === 'bidirectional'
                            ? 'Bidirecional'
                            : item.syncDirection === 'inbound'
                              ? 'Entrada (Webhook)'
                              : 'Saída (REST)'}
                        </span>
                        <span>·</span>
                        <span>
                          {clientObj ? clientObj.name : 'Global Multi-Tenant'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!editable}
                    onClick={() =>
                      updateExternalIntegration(item.id, {
                        enabled: !item.enabled,
                      })
                    }
                    title={
                      editable
                        ? item.enabled
                          ? 'Pausar conector'
                          : 'Ativar conector'
                        : 'Conector global gerenciado pelo Master'
                    }
                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold border transition-colors ${
                      item.enabled
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-[#2B3820] bg-slate-100 dark:bg-[#1B2513] text-slate-500'
                    } disabled:opacity-60`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        item.enabled ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    {item.enabled ? 'Ativo' : 'Pausado'}
                  </button>
                </div>

                {/* Endpoint + Auth Security Row */}
                <div className="rounded-lg border border-slate-200/80 dark:border-[#2B3820] bg-slate-50/70 dark:bg-[#1B2513] p-3 space-y-2 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-mono truncate">
                      <Link2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {item.baseApiUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyWebhookUrl(item)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline shrink-0"
                    >
                      {copiedPathId === item.id ? (
                        <>
                          <Check className="w-3 h-3" />
                          Webhook copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copiar Webhook
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-[#2B3820]">
                    <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                      {AUTH_MODE_LABELS[item.authMode]} ·{' '}
                      <code className="font-mono text-slate-800 dark:text-slate-200">
                        {item.secretEnvKey}
                      </code>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                        secretConfigured
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {secretConfigured
                        ? 'Segredo carregado no servidor'
                        : 'Aguardando variável .env'}
                    </span>
                  </div>
                </div>

                {/* Capacidades + Mapeamentos resumidos */}
                <div className="space-y-1.5">
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {item.notes}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {activeFeatures.slice(0, 3).map((feat) => (
                      <span key={feat} className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                        {feat}
                      </span>
                    ))}
                    <span className="tabular-nums text-slate-400">
                      · {item.fieldMappings.length} mapeamento(s)
                    </span>
                  </div>
                </div>

                {/* Último Teste */}
                {item.lastTestMessage && (
                  <div
                    className={`rounded-lg px-3 py-2 text-[11px] border ${
                      item.lastTestStatus === 'error'
                        ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                        : item.lastTestStatus === 'ok'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <span className="font-semibold">Última verificação:</span>{' '}
                    {item.lastTestMessage}
                  </div>
                )}
              </div>

              {/* Footer Actions */}
              <div className="pt-3 border-t border-slate-100 dark:border-[#2B3820] flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{item.eventsProcessedCount} eventos</span>
                  <span> · </span>
                  <span>Último: {formatTimestampShort(item.lastEventAt)}</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isTesting}
                    onClick={() => handleRunTest(item)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500/50 disabled:opacity-60"
                  >
                    {isTesting ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Activity className="w-3 h-3 text-emerald-500" />
                    )}
                    Testar
                  </button>

                  <button
                    type="button"
                    disabled={!item.enabled}
                    onClick={() => openSimulator(item)}
                    title={
                      item.enabled
                        ? 'Simular recebimento de evento (PABX / CRM)'
                        : 'Ative o conector para simular eventos'
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
                  >
                    <Play className="w-3 h-3" />
                    Simular Evento
                  </button>

                  {editable && (
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#152229]"
                    >
                      <Edit3 className="w-3 h-3" />
                      Configurar
                    </button>
                  )}

                  {editable &&
                    (confirmDeleteId === item.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          deleteExternalIntegration(item.id);
                          setConfirmDeleteId(null);
                          onFeedback(`Conector "${item.name}" removido.`);
                        }}
                        className="rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700"
                      >
                        Confirmar
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-500/10"
                        title="Remover conector"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* Trilha de Eventos & Sincronizações Recentes */}
      <section className="rounded-xl border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#2B3820] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Log de Eventos PABX &amp; Sincronizações CRM
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Histórico em tempo real de chamadas recebidas, webhooks comerciais e verificações de conectividade
            </p>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-400">
            {logs.length} registros
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#2B3820] bg-slate-50/70 dark:bg-[#1B2513] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4">Data / Hora</th>
                <th className="py-2.5 px-4">Provedor &amp; Evento</th>
                <th className="py-2.5 px-4">Contato / Origem</th>
                <th className="py-2.5 px-4">Ticket Gerado</th>
                <th className="py-2.5 px-4">Resumo</th>
                <th className="py-2.5 px-4 text-right">Latência</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#2B3820]/80 text-xs">
              {logs.slice(0, 15).map((log) => (
                <tr
                  key={log.id}
                  className="hover:bg-slate-50 dark:hover:bg-[#1B2513]/70"
                >
                  <td className="py-2.5 px-4 font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                    {formatTimestampShort(log.timestamp)}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {log.provider}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {log.eventType}
                    </div>
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {log.callerOrContact || '—'}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    {log.linkedTicketCode ? (
                      <span className="font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        {log.linkedTicketCode}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 max-w-md">
                    <div className="flex items-start gap-1.5">
                      <span
                        className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${
                          log.status === 'success'
                            ? 'bg-emerald-500'
                            : log.status === 'warning'
                              ? 'bg-amber-500'
                              : 'bg-red-500'
                        }`}
                      />
                      <span>{log.summary}</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                    {log.latencyMs !== undefined ? `${log.latencyMs} ms` : '—'}
                  </td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="py-8 text-center text-xs text-slate-500"
                  >
                    Nenhum evento registrado ainda. Use &quot;Simular Evento&quot; em qualquer conector acima.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal de Criação / Edição de Conector */}
      {draft && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#2B3820] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {draft.id ? 'Configurar Conector Externo' : 'Novo Conector de Integração'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Configure endpoints HTTPS, mapeamento de campos e regras de automação PABX/CRM
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDraft} className="p-5 space-y-5 text-xs">
              {/* Provedor e Nome */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Provedor / Ferramenta
                  </label>
                  <select
                    value={draft.provider}
                    onChange={(e) => {
                      const chosen = PROVIDER_PRESETS.find(
                        (p) => p.provider === e.target.value
                      );
                      if (!chosen) return;
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              provider: chosen.provider,
                              providerSlug: chosen.providerSlug,
                              category: chosen.category,
                              baseApiUrl: chosen.defaultBaseApiUrl,
                              webhookPath: `/api/integrations/webhook/${chosen.providerSlug}`,
                              authMode: chosen.defaultAuthMode,
                              secretEnvKey: chosen.defaultSecretEnvKey,
                              syncDirection: chosen.defaultSyncDirection,
                              features: { ...chosen.defaultFeatures },
                            }
                          : null
                      );
                    }}
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 text-slate-900 dark:text-slate-100"
                  >
                    {PROVIDER_PRESETS.map((p) => (
                      <option key={p.provider} value={p.provider}>
                        {p.provider} ({CATEGORY_LABELS[p.category]})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Nome Identificador do Conector
                  </label>
                  <input
                    type="text"
                    required
                    value={draft.name}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Escopo, Direção e Account ID */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Escopo Multi-Tenant
                  </label>
                  <select
                    value={draft.clientId ?? 'global'}
                    disabled={!isMaster && accessibleClients.length <= 1}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        clientId: e.target.value === 'global' ? null : e.target.value,
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 text-slate-900 dark:text-slate-100"
                  >
                    {isMaster && (
                      <option value="global">Global (Todas as Empresas)</option>
                    )}
                    {accessibleClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Direção de Sincronia
                  </label>
                  <select
                    value={draft.syncDirection}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        syncDirection: e.target.value as ConnectorDraft['syncDirection'],
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 text-slate-900 dark:text-slate-100"
                  >
                    <option value="inbound">Entrada (Webhook → ITSM)</option>
                    <option value="outbound">Saída (ITSM → API)</option>
                    <option value="bidirectional">Bidirecional</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Account / Tenant ID no Provedor
                  </label>
                  <input
                    type="text"
                    value={draft.accountOrTenantId}
                    onChange={(e) =>
                      setDraft({ ...draft, accountOrTenantId: e.target.value })
                    }
                    placeholder="ex: n2p-acct-9042 / hub-portal-123"
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* URL Base HTTPS + Webhook */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    URL Base da API Externa (HTTPS obrigatório)
                  </label>
                  <input
                    type="url"
                    required
                    value={draft.baseApiUrl}
                    onChange={(e) =>
                      setDraft({ ...draft, baseApiUrl: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Rota de Webhook Inbound no Vértice
                  </label>
                  <input
                    type="text"
                    value={draft.webhookPath}
                    onChange={(e) =>
                      setDraft({ ...draft, webhookPath: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Credenciais Seguras (Ponteiro .env apenas) */}
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 space-y-3">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Credenciais Isoladas no Servidor (Variável de Ambiente)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Método de Autenticação
                    </label>
                    <select
                      value={draft.authMode}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          authMode: e.target.value as IntegrationAuthMode,
                        })
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 text-slate-900 dark:text-slate-100"
                    >
                      {Object.entries(AUTH_MODE_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Nome da Variável Secreta (.env / Secrets)
                    </label>
                    <input
                      type="text"
                      required
                      value={draft.secretEnvKey}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          secretEnvKey: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="EX: NET2PHONE_API_KEY"
                      className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Tokens e Client Secrets nunca são armazenados no navegador. Configure o valor real em <code className="font-mono">{draft.secretEnvKey || 'VARIAVEL_ENV'}</code> nas variáveis do servidor.
                </p>
              </div>

              {/* Comportamento ITIL & Roteamento */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Prioridade Padrão dos Chamados Gerados
                  </label>
                  <select
                    value={draft.defaultTicketPriority}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        defaultTicketPriority: e.target.value as PriorityLevel,
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 text-slate-900 dark:text-slate-100"
                  >
                    <option value="P1">P1 — Crítico</option>
                    <option value="P2">P2 — Alto</option>
                    <option value="P3">P3 — Médio</option>
                    <option value="P4">P4 — Baixo</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Fila / Equipe de Destino
                  </label>
                  <select
                    value={draft.defaultGroupId}
                    onChange={(e) =>
                      setDraft({ ...draft, defaultGroupId: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 text-slate-900 dark:text-slate-100"
                  >
                    {state.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.level})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Toggles de Capacidades */}
              <div className="space-y-2">
                <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Recursos Habilitados no Conector
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {draft.category === 'pabx' ? (
                    <>
                      <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-[#2B3820] px-3 py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.features.screenPopCallerId)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              features: {
                                ...draft.features,
                                screenPopCallerId: e.target.checked,
                              },
                            })
                          }
                        />
                        <span>Screen-Pop automático via Caller ID</span>
                      </label>
                      <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-[#2B3820] px-3 py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.features.autoTicketOnMissedCall)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              features: {
                                ...draft.features,
                                autoTicketOnMissedCall: e.target.checked,
                              },
                            })
                          }
                        />
                        <span>Abrir chamado em chamada perdida / voicemail</span>
                      </label>
                      <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-[#2B3820] px-3 py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.features.callRecordingLink)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              features: {
                                ...draft.features,
                                callRecordingLink: e.target.checked,
                              },
                            })
                          }
                        />
                        <span>Registrar referência de gravação e duração (CDR)</span>
                      </label>
                    </>
                  ) : (
                    <>
                      <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-[#2B3820] px-3 py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.features.syncCompanyAndContacts)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              features: {
                                ...draft.features,
                                syncCompanyAndContacts: e.target.checked,
                              },
                            })
                          }
                        />
                        <span>Sincronizar Empresas e Contatos do CRM</span>
                      </label>
                      <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-[#2B3820] px-3 py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.features.escalateDealToTicket)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              features: {
                                ...draft.features,
                                escalateDealToTicket: e.target.checked,
                              },
                            })
                          }
                        />
                        <span>Converter Negócio Ganho em Chamado de Onboarding</span>
                      </label>
                      <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-[#2B3820] px-3 py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.features.syncTicketStatusToCrm)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              features: {
                                ...draft.features,
                                syncTicketStatusToCrm: e.target.checked,
                              },
                            })
                          }
                        />
                        <span>Enviar status de SLA e Incidentes críticos ao CRM</span>
                      </label>
                    </>
                  )}
                </div>
              </div>

              {/* Mapeamento de Campos */}
              <div className="space-y-2">
                <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Mapeamento de Campos (Payload Externo → Modelo ITIL)
                </span>
                <div className="divide-y divide-slate-100 dark:divide-[#2B3820] rounded-lg border border-slate-200 dark:border-[#2B3820]">
                  {draft.fieldMappings.map((m) => (
                    <div
                      key={m.id}
                      className="px-3 py-2 flex items-center justify-between gap-2 font-mono text-[11px]"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <span className="text-cyan-600 dark:text-cyan-300">
                          {m.sourceField}
                        </span>
                        <span className="text-slate-400">→</span>
                        <span className="text-emerald-600 dark:text-emerald-300">
                          {m.targetField}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            fieldMappings: draft.fieldMappings.filter(
                              (x) => x.id !== m.id
                            ),
                          })
                        }
                        className="text-slate-400 hover:text-red-500"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newMapSource}
                    onChange={(e) => setNewMapSource(e.target.value)}
                    placeholder="Campo origem (ex: caller_number)"
                    className="flex-1 min-w-36 rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-2.5 py-1.5 font-mono text-[11px]"
                  />
                  <input
                    type="text"
                    value={newMapTarget}
                    onChange={(e) => setNewMapTarget(e.target.value)}
                    placeholder="Campo ITSM (ex: requester.phone)"
                    className="flex-1 min-w-36 rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-2.5 py-1.5 font-mono text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newMapSource.trim() || !newMapTarget.trim()) return;
                      setDraft({
                        ...draft,
                        fieldMappings: [
                          ...draft.fieldMappings,
                          {
                            id: `map-${Date.now()}`,
                            sourceField: newMapSource.trim(),
                            targetField: newMapTarget.trim(),
                          },
                        ],
                      });
                      setNewMapSource('');
                      setNewMapTarget('');
                    }}
                    className="rounded-lg border border-slate-200 dark:border-[#2B3820] bg-slate-50 dark:bg-[#1B2513] px-3 py-1.5 text-[11px] font-medium hover:border-emerald-500/50"
                  >
                    + Mapear Campo
                  </button>
                </div>
              </div>

              {/* Observações */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Observações Operacionais
                </label>
                <textarea
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-[#2B3820] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="rounded-lg border border-slate-200 dark:border-[#2B3820] px-3.5 py-2 font-medium text-slate-600 dark:text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 font-semibold text-white"
                >
                  {draft.id ? 'Salvar Configurações' : 'Criar Conector'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Simulador de Webhook (PABX / CRM) */}
      {simConnector && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#141C0E] shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#2B3820] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Simular Webhook · {simConnector.provider}
                </h3>
                <p className="text-[11px] font-mono text-slate-500">
                  POST {simConnector.webhookPath}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSimConnector(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleDispatchSimulation} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Tipo de Evento
                  </label>
                  <select
                    value={simEventType}
                    onChange={(e) => setSimEventType(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 font-mono"
                  >
                    {simConnector.category === 'pabx' ? (
                      <>
                        <option value="call.missed">call.missed (Abre Ticket)</option>
                        <option value="voicemail.received">voicemail.received (Abre Ticket)</option>
                        <option value="call.ended">call.ended (Registra CDR)</option>
                      </>
                    ) : (
                      <>
                        <option value="deal.escalated">deal.escalated (Onboarding)</option>
                        <option value="case.created">case.created (Caso CRM)</option>
                        <option value="contact.synced">contact.synced (Sincronia)</option>
                      </>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Empresa Cliente Destino
                  </label>
                  <select
                    value={simClientId}
                    onChange={(e) => setSimClientId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2"
                  >
                    {accessibleClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    {simConnector.category === 'pabx'
                      ? 'Caller ID / Telefone'
                      : 'E-mail do Contato CRM'}
                  </label>
                  <input
                    type="text"
                    value={simCallerOrEmail}
                    onChange={(e) => setSimCallerOrEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 font-mono"
                  />
                </div>

                {simConnector.category === 'pabx' ? (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Ramal / Fila PABX
                    </label>
                    <input
                      type="text"
                      value={simExtension}
                      onChange={(e) => setSimExtension(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2 font-mono"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Título do Negócio / Caso
                    </label>
                    <input
                      type="text"
                      value={simTitle}
                      onChange={(e) => setSimTitle(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Resumo do Evento / Descrição
                </label>
                <textarea
                  rows={2}
                  value={simSummary}
                  onChange={(e) => setSimSummary(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3820] bg-white dark:bg-[#1B2513] px-3 py-2"
                />
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-[#2B3820] bg-slate-50 dark:bg-[#1B2513] p-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                Para chamadas externas reais do {simConnector.provider}, envie <code className="font-mono">POST {simConnector.webhookPath}</code> com cabeçalho <code className="font-mono">x-vertice-webhook-key</code> configurado em <code className="font-mono">VERTICE_WEBHOOK_SECRET</code>.
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSimConnector(null)}
                  className="rounded-lg border border-slate-200 dark:border-[#2B3820] px-3.5 py-2 font-medium"
                >
                  Fechar
                </button>
                <button
                  type="submit"
                  disabled={simRunning}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 font-semibold text-white disabled:opacity-60"
                >
                  {simRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  Disparar Evento no Servidor
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
