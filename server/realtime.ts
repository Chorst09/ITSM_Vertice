import crypto from 'node:crypto';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { UserProfile } from '../src/types/itsm.ts';

export interface PresenceViewer {
  clientId: string;
  userId: string;
  userName: string;
  userRole: string;
  ticketId: string;
  joinedAt: string;
}

interface ConnectedMeta {
  clientId: string;
  authenticated: boolean;
  userId: string;
  userName: string;
  userRole: string;
  role: UserProfile['role'];
  tenantClientId: string | null;
  ticketId: string | null;
}

export interface RealtimeAuthCallbacks {
  isAllowedOrigin: (origin: string | undefined, requestHost: string | undefined) => boolean;
  authenticateUpgrade: (req: http.IncomingMessage) => UserProfile | null;
  authenticateToken: (token: string) => UserProfile | null;
  canAccessTicket?: (userId: string, ticketId: string) => boolean;
  /** Usuários que enxergam todas as empresas (recebem o texto dos resumos). */
  unrestrictedUserIds?: () => Set<string>;
}

const AUTH_HANDSHAKE_TIMEOUT_MS = 5000;

export class RealtimeHub {
  private wss: WebSocketServer;
  private clients = new Map<WebSocket, ConnectedMeta>();
  private authCallbacks?: RealtimeAuthCallbacks;

  constructor(server: http.Server, authCallbacks?: RealtimeAuthCallbacks) {
    this.authCallbacks = authCallbacks;
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

    this.wss.on('connection', (ws, req) => {
      if (this.authCallbacks) {
        const origin = req.headers.origin;
        const host = req.headers.host;
        if (origin && !this.authCallbacks.isAllowedOrigin(origin, host)) {
          ws.close(1008, 'Origem não autorizada');
          return;
        }
      }

      const clientId = `ws-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const cookieUser = this.authCallbacks?.authenticateUpgrade(req) ?? null;

      const meta: ConnectedMeta = cookieUser
        ? {
            clientId,
            authenticated: true,
            userId: cookieUser.id,
            userName: cookieUser.name,
            userRole: cookieUser.jobTitle,
            role: cookieUser.role,
            tenantClientId: cookieUser.clientId ?? null,
            ticketId: null,
          }
        : {
            clientId,
            authenticated: !this.authCallbacks,
            userId: 'pending',
            userName: 'Pendente',
            userRole: 'requester',
            role: 'requester',
            tenantClientId: null,
            ticketId: null,
          };

      this.clients.set(ws, meta);

      let authTimer: ReturnType<typeof setTimeout> | null = null;
      if (meta.authenticated) {
        this.sendConnectedSnapshot(ws, clientId);
      } else {
        authTimer = setTimeout(() => {
          const current = this.clients.get(ws);
          if (current && !current.authenticated) {
            ws.close(4001, 'Sessão WebSocket não autenticada');
          }
        }, AUTH_HANDSHAKE_TIMEOUT_MS);
      }

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            token?: string;
            ticketId?: string | null;
          };

          const current = this.clients.get(ws);
          if (!current) return;

          if (msg.type === 'auth' && typeof msg.token === 'string' && this.authCallbacks) {
            const verifiedUser = this.authCallbacks.authenticateToken(msg.token);
            if (!verifiedUser) {
              ws.close(4001, 'Token de sessão WebSocket inválido');
              return;
            }
            if (authTimer) {
              clearTimeout(authTimer);
              authTimer = null;
            }
            current.authenticated = true;
            current.userId = verifiedUser.id;
            current.userName = verifiedUser.name;
            current.userRole = verifiedUser.jobTitle;
            current.role = verifiedUser.role;
            current.tenantClientId = verifiedUser.clientId ?? null;
            this.sendConnectedSnapshot(ws, current.clientId);
            this.broadcastPresence();
            return;
          }

          if (!current.authenticated) {
            return;
          }

          if (msg.type === 'presence:join') {
            const cleanTicketId = msg.ticketId
              ? String(msg.ticketId).trim().slice(0, 80)
              : null;
            if (
              cleanTicketId &&
              this.authCallbacks?.canAccessTicket &&
              !this.authCallbacks.canAccessTicket(current.userId, cleanTicketId)
            ) {
              return;
            }
            current.ticketId = cleanTicketId;
            this.broadcastPresence();
          } else if (msg.type === 'presence:leave') {
            current.ticketId = null;
            this.broadcastPresence();
          }
        } catch {
          // Ignore malformed WS payloads
        }
      });

      ws.on('close', () => {
        if (authTimer) {
          clearTimeout(authTimer);
          authTimer = null;
        }
        const prev = this.clients.get(ws);
        this.clients.delete(ws);
        if (prev?.authenticated) {
          this.broadcastPresence();
        }
      });
    });
  }

  private sendConnectedSnapshot(ws: WebSocket, clientId: string): void {
    this.sendJson(ws, {
      type: 'connected',
      clientId,
      presenceByTicket: this.getPresenceSnapshot(),
    });
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  public getPresenceSnapshotForUser(userId?: string): Record<string, PresenceViewer[]> {
    const map: Record<string, PresenceViewer[]> = {};
    const nowIso = new Date().toISOString();
    for (const meta of this.clients.values()) {
      if (!meta.authenticated || !meta.ticketId) continue;
      if (
        userId &&
        this.authCallbacks?.canAccessTicket &&
        !this.authCallbacks.canAccessTicket(userId, meta.ticketId)
      ) {
        continue;
      }
      if (!map[meta.ticketId]) map[meta.ticketId] = [];
      if (!map[meta.ticketId].some((v) => v.userId === meta.userId)) {
        map[meta.ticketId].push({
          clientId: meta.clientId,
          userId: meta.userId,
          userName: meta.userName,
          userRole: meta.userRole,
          ticketId: meta.ticketId,
          joinedAt: nowIso,
        });
      }
    }
    return map;
  }

  public getPresenceSnapshot(): Record<string, PresenceViewer[]> {
    return this.getPresenceSnapshotForUser();
  }

  public getConnectedClientsCount(): number {
    let count = 0;
    for (const meta of this.clients.values()) {
      if (meta.authenticated) count += 1;
    }
    return count;
  }

  public broadcastPresence(): void {
    const count = this.getConnectedClientsCount();
    for (const [ws, meta] of this.clients.entries()) {
      if (!meta.authenticated || ws.readyState !== WebSocket.OPEN) continue;
      this.sendJson(ws, {
        type: 'presence:update',
        presenceByTicket: this.getPresenceSnapshotForUser(meta.userId),
        connectedCount: count,
      });
    }
  }

  public broadcast(payload: Record<string, unknown>): void {
    const serialized = JSON.stringify(payload);
    // O resumo pode citar chamados de outras empresas: quem tem acesso
    // restrito recebe o aviso sem o texto e recarrega só o que pode ver.
    const unrestricted = this.authCallbacks?.unrestrictedUserIds?.() ?? null;
    let redacted: string | null = null;
    for (const [ws, meta] of this.clients.entries()) {
      if (!meta.authenticated || ws.readyState !== WebSocket.OPEN) continue;
      if (unrestricted && !unrestricted.has(meta.userId) && 'summary' in payload) {
        if (redacted === null) {
          const { summary: _omit, ...rest } = payload;
          redacted = JSON.stringify(rest);
        }
        ws.send(redacted);
      } else {
        ws.send(serialized);
      }
    }
  }
}
