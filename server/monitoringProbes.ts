import dns from 'node:dns';
import net from 'node:net';
import { performance } from 'node:perf_hooks';
import type {
  Asset,
  ItsmWorkspaceState,
  MonitoringEvent,
  ReachabilityProbeResult,
  ReachabilityProbeType,
} from '../src/types/itsm.ts';
import { buildDefaultMonitoringConfig } from '../src/utils/monitoring.ts';
import { ingestMonitoringAlertInState } from './domainActions.ts';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
  '100.100.100.200',
]);

const VALID_HOST_REGEX = /^[a-zA-Z0-9.-]+$/;

export interface ProbeRequestInput {
  assetId?: string;
  assetTag?: string;
  probeType: ReachabilityProbeType;
  host: string;
  port: number;
  httpPath?: string;
  timeoutMs?: number;
  latencyWarningMs?: number;
}

export interface ProbeSecurityOptions {
  allowPrivateTargets?: boolean;
}

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = (num << 8) | octet;
  }
  return num >>> 0;
}

function inCidr4(ipInt: number, baseStr: string, prefixLen: number): boolean {
  const baseInt = parseIpv4ToInt(baseStr);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const clean = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!clean) return true;

  if (net.isIPv4(clean)) {
    const ipInt = parseIpv4ToInt(clean);
    if (ipInt === null) return true;
    return (
      inCidr4(ipInt, '0.0.0.0', 8) || // "This" network
      inCidr4(ipInt, '10.0.0.0', 8) || // RFC 1918 private
      inCidr4(ipInt, '100.64.0.0', 10) || // CGNAT / Alibaba metadata
      inCidr4(ipInt, '127.0.0.0', 8) || // Loopback
      inCidr4(ipInt, '169.254.0.0', 16) || // Link-local / cloud metadata
      inCidr4(ipInt, '172.16.0.0', 12) || // RFC 1918 private
      inCidr4(ipInt, '192.0.0.0', 24) || // IETF protocol assignments
      inCidr4(ipInt, '192.0.2.0', 24) || // TEST-NET-1
      inCidr4(ipInt, '192.168.0.0', 16) || // RFC 1918 private
      inCidr4(ipInt, '198.18.0.0', 15) || // Benchmark testing
      inCidr4(ipInt, '224.0.0.0', 4) || // Multicast
      inCidr4(ipInt, '240.0.0.0', 4) // Reserved / broadcast
    );
  }

  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice(7);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIp(ipv4);
        }
      }
      return true;
    }
    const firstHex = clean.split(':')[0] || '';
    const firstWord = parseInt(firstHex.padStart(4, '0'), 16);
    if (Number.isNaN(firstWord)) return true;
    if ((firstWord & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique Local
    if ((firstWord & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-Local
    if ((firstWord & 0xff00) === 0xff00) return true; // ff00::/8 Multicast
    return false;
  }

  return true;
}

export function isBlockedTargetHost(
  host: string,
  options?: ProbeSecurityOptions
): boolean {
  if (options?.allowPrivateTargets) return false;
  const lower = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    BLOCKED_HOSTNAMES.has(lower) ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIP(lower) !== 0) {
    return isPrivateOrReservedIp(lower);
  }
  return false;
}

export function sanitizeProbeInput(
  raw: Partial<ProbeRequestInput>,
  options?: ProbeSecurityOptions
): {
  ok: boolean;
  error?: string;
  normalized?: ProbeRequestInput;
} {
  const probeType: ReachabilityProbeType =
    raw.probeType === 'http' || raw.probeType === 'https' || raw.probeType === 'tcp'
      ? raw.probeType
      : 'tcp';

  let host = typeof raw.host === 'string' ? raw.host.trim() : '';
  // Strip scheme or CIDR if user pasted from IP/endpoint field
  if (host.startsWith('http://') || host.startsWith('https://')) {
    try {
      const parsed = new URL(host);
      if (parsed.username || parsed.password) {
        return { ok: false, error: 'Credenciais embutidas na URL não são permitidas.' };
      }
      host = parsed.hostname;
    } catch {
      return { ok: false, error: 'Hostname ou URL de destino inválida.' };
    }
  }
  if (host.includes('@')) {
    return { ok: false, error: 'Formato de host inválido.' };
  }
  host = host.replace(/^\[|\]$/g, '').split('/')[0].trim();
  const isIpV6Literal = net.isIPv6(host);
  if (!isIpV6Literal) {
    host = host.split(':')[0].trim();
  }

  if (
    !host ||
    host.length > 253 ||
    (!isIpV6Literal && !VALID_HOST_REGEX.test(host))
  ) {
    return {
      ok: false,
      error: 'Informe um endereço IP ou hostname válido (sem espaços ou caracteres especiais).',
    };
  }

  if (isBlockedTargetHost(host, options)) {
    return {
      ok: false,
      error:
        'Endereços loopback, privados (RFC1918), link-local ou de metadados em nuvem são bloqueados pela política anti-SSRF.',
    };
  }

  const defaultPort = probeType === 'https' ? 443 : probeType === 'http' ? 80 : 443;
  const port = Number.isFinite(Number(raw.port)) ? Math.trunc(Number(raw.port)) : defaultPort;
  if (port < 1 || port > 65535) {
    return { ok: false, error: 'Porta TCP/HTTP deve estar entre 1 e 65535.' };
  }

  const rawPath = typeof raw.httpPath === 'string' ? raw.httpPath.trim() : '/';
  const httpPath = rawPath.startsWith('/') ? rawPath.slice(0, 256) : `/${rawPath.slice(0, 255)}`;
  if (/[\r\n]/.test(httpPath)) {
    return { ok: false, error: 'Caminho HTTP inválido.' };
  }

  const rawTimeout = Number(raw.timeoutMs ?? 2500);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(8000, Math.max(400, Math.trunc(rawTimeout)))
    : 2500;

  const latencyWarningMs =
    typeof raw.latencyWarningMs === 'number' && raw.latencyWarningMs > 0
      ? raw.latencyWarningMs
      : 150;

  return {
    ok: true,
    normalized: {
      assetId: typeof raw.assetId === 'string' ? raw.assetId.trim() : undefined,
      assetTag: typeof raw.assetTag === 'string' ? raw.assetTag.trim() : undefined,
      probeType,
      host,
      port,
      httpPath,
      timeoutMs,
      latencyWarningMs,
    },
  };
}

async function resolveVerifiedTargetAddress(
  host: string,
  options?: ProbeSecurityOptions
): Promise<{ ok: true; address: string; family: 4 | 6 } | { ok: false; code: string; error: string }> {
  if (isBlockedTargetHost(host, options)) {
    return {
      ok: false,
      code: 'ERR_SSRF_BLOCKED',
      error: 'Destino bloqueado pela política de segurança de rede (anti-SSRF).',
    };
  }

  const ipFamily = net.isIP(host);
  if (ipFamily === 4 || ipFamily === 6) {
    if (!options?.allowPrivateTargets && isPrivateOrReservedIp(host)) {
      return {
        ok: false,
        code: 'ERR_SSRF_BLOCKED',
        error: 'IP privado, loopback ou reservado não permitido para sondagem.',
      };
    }
    return { ok: true, address: host, family: ipFamily };
  }

  try {
    const records = await dns.promises.lookup(host, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      return {
        ok: false,
        code: 'ENOTFOUND',
        error: `Falha de resolução DNS para ${host}.`,
      };
    }
    if (!options?.allowPrivateTargets) {
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          return {
            ok: false,
            code: 'ERR_SSRF_BLOCKED',
            error: `Resolução DNS de ${host} aponta para endereço interno/reservado bloqueado.`,
          };
        }
      }
    }
    const chosen = records[0];
    return {
      ok: true,
      address: chosen.address,
      family: chosen.family === 6 ? 6 : 4,
    };
  } catch {
    return {
      ok: false,
      code: 'ENOTFOUND',
      error: `Falha de resolução DNS para ${host}.`,
    };
  }
}

function runTcpSocketProbe(
  displayHost: string,
  resolvedIp: string,
  family: 4 | 6,
  port: number,
  timeoutMs: number,
  latencyWarningMs: number
): Promise<Omit<ReachabilityProbeResult, 'id' | 'assetId' | 'assetTag' | 'checkedAt'>> {
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (
      result: Omit<ReachabilityProbeResult, 'id' | 'assetId' | 'assetTag' | 'checkedAt'>
    ) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);

    socket.once('connect', () => {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      finish({
        probeType: 'tcp',
        targetHost: displayHost,
        targetPort: port,
        reachable: true,
        status: latencyMs >= latencyWarningMs ? 'degraded' : 'online',
        latencyMs,
      });
    });

    socket.once('timeout', () => {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      finish({
        probeType: 'tcp',
        targetHost: displayHost,
        targetPort: port,
        reachable: false,
        status: 'unreachable',
        latencyMs,
        errorCode: 'ETIMEDOUT',
        errorMessage: `Timeout após ${timeoutMs} ms aguardando handshake TCP em ${displayHost}:${port}.`,
      });
    });

    socket.once('error', (err: NodeJS.ErrnoException) => {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const code = err.code || 'ERR_TCP_CONNECT';
      const detailMap: Record<string, string> = {
        ECONNREFUSED: `Conexão recusada na porta TCP ${port} de ${displayHost}.`,
        ENOTFOUND: `Falha de resolução DNS para ${displayHost}.`,
        EHOSTUNREACH: `Rota de rede inacessível até ${displayHost}.`,
        ENETUNREACH: `Rede de destino inalcançável a partir deste servidor.`,
        ETIMEDOUT: `Tempo limite esgotado ao conectar em ${displayHost}:${port}.`,
      };
      finish({
        probeType: 'tcp',
        targetHost: displayHost,
        targetPort: port,
        reachable: false,
        status: 'unreachable',
        latencyMs,
        errorCode: code,
        errorMessage: detailMap[code] || err.message || 'Falha de conexão TCP.',
      });
    });

    try {
      socket.connect({ host: resolvedIp, family, port });
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      finish({
        probeType: 'tcp',
        targetHost: displayHost,
        targetPort: port,
        reachable: false,
        status: 'unreachable',
        latencyMs,
        errorCode: 'ERR_CONNECT_INIT',
        errorMessage: err instanceof Error ? err.message : 'Erro ao iniciar socket TCP.',
      });
    }
  });
}

async function runHttpEndpointProbe(
  probeType: 'http' | 'https',
  host: string,
  port: number,
  httpPath: string,
  timeoutMs: number,
  latencyWarningMs: number,
  options?: ProbeSecurityOptions
): Promise<Omit<ReachabilityProbeResult, 'id' | 'assetId' | 'assetTag' | 'checkedAt'>> {
  const started = performance.now();
  const dnsCheck = await resolveVerifiedTargetAddress(host, options);
  if (!dnsCheck.ok) {
    return {
      probeType,
      targetHost: host,
      targetPort: port,
      httpPath,
      reachable: false,
      status: 'unreachable',
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      errorCode: dnsCheck.code,
      errorMessage: dnsCheck.error,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const omitPort =
    (probeType === 'http' && port === 80) || (probeType === 'https' && port === 443);
  const formattedHost = net.isIPv6(host) ? `[${host}]` : host;
  const url = `${probeType}://${formattedHost}${omitPort ? '' : `:${port}`}${httpPath}`;

  try {
    const resp = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Vertice-ITSM-Prober/1.0',
      },
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const degraded = resp.status >= 500 || latencyMs >= latencyWarningMs;
    return {
      probeType,
      targetHost: host,
      targetPort: port,
      httpPath,
      reachable: true,
      status: degraded ? 'degraded' : 'online',
      latencyMs,
      httpStatusCode: resp.status,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const anyErr = err as { name?: string; code?: string; cause?: { code?: string }; message?: string };
    const isAbort = anyErr?.name === 'AbortError';
    const errorCode = isAbort
      ? 'ETIMEDOUT'
      : anyErr?.cause?.code || anyErr?.code || 'ERR_HTTP_PROBE';
    return {
      probeType,
      targetHost: host,
      targetPort: port,
      httpPath,
      reachable: false,
      status: 'unreachable',
      latencyMs,
      errorCode,
      errorMessage: isAbort
        ? `Timeout HTTP(S) após ${timeoutMs} ms em ${url}.`
        : anyErr?.message || `Falha ao consultar ${url}.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function executeReachabilityProbe(
  input: ProbeRequestInput,
  options?: ProbeSecurityOptions
): Promise<ReachabilityProbeResult> {
  const checkedAt = new Date().toISOString();
  const id = `probe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const timeoutMs = input.timeoutMs ?? 2500;
  const latencyWarningMs = input.latencyWarningMs ?? 150;

  let outcome: Omit<ReachabilityProbeResult, 'id' | 'assetId' | 'assetTag' | 'checkedAt'>;
  if (input.probeType === 'tcp') {
    const dnsCheck = await resolveVerifiedTargetAddress(input.host, options);
    if (!dnsCheck.ok) {
      outcome = {
        probeType: 'tcp',
        targetHost: input.host,
        targetPort: input.port,
        reachable: false,
        status: 'unreachable',
        latencyMs: 1,
        errorCode: dnsCheck.code,
        errorMessage: dnsCheck.error,
      };
    } else {
      outcome = await runTcpSocketProbe(
        input.host,
        dnsCheck.address,
        dnsCheck.family,
        input.port,
        timeoutMs,
        latencyWarningMs
      );
    }
  } else {
    outcome = await runHttpEndpointProbe(
      input.probeType,
      input.host,
      input.port,
      input.httpPath || '/',
      timeoutMs,
      latencyWarningMs,
      options
    );
  }

  return {
    id,
    assetId: input.assetId || 'custom-target',
    assetTag: input.assetTag || `${input.host}:${input.port}`,
    checkedAt,
    ...outcome,
  };
}

export function applyProbeResultsToWorkspace(
  state: ItsmWorkspaceState,
  results: ReachabilityProbeResult[],
  options?: { autoCreateIncidentOnUnreachable?: boolean }
): {
  nextState: ItsmWorkspaceState;
  eventsAdded: MonitoringEvent[];
  incidentsCreated: string[];
} {
  let working = state;
  const eventsAdded: MonitoringEvent[] = [];
  const incidentsCreated: string[] = [];

  for (const probe of results) {
    const targetAsset = working.assets.find((a) => a.id === probe.assetId);
    if (!targetAsset) continue;

    if (!probe.reachable) {
      if (options?.autoCreateIncidentOnUnreachable) {
        const ingest = ingestMonitoringAlertInState(working, {
          source: 'Sonda TCP/HTTP',
          assetIdOrTag: targetAsset.id,
          metricName: `reachability_${probe.probeType}_${probe.targetPort}`,
          metricValue: `${probe.errorCode || 'UNREACHABLE'} (${probe.latencyMs} ms)`,
          severity: 'critical',
          message:
            probe.errorMessage ||
            `Sonda ${probe.probeType.toUpperCase()} em ${probe.targetHost}:${probe.targetPort} sem resposta.`,
          autoCreateIncident: true,
        });
        if (ingest.ok && ingest.nextState) {
          working = ingest.nextState;
          if (ingest.event) eventsAdded.push(ingest.event);
          if (ingest.createdTicket) {
            probe.triggeredIncidentCode = ingest.createdTicket.code;
            incidentsCreated.push(ingest.createdTicket.code);
          }
        }
      } else {
        const evt: MonitoringEvent = {
          id: `mon-probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          source: 'Sonda TCP/HTTP',
          assetId: targetAsset.id,
          assetTag: targetAsset.tag,
          metricName: `reachability_${probe.probeType}_${probe.targetPort}`,
          metricValue: `${probe.errorCode || 'UNREACHABLE'} (${probe.latencyMs} ms)`,
          severity: 'warning',
          message:
            probe.errorMessage ||
            `Sonda ${probe.probeType.toUpperCase()} em ${probe.targetHost}:${probe.targetPort} não alcançada.`,
          receivedAt: probe.checkedAt,
          linkedTicketId: null,
          blastRadiusCount: 0,
        };
        eventsAdded.push(evt);
        working = {
          ...working,
          monitoringEvents: [evt, ...working.monitoringEvents].slice(0, 60),
        };
      }
    }

    working = {
      ...working,
      assets: working.assets.map((a) =>
        a.id === targetAsset.id
          ? {
              ...a,
              latencyMs: probe.latencyMs,
              lastTelemetryAt: probe.checkedAt,
              telemetrySource: `Sonda ${probe.probeType.toUpperCase()}`,
              lastProbeResult: probe,
            }
          : a
      ),
    };
  }

  return {
    nextState: working,
    eventsAdded,
    incidentsCreated,
  };
}

export function buildAssetProbeInput(asset: Asset, timeoutMs = 2000): ProbeRequestInput {
  const cfg = asset.monitoringConfig ?? buildDefaultMonitoringConfig(asset);
  return {
    assetId: asset.id,
    assetTag: asset.tag,
    probeType: cfg.probeType,
    host: cfg.targetHost,
    port: cfg.targetPort,
    httpPath: cfg.httpPath || '/',
    timeoutMs,
    latencyWarningMs: cfg.thresholds.latencyWarningMs,
  };
}
