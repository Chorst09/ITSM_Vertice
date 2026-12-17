import type {
  Asset,
  AssetMonitoringConfig,
  AssetMonitoringThresholds,
  MonitoringProtocol,
  ReachabilityProbeType,
} from '../types/itsm';

export type CollectorManifestFormat =
  | 'prometheus'
  | 'telegraf'
  | 'zabbix_snmp'
  | 'vertice_agent';

export const MONITORING_PROTOCOL_LABELS: Record<MonitoringProtocol, string> = {
  snmp: 'SNMP v2c / v3',
  prometheus_exporter: 'Prometheus Exporter',
  agent: 'Agente (Vértice / Zabbix / Telegraf)',
  icmp_tcp_http: 'Sonda Ativa TCP / HTTP',
};

export const PROBE_TYPE_LABELS: Record<ReachabilityProbeType, string> = {
  tcp: 'Handshake TCP',
  http: 'HTTP GET/HEAD',
  https: 'HTTPS TLS Check',
};

export const DEFAULT_THRESHOLDS: AssetMonitoringThresholds = {
  cpuWarningPct: 75,
  cpuCriticalPct: 90,
  memWarningPct: 80,
  memCriticalPct: 92,
  tempWarningC: 55,
  tempCriticalC: 70,
  latencyWarningMs: 120,
  latencyCriticalMs: 300,
  packetLossCriticalPct: 2,
};

function extractHostAndPort(asset: Asset): {
  host: string;
  port: number;
  probeType: ReachabilityProbeType;
  httpPath: string;
} {
  const raw = (asset.ipOrEndpoint || asset.hostname || '127.0.0.1').trim();
  const mgmt = (asset.managementUrl || '').trim();
  const host = raw.split('/')[0].split(':')[0].trim() || asset.hostname || '127.0.0.1';

  if (asset.type === 'printer') {
    return { host, port: 9100, probeType: 'tcp', httpPath: '/' };
  }

  if (mgmt.startsWith('https://')) {
    try {
      const parsed = new URL(mgmt);
      return {
        host: raw.split('/')[0] || parsed.hostname,
        port: parsed.port ? Number(parsed.port) : 443,
        probeType: 'https',
        httpPath: parsed.pathname || '/',
      };
    } catch {
      // ignore invalid URL
    }
  }

  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    try {
      const parsed = new URL(raw);
      return {
        host: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80,
        probeType: parsed.protocol === 'https:' ? 'https' : 'http',
        httpPath: parsed.pathname || '/',
      };
    } catch {
      // ignore invalid URL
    }
  }

  if (asset.type === 'database') {
    return { host, port: 5432, probeType: 'tcp', httpPath: '/metrics' };
  }
  if (asset.type === 'firewall') {
    return { host, port: 8443, probeType: 'tcp', httpPath: '/health' };
  }
  if (asset.type === 'switch' || asset.type === 'network') {
    return { host, port: 22, probeType: 'tcp', httpPath: '/' };
  }
  if (asset.type === 'access_point') {
    return { host, port: 443, probeType: 'https', httpPath: '/' };
  }
  if (asset.type === 'monitor') {
    return { host: asset.hostname || host, port: 9100, probeType: 'tcp', httpPath: '/' };
  }
  if (asset.type === 'software' || asset.type === 'cloud') {
    return { host, port: 443, probeType: 'https', httpPath: '/' };
  }
  return { host, port: 9100, probeType: 'tcp', httpPath: '/metrics' };
}

export function buildDefaultMonitoringConfig(asset: Asset): AssetMonitoringConfig {
  const { host, port, probeType, httpPath } = extractHostAndPort(asset);

  let protocol: MonitoringProtocol = 'agent';
  let exporterPath = '/metrics';
  let agentCollector: AssetMonitoringConfig['agentCollector'] = 'VerticeAgent';

  if (
    asset.type === 'switch' ||
    asset.type === 'firewall' ||
    asset.type === 'network' ||
    asset.type === 'storage' ||
    asset.type === 'access_point' ||
    asset.type === 'printer'
  ) {
    protocol = 'snmp';
  } else if (asset.type === 'database' || asset.type === 'cloud') {
    protocol = 'prometheus_exporter';
    exporterPath = asset.type === 'database' ? '/metrics' : '/healthz';
  } else if (asset.type === 'software') {
    protocol = 'icmp_tcp_http';
  } else {
    protocol = 'agent';
    agentCollector = asset.telemetrySource === 'Zabbix' ? 'ZabbixAgent2' : 'VerticeAgent';
  }

  const isTier1 = asset.criticality === 'tier1';
  const isPassiveMonitor = asset.type === 'monitor';

  return {
    enabled: asset.status !== 'decommissioned' && !isPassiveMonitor,
    protocol,
    probeType,
    targetHost: host,
    targetPort: port,
    httpPath,
    intervalSeconds: isTier1 ? 30 : 60,
    snmpVersion: 'v3',
    snmpCommunityOrUser:
      protocol === 'snmp'
        ? asset.type === 'printer'
          ? 'public_print_ro'
          : 'vertice_ro_v3'
        : undefined,
    exporterPath,
    agentCollector,
    tlsVerify: true,
    thresholds: {
      ...DEFAULT_THRESHOLDS,
      cpuWarningPct: isTier1 ? 72 : 80,
      cpuCriticalPct: isTier1 ? 88 : 94,
      latencyWarningMs: isTier1 ? 80 : 150,
      latencyCriticalMs: isTier1 ? 220 : 380,
    },
  };
}

export interface AssetHealthEvaluation {
  level: 'nominal' | 'warning' | 'critical' | 'unreachable';
  breaches: string[];
}

export function evaluateAssetHealth(asset: Asset): AssetHealthEvaluation {
  const cfg = asset.monitoringConfig ?? buildDefaultMonitoringConfig(asset);
  const t = cfg.thresholds;
  const breaches: string[] = [];
  let level: AssetHealthEvaluation['level'] = 'nominal';

  const elevate = (next: AssetHealthEvaluation['level']) => {
    const rank = { nominal: 0, warning: 1, critical: 2, unreachable: 3 };
    if (rank[next] > rank[level]) level = next;
  };

  if (asset.lastProbeResult && !asset.lastProbeResult.reachable) {
    breaches.push(
      `Sonda ${asset.lastProbeResult.probeType.toUpperCase()} inacessível (${asset.lastProbeResult.errorCode || 'TIMEOUT'})`
    );
    elevate('unreachable');
  }

  if (asset.status === 'incident') {
    breaches.push('Ativo marcado em incidente ativo no CMDB');
    elevate('critical');
  }

  const cpu = asset.cpuPct ?? 0;
  if (cpu >= t.cpuCriticalPct) {
    breaches.push(`CPU crítica (${cpu}% >= ${t.cpuCriticalPct}%)`);
    elevate('critical');
  } else if (cpu >= t.cpuWarningPct) {
    breaches.push(`CPU elevada (${cpu}% >= ${t.cpuWarningPct}%)`);
    elevate('warning');
  }

  const mem = asset.memoryPct ?? 0;
  if (mem >= t.memCriticalPct) {
    breaches.push(`Memória crítica (${mem}% >= ${t.memCriticalPct}%)`);
    elevate('critical');
  } else if (mem >= t.memWarningPct) {
    breaches.push(`Memória elevada (${mem}% >= ${t.memWarningPct}%)`);
    elevate('warning');
  }

  const temp = asset.tempC ?? 0;
  if (temp >= t.tempCriticalC) {
    breaches.push(`Temperatura crítica (${temp}°C >= ${t.tempCriticalC}°C)`);
    elevate('critical');
  } else if (temp >= t.tempWarningC) {
    breaches.push(`Temperatura elevada (${temp}°C >= ${t.tempWarningC}°C)`);
    elevate('warning');
  }

  const latency = asset.lastProbeResult?.reachable
    ? asset.lastProbeResult.latencyMs
    : asset.latencyMs ?? 0;
  if (latency >= t.latencyCriticalMs) {
    breaches.push(`Latência crítica (${latency} ms >= ${t.latencyCriticalMs} ms)`);
    elevate('critical');
  } else if (latency >= t.latencyWarningMs) {
    breaches.push(`Latência elevada (${latency} ms >= ${t.latencyWarningMs} ms)`);
    elevate('warning');
  }

  const loss = asset.packetLossPct ?? 0;
  if (loss >= t.packetLossCriticalPct) {
    breaches.push(`Perda de pacotes (${loss}% >= ${t.packetLossCriticalPct}%)`);
    elevate('critical');
  }

  return { level, breaches };
}

export function generateCollectorManifest(
  asset: Asset,
  format: CollectorManifestFormat
): { fileName: string; language: 'yaml' | 'toml' | 'json'; content: string } {
  const cfg = asset.monitoringConfig ?? buildDefaultMonitoringConfig(asset);
  const safeTag = asset.tag.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  const target = `${cfg.targetHost}:${cfg.targetPort}`;
  const t = cfg.thresholds;

  if (format === 'prometheus') {
    const jobName = `vertice_${safeTag.replace(/-/g, '_')}`;
    const exporterSection =
      cfg.protocol === 'snmp'
        ? `  - job_name: '${jobName}_snmp'
    scrape_interval: ${cfg.intervalSeconds}s
    metrics_path: /snmp
    params:
      module: [if_mib]
      auth: [${cfg.snmpVersion || 'v3'}_${cfg.snmpCommunityOrUser || 'vertice_ro_v3'}]
    static_configs:
      - targets: ['${cfg.targetHost}']
        labels:
          asset_id: '${asset.id}'
          asset_tag: '${asset.tag}'
          criticality: '${asset.criticality}'
    relabel_configs:
      - source_labels: [__address__]
        target_label: __param_target
      - target_label: __address__
        replacement: snmp-exporter.vertice.internal:9116`
        : cfg.protocol === 'icmp_tcp_http'
          ? `  - job_name: '${jobName}_blackbox'
    scrape_interval: ${cfg.intervalSeconds}s
    metrics_path: /probe
    params:
      module: [${cfg.probeType === 'https' ? 'http_2xx' : cfg.probeType === 'http' ? 'http_2xx' : 'tcp_connect'}]
    static_configs:
      - targets: ['${cfg.probeType === 'tcp' ? target : `${cfg.probeType}://${target}${cfg.httpPath || '/'}`}']
        labels:
          asset_id: '${asset.id}'
          asset_tag: '${asset.tag}'
          criticality: '${asset.criticality}'
    relabel_configs:
      - source_labels: [__address__]
        target_label: __param_target
      - target_label: __address__
        replacement: blackbox-exporter.vertice.internal:9115`
          : `  - job_name: '${jobName}'
    scrape_interval: ${cfg.intervalSeconds}s
    scheme: ${cfg.probeType === 'https' ? 'https' : 'http'}
    metrics_path: '${cfg.exporterPath || '/metrics'}'
    tls_config:
      insecure_skip_verify: ${cfg.tlsVerify === false ? 'true' : 'false'}
    static_configs:
      - targets: ['${target}']
        labels:
          asset_id: '${asset.id}'
          asset_tag: '${asset.tag}'
          hostname: '${asset.hostname || cfg.targetHost}'
          criticality: '${asset.criticality}'`;

    const content = `# Vértice ITSM · Manifesto Prometheus & Alertmanager
# Ativo: ${asset.tag} (${asset.name})
global:
  scrape_interval: ${cfg.intervalSeconds}s
  evaluation_interval: ${cfg.intervalSeconds}s

scrape_configs:
${exporterSection}

# Regras de Threshold sincronizadas com CMDB
groups:
  - name: vertice_${safeTag}_alerts
    rules:
      - alert: ${asset.tag.replace(/[^A-Za-z0-9]/g, '')}CpuCritical
        expr: avg(rate(node_cpu_seconds_total{asset_tag="${asset.tag}",mode!="idle"}[2m])) * 100 > ${t.cpuCriticalPct}
        for: 2m
        labels:
          severity: critical
          asset_tag: "${asset.tag}"
        annotations:
          summary: "CPU acima de ${t.cpuCriticalPct}% em ${asset.tag}"
      - alert: ${asset.tag.replace(/[^A-Za-z0-9]/g, '')}LatencyCritical
        expr: probe_duration_seconds{asset_tag="${asset.tag}"} * 1000 > ${t.latencyCriticalMs}
        for: 1m
        labels:
          severity: critical
          asset_tag: "${asset.tag}"
      - alert: ${asset.tag.replace(/[^A-Za-z0-9]/g, '')}TargetDown
        expr: up{asset_tag="${asset.tag}"} == 0
        for: 1m
        labels:
          severity: critical
          asset_tag: "${asset.tag}"`;

    return {
      fileName: `prometheus-${safeTag}.yml`,
      language: 'yaml',
      content,
    };
  }

  if (format === 'telegraf') {
    const inputBlock =
      cfg.protocol === 'snmp'
        ? `[[inputs.snmp]]
  agents = ["udp://${cfg.targetHost}:161"]
  version = ${cfg.snmpVersion === 'v2c' ? 2 : 3}
  ${cfg.snmpVersion === 'v2c' ? `community = "${cfg.snmpCommunityOrUser || 'public'}"` : `sec_name = "${cfg.snmpCommunityOrUser || 'vertice_ro_v3'}"\n  sec_level = "authPriv"`}
  interval = "${cfg.intervalSeconds}s"
  name = "snmp_${safeTag}"`
        : cfg.probeType === 'tcp'
          ? `[[inputs.net_response]]
  protocol = "tcp"
  address = "${target}"
  timeout = "4s"
  interval = "${cfg.intervalSeconds}s"`
          : `[[inputs.http_response]]
  urls = ["${cfg.probeType}://${target}${cfg.httpPath || '/'}"]
  response_timeout = "5s"
  method = "GET"
  insecure_skip_verify = ${cfg.tlsVerify === false ? 'true' : 'false'}
  interval = "${cfg.intervalSeconds}s"`;

    const content = `# Vértice ITSM · Telegraf Collector Config
# Ativo: ${asset.tag} · ${asset.name}
[global_tags]
  asset_id = "${asset.id}"
  asset_tag = "${asset.tag}"
  criticality = "${asset.criticality}"

[agent]
  interval = "${cfg.intervalSeconds}s"
  flush_interval = "10s"

${inputBlock}

[[outputs.http]]
  url = "https://itsm.vertice.internal/api/monitoring/ingest"
  data_format = "json"
  [outputs.http.headers]
    Content-Type = "application/json"
    # Thresholds: CPU Warn ${t.cpuWarningPct}% / Crit ${t.cpuCriticalPct}% | Temp Crit ${t.tempCriticalC}C`;

    return {
      fileName: `telegraf-${safeTag}.conf`,
      language: 'toml',
      content,
    };
  }

  if (format === 'zabbix_snmp') {
    const content = `zabbix_export:
  version: '7.0'
  hosts:
    - host: '${asset.tag}'
      name: '${asset.name}'
      groups:
        - name: 'Vertice/${asset.type.toUpperCase()}'
      interfaces:
        - interface_ref: if1
          type: ${cfg.protocol === 'snmp' ? 'SNMP' : 'AGENT'}
          ip: '${cfg.targetHost}'
          port: '${cfg.protocol === 'snmp' ? '161' : String(cfg.targetPort)}'
          ${
            cfg.protocol === 'snmp'
              ? `details:\n            version: ${cfg.snmpVersion === 'v2c' ? 'SNMPV2' : 'SNMPV3'}\n            ${cfg.snmpVersion === 'v2c' ? `community: '${cfg.snmpCommunityOrUser || 'public'}'` : `securityname: '${cfg.snmpCommunityOrUser || 'vertice_ro_v3'}'`}`
              : ''
          }
      macros:
        - macro: '{$CPU.WARN}'
          value: '${t.cpuWarningPct}'
        - macro: '{$CPU.CRIT}'
          value: '${t.cpuCriticalPct}'
        - macro: '{$MEM.CRIT}'
          value: '${t.memCriticalPct}'
        - macro: '{$TEMP.CRIT}'
          value: '${t.tempCriticalC}'
        - macro: '{$LATENCY.CRIT.MS}'
          value: '${t.latencyCriticalMs}'
      tags:
        - tag: asset_id
          value: '${asset.id}'
        - tag: criticality
          value: '${asset.criticality}'`;

    return {
      fileName: `zabbix-host-${safeTag}.yaml`,
      language: 'yaml',
      content,
    };
  }

  const jsonManifest = {
    schema: 'vertice-itom-collector/v1',
    assetId: asset.id,
    assetTag: asset.tag,
    assetName: asset.name,
    criticality: asset.criticality,
    collector: {
      enabled: cfg.enabled,
      protocol: cfg.protocol,
      agentCollector: cfg.agentCollector || 'VerticeAgent',
      intervalSeconds: cfg.intervalSeconds,
    },
    reachabilityProbe: {
      type: cfg.probeType,
      targetHost: cfg.targetHost,
      targetPort: cfg.targetPort,
      httpPath: cfg.probeType === 'tcp' ? undefined : cfg.httpPath || '/',
      tlsVerify: cfg.tlsVerify !== false,
    },
    thresholds: cfg.thresholds,
    ingestEndpoint: '/api/monitoring/ingest',
  };

  return {
    fileName: `vertice-agent-${safeTag}.json`,
    language: 'json',
    content: JSON.stringify(jsonManifest, null, 2),
  };
}
