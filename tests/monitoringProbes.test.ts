import net from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  applyProbeResultsToWorkspace,
  executeReachabilityProbe,
  sanitizeProbeInput,
} from '../server/monitoringProbes';
import { createInitialSeedState } from '../src/data/seedData';
import {
  buildDefaultMonitoringConfig,
  evaluateAssetHealth,
  generateCollectorManifest,
} from '../src/utils/monitoring';

describe('Monitoramento, Sondas TCP/HTTP e Gerador de Manifesto', () => {
  it('gera configurações padrão e manifestos Prometheus/Telegraf/Zabbix/Agent válidos', () => {
    const seed = createInitialSeedState();
    const firewall = seed.assets.find((a) => a.id === 'ast-fw-core')!;
    const cfg = firewall.monitoringConfig ?? buildDefaultMonitoringConfig(firewall);

    expect(cfg.protocol).toBe('snmp');
    expect(cfg.thresholds.cpuCriticalPct).toBeGreaterThan(cfg.thresholds.cpuWarningPct);

    const prom = generateCollectorManifest(firewall, 'prometheus');
    expect(prom.fileName).toContain('prometheus-');
    expect(prom.content).toContain('scrape_configs:');
    expect(prom.content).toContain(firewall.tag);

    const telegraf = generateCollectorManifest(firewall, 'telegraf');
    expect(telegraf.content).toContain('[[inputs.snmp]]');

    const zabbix = generateCollectorManifest(firewall, 'zabbix_snmp');
    expect(zabbix.content).toContain('zabbix_export:');

    const agent = generateCollectorManifest(firewall, 'vertice_agent');
    const parsed = JSON.parse(agent.content) as { assetTag: string; thresholds: unknown };
    expect(parsed.assetTag).toBe(firewall.tag);
    expect(parsed.thresholds).toBeDefined();
  });

  it('avalia violações de thresholds e sondas inacessíveis na saúde do ativo', () => {
    const seed = createInitialSeedState();
    const base = seed.assets[0];
    const stressed = {
      ...base,
      cpuPct: 97,
      tempC: 76,
      lastProbeResult: {
        id: 'probe-fail',
        assetId: base.id,
        assetTag: base.tag,
        probeType: 'tcp' as const,
        targetHost: '127.0.0.1',
        targetPort: 9999,
        reachable: false,
        status: 'unreachable' as const,
        latencyMs: 1200,
        errorCode: 'ECONNREFUSED',
        checkedAt: new Date().toISOString(),
      },
    };

    const health = evaluateAssetHealth(stressed);
    expect(health.level).toBe('unreachable');
    expect(health.breaches.some((b) => b.includes('CPU crítica'))).toBe(true);
    expect(health.breaches.some((b) => b.includes('Temperatura crítica'))).toBe(true);
  });

  it('valida parâmetros de sonda e bloqueia endereços de metadados, loopback e redes privadas (anti-SSRF)', async () => {
    const blockedMetadata = sanitizeProbeInput({
      probeType: 'http',
      host: '169.254.169.254',
      port: 80,
    });
    expect(blockedMetadata.ok).toBe(false);

    const blockedLoopback = sanitizeProbeInput({
      probeType: 'tcp',
      host: '127.0.0.1',
      port: 3000,
    });
    expect(blockedLoopback.ok).toBe(false);

    const blockedPrivate = sanitizeProbeInput({
      probeType: 'tcp',
      host: '10.24.0.1',
      port: 443,
    });
    expect(blockedPrivate.ok).toBe(false);

    const blockedIpv6Mapped = sanitizeProbeInput({
      probeType: 'http',
      host: '::ffff:127.0.0.1',
      port: 80,
    });
    expect(blockedIpv6Mapped.ok).toBe(false);

    const blockedExecution = await executeReachabilityProbe({
      probeType: 'http',
      host: 'localhost',
      port: 3000,
    });
    expect(blockedExecution.reachable).toBe(false);
    expect(blockedExecution.errorCode).toBe('ERR_SSRF_BLOCKED');

    const invalidPort = sanitizeProbeInput({
      probeType: 'tcp',
      host: '200.142.19.10',
      port: 70000,
    });
    expect(invalidPort.ok).toBe(false);

    const validPublic = sanitizeProbeInput({
      probeType: 'https',
      host: 'erp.bandeiranteslog.com.br',
      port: 443,
    });
    expect(validPublic.ok).toBe(true);
    expect(validPublic.normalized?.port).toBe(443);
  });

  it('executa sonda TCP real contra socket local ativo no modo de teste unitário e atualiza workspace', async () => {
    const server = net.createServer((socket) => socket.end());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as net.AddressInfo;

    try {
      const seed = createInitialSeedState();
      const targetAsset = seed.assets[0];

      const onlineProbe = await executeReachabilityProbe(
        {
          assetId: targetAsset.id,
          assetTag: targetAsset.tag,
          probeType: 'tcp',
          host: '127.0.0.1',
          port: addr.port,
          timeoutMs: 1500,
        },
        { allowPrivateTargets: true }
      );

      expect(onlineProbe.reachable).toBe(true);
      expect(onlineProbe.status).toBe('online');
      expect(onlineProbe.latencyMs).toBeGreaterThanOrEqual(1);

      const applied = applyProbeResultsToWorkspace(seed, [onlineProbe]);
      const updated = applied.nextState.assets.find((a) => a.id === targetAsset.id)!;
      expect(updated.lastProbeResult?.reachable).toBe(true);
      expect(updated.latencyMs).toBe(onlineProbe.latencyMs);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('define protocolos de coleta adequados para Access Points, Impressoras, Endpoints e Monitores passivos', () => {
    const seed = createInitialSeedState();
    const ap = seed.assets.find((a) => a.type === 'access_point')!;
    const printer = seed.assets.find((a) => a.type === 'printer')!;
    const notebook = seed.assets.find((a) => a.type === 'notebook')!;
    const monitor = seed.assets.find((a) => a.type === 'monitor')!;

    const apCfg = buildDefaultMonitoringConfig(ap);
    expect(apCfg.protocol).toBe('snmp');
    expect(apCfg.enabled).toBe(true);

    const prtCfg = buildDefaultMonitoringConfig(printer);
    expect(prtCfg.protocol).toBe('snmp');
    expect(prtCfg.targetPort).toBe(9100);
    expect(prtCfg.enabled).toBe(true);

    const nbCfg = buildDefaultMonitoringConfig(notebook);
    expect(nbCfg.protocol).toBe('agent');
    expect(nbCfg.agentCollector).toBe('VerticeAgent');
    expect(nbCfg.enabled).toBe(true);

    const monCfg = buildDefaultMonitoringConfig(monitor);
    expect(monCfg.enabled).toBe(false);
  });
});
