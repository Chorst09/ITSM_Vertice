import crypto from 'node:crypto';
import type http from 'node:http';
import type { CookieOptions, Request, Response } from 'express';
import type { ItsmWorkspaceState, UserProfile } from '../src/types/itsm.ts';

export const APP_SESSION_COOKIE = 'vertice_app_session';
const SESSION_SECRET =
  process.env['SESSION_SECRET'] || crypto.randomBytes(32).toString('hex');
const MAX_APP_SESSIONS = 5000;

export interface AppAuthSession {
  sessionId: string;
  userId: string;
  authMethod: 'session' | 'sso_microsoft' | 'portal_switch';
  issuedAt: string;
  expiresAt: number;
}

const sessionStore = new Map<string, AppAuthSession>();

function signToken(sessionId: string): string {
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(sessionId)
    .digest('hex');
  return `${sessionId}.${sig}`;
}

function verifySignedToken(raw: string | undefined): string | null {
  if (!raw || !raw.includes('.')) return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [sid, sig] = parts;
  if (!sid || !sig) return null;
  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(sid)
    .digest('hex');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return sid;
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [key, entry] of sessionStore.entries()) {
    if (entry.expiresAt <= now) {
      sessionStore.delete(key);
    }
  }
  while (sessionStore.size >= MAX_APP_SESSIONS) {
    const oldestKey = sessionStore.keys().next().value;
    if (!oldestKey) break;
    sessionStore.delete(oldestKey);
  }
}

export function createAppSession(
  userId: string,
  authMethod: AppAuthSession['authMethod'] = 'session'
): { cookieValue: string; session: AppAuthSession } {
  pruneExpiredSessions();
  const sessionId = crypto.randomBytes(24).toString('hex');
  const session: AppAuthSession = {
    sessionId,
    userId,
    authMethod,
    issuedAt: new Date().toISOString(),
    expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  sessionStore.set(sessionId, session);
  return {
    cookieValue: signToken(sessionId),
    session,
  };
}

export function resolveSessionByRawToken(
  rawToken: string | undefined
): AppAuthSession | null {
  const sid = verifySignedToken(rawToken);
  if (!sid) return null;
  const found = sessionStore.get(sid);
  if (!found) return null;
  if (found.expiresAt <= Date.now()) {
    sessionStore.delete(sid);
    return null;
  }
  return found;
}

export function parseCookieHeader(
  cookieHeader: string | undefined
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function resolveAppSessionFromUpgradeReq(
  req: http.IncomingMessage
): AppAuthSession | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  return resolveSessionByRawToken(cookies[APP_SESSION_COOKIE]);
}

export function resolveAppSession(req: Request): AppAuthSession | null {
  const cookieRaw = req.cookies?.[APP_SESSION_COOKIE] as string | undefined;
  const authHeader = req.headers.authorization;
  const bearerRaw =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;

  return resolveSessionByRawToken(bearerRaw || cookieRaw);
}

export function revokeUserSessions(
  userId: string,
  exceptSessionId?: string
): void {
  for (const [sid, session] of sessionStore.entries()) {
    if (session.userId === userId && sid !== exceptSessionId) {
      sessionStore.delete(sid);
    }
  }
}

export function destroyAppSession(req: Request): void {
  const cookieRaw = req.cookies?.[APP_SESSION_COOKIE] as string | undefined;
  const authHeader = req.headers.authorization;
  const bearerRaw =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;

  for (const raw of [cookieRaw, bearerRaw]) {
    const sid = verifySignedToken(raw);
    if (sid) sessionStore.delete(sid);
  }
}

export function getAuthenticatedUser(
  req: Request,
  state: ItsmWorkspaceState
): { user: UserProfile | null; session: AppAuthSession | null } {
  const session = resolveAppSession(req);
  if (session) {
    const matched = state.users.find((u) => u.id === session.userId);
    if (matched) return { user: matched, session };
  }
  return { user: null, session: null };
}

export function requireAuthenticatedUser(
  req: Request,
  res: Response,
  state: ItsmWorkspaceState
): { user: UserProfile; session: AppAuthSession } | null {
  const { user, session } = getAuthenticatedUser(req, state);
  if (!user || !session) {
    res.status(401).json({
      error: 'Sessão não autenticada. Faça login para continuar.',
    });
    return null;
  }
  return { user, session };
}

export function setAppSessionCookie(res: Response, cookieValue: string): void {
  res.cookie(APP_SESSION_COOKIE, cookieValue, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  } as CookieOptions);
}

export function clearAppSessionCookie(res: Response): void {
  res.clearCookie(APP_SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  } as CookieOptions);
}

export function assertRole(
  user: UserProfile,
  allowedRoles: Array<UserProfile['role']>
): { ok: true } | { ok: false; error: string } {
  if (!allowedRoles.includes(user.role)) {
    return {
      ok: false,
      error: `Acesso negado para o perfil "${user.role}". Requer nível: ${allowedRoles.join(' ou ')}.`,
    };
  }
  return { ok: true };
}
