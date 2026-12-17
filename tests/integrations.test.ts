import { describe, expect, it } from 'vitest';
import { createInitialSeedState } from '../src/data/seedData';
import {
  mergeScopedWorkspaceUpdate,
  scopeWorkspaceForUser,
} from '../src/utils/rbac';
import {
  getIntegrationSecretReadiness,
  isSafeIntegrationSecretEnvKey,
  processIntegrationWebhookInState,
  validateIntegrationApiUrl,
} from '../server/integrations';

describe('Módulo de Integrações (PABX Cloud & CRMs Comerciais)', () => {
  it('valida URLs HTTPS contra SSRF, endereços internos, localhost e metadata cloud', () => {
    expect(validateIntegrationApiUrl('https://api.net2phone.com/v2').ok).toBe(true);
    expect(validateIntegrationApiUrl('https://api.goto.com/call-events/v1').ok).toBe(true);
    expect(validateIntegrationApiUrl('https://api.hubapi.com/crm/v3').ok).toBe(true);

    expect(validateIntegrationApiUrl('http://api.net2phone.com/v2').ok).toBe(false);
    expect(validateIntegrationApiUrl('https://localhost/admin').ok).toBe(false);
    expect(validateIntegrationApiUrl('https://127.0.0.1/internal').ok).toBe(false);
    expect(validateIntegrationApiUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateIntegrationApiUrl('https://10.0.0.12/api').ok).toBe(false);
    expect(validateIntegrationApiUrl('https://192.168.1.50/pbx').ok).toBe(false);
    expect(validateIntegrationApiUrl('https://user:secret@api.hubapi.com/v3').ok).toBe(false);
  });

  it('bloqueia leitura de chaves internas da plataforma e retorna apenas booleano de prontidão', () => {
    expect(isSafeIntegrationSecretEnvKey('NET2PHONE_API_KEY')).toBe(true);
    expect(isSafeIntegrationSecretEnvKey('GOTO_CONNECT_CLIENT_SECRET')).toBe(true);
    expect(isSafeIntegrationSecretEnvKey('HUBSPOT_ACCESS_TOKEN')).toBe(true);

    expect(isSafeIntegrationSecretEnvKey('GEMINI_API_KEY')).toBe(false);
    expect(isSafeIntegrationSecretEnvKey('VERTICE_MASTER_PASSWORD')).toBe(false);
    expect(isSafeIntegrationSecretEnvKey('DATABASE_URL')).toBe(false);
    expect(isSafeIntegrationSecretEnvKey('bad-key')).toBe(false);

    const prevToken = process.env['NET2PHONE_API_KEY'];
    process.env['NET2PHONE_API_KEY'] = 'super-secret-value-not-leaked';
    const readiness = getIntegrationSecretReadiness([
      'NET2PHONE_API_KEY',
      'GEMINI_API_KEY',
    ]);
    if (prevToken === undefined) {
      delete process.env['NET2PHONE_API_KEY'];
    } else {
      process.env['NET2PHONE_API_KEY'] = prevToken;
    }

    expect(readiness['NET2PHONE_API_KEY']).toBe(true);
    expect(readiness['GEMINI_API_KEY']).toBe(false);
    expect(JSON.stringify(readiness)).not.toContain('super-secret-value-not-leaked');
  });

  it('processa webhook call.missed do PABX Net2Phone abrindo chamado telefônico ITIL e log', () => {
    const seed = createInitialSeedState();
    const net2phone = seed.externalIntegrations.find(
      (i) => i.provider === 'Net2Phone'
    )!;
    const res = processIntegrationWebhookInState(seed, net2phone, {
      eventType: 'call.missed',
      callerNumber: '+55 11 98111-2233',
      extension: '2040',
      clientId: 'cli-bandeirantes',
    });

    expect(res.createdTicket).not.toBeNull();
    expect(res.createdTicket?.channel).toBe('Telefone');
    expect(res.createdTicket?.clientId).toBe('cli-bandeirantes');
    expect(res.logEntry.linkedTicketCode).toBe(res.createdTicket?.code);
    const updatedConnector = res.nextState.externalIntegrations.find(
      (i) => i.id === net2phone.id
    )!;
    expect(updatedConnector.eventsProcessedCount).toBe(
      net2phone.eventsProcessedCount + 1
    );
  });

  it('processa webhook deal.escalated do HubSpot CRM abrindo requisição de onboarding', () => {
    const seed = createInitialSeedState();
    const hubspot = seed.externalIntegrations.find(
      (i) => i.provider === 'HubSpot'
    )!;
    const res = processIntegrationWebhookInState(seed, hubspot, {
      eventType: 'deal.escalated',
      callerEmail: 'compras@bandeiranteslog.com.br',
      title: 'Implantação Link SD-WAN Filial Campinas',
      clientId: 'cli-bandeirantes',
    });

    expect(res.createdTicket).not.toBeNull();
    expect(res.createdTicket?.type).toBe('request');
    expect(res.createdTicket?.code.startsWith('REQ-')).toBe(true);
    expect(res.logEntry.provider).toBe('HubSpot');
  });

  it('aplica isolamento RBAC multi-tenant nos conectores e logs de integração', () => {
    const seed = createInitialSeedState();
    const requester = seed.users.find((u) => u.role === 'requester')!;
    const agent = seed.users.find((u) => u.role === 'agent')!;
    const companyAdmin = seed.users.find((u) => u.role === 'admin')!;

    expect(scopeWorkspaceForUser(seed, requester).externalIntegrations).toEqual([]);
    expect(scopeWorkspaceForUser(seed, agent).externalIntegrations).toEqual([]);

    const adminScoped = scopeWorkspaceForUser(seed, companyAdmin);
    expect(adminScoped.externalIntegrations.length).toBeGreaterThan(0);

    // Tentativa do admin da empresa sobrescrever conector global ou de outro tenant é descartada no servidor
    const tamperedIncoming = {
      ...adminScoped,
      externalIntegrations: adminScoped.externalIntegrations.map((i) => ({
        ...i,
        name: 'TAMPERED',
      })),
    };
    const merged = mergeScopedWorkspaceUpdate(seed, tamperedIncoming, companyAdmin);
    const globalNet2Phone = merged.externalIntegrations.find(
      (i) => i.id === 'int-net2phone-01'
    )!;
    expect(globalNet2Phone.name).not.toBe('TAMPERED');
  });
});
