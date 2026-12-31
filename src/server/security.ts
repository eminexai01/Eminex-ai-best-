import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { findUserById, loadDb, reconcileSubscriptionLifecycle, saveDb, type StoredUser } from './store.ts';

function getSessionSecret(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  const db = loadDb();
  if (!db.adminConfig.sessionSecretKey) {
    db.adminConfig.sessionSecretKey = crypto.randomBytes(32).toString('hex');
    saveDb(db, true);
  }
  return Buffer.from(db.adminConfig.sessionSecretKey, 'hex');
}

export const SESSION_COOKIE_NAME = 'eminex_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 90; // 90 days max token age
export const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes inactivity auto-logout

const sessionActivityMap = new Map<string, number>();

function getSessionKey(jti: string | undefined, token: string): string {
  return jti && jti.trim() ? jti : hashToken(token);
}

export function evictSessionActivity(token: string): void {
  const verified = verifySessionToken(token);
  const key = getSessionKey(verified?.jti, token);
  sessionActivityMap.delete(key);
}

export function setSessionLastActivityForTest(token: string, timestampMs: number): void {
  const verified = verifySessionToken(token);
  const key = getSessionKey(verified?.jti, token);
  sessionActivityMap.set(key, timestampMs);
}

export interface AuthenticatedRequest extends Request {
  user?: StoredUser;
  authViaCookie?: boolean;
}

export function maskEmailForLog(email: string): string {
  const clean = email.trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 1) return '***';
  return `${clean.slice(0, 2)}***${clean.slice(at)}`;
}

export function logAuthDiag(event: string, meta?: Record<string, unknown>): void {
  if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'test') return;
  // Strictly exclude secrets/passwords/tokens from diagnostic output
  const safeMeta = meta ? { ...meta } : {};
  delete (safeMeta as any).password;
  delete (safeMeta as any).token;
  delete (safeMeta as any).passwordHash;
  console.info(`[${event}]`, safeMeta);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (keyBuf.length !== 64) return false;
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function createSessionToken(userId: string): string {
  const now = Date.now();
  const jti = crypto.randomBytes(8).toString('hex');
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      iat: now,
      exp: now + SESSION_TTL_MS,
      jti,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  sessionActivityMap.set(jti, now);
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string
): { sub: string; exp: number; iat: number; jti?: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
      iat?: number;
      jti?: string;
    };
    if (!decoded.sub || !decoded.exp || decoded.exp < Date.now()) return null;
    return { sub: decoded.sub, exp: decoded.exp, iat: decoded.iat ?? 0, jti: decoded.jti };
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure || process.env.NODE_ENV === 'production') return true;
  const fwdProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (fwdProto === 'https') return true;
  const origin = String(req.headers.origin || '');
  if (origin.startsWith('https://')) return true;
  const appUrl = process.env.APP_URL?.trim() || '';
  if (appUrl.startsWith('https://')) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim();
    if (host && appUrl.includes(host)) return true;
  }
  return false;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = isHttpsRequest(req);

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);

  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function extractAuthToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return { token, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function isSameOriginOrCustomHeader(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const rawHost = (req.headers['x-forwarded-host'] as string) || req.headers.host || '';
  const host = rawHost.split(',')[0].trim();
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractAuthToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.', code: 'unauthenticated' });
    return;
  }
  if (viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ error: 'Cross-site request validation failed.', code: 'csrf_failed' });
      return;
    }
  }
  const verified = verifySessionToken(token);
  if (!verified) {
    if (viaCookie) clearSessionCookie(req, res);
    res.status(401).json({ error: 'Your session has expired. Please log in again.', code: 'session_expired' });
    return;
  }
  const db = loadDb();
  const user = findUserById(db, verified.sub);
  if (!user) {
    if (viaCookie) clearSessionCookie(req, res);
    res.status(401).json({ error: 'Your session has expired. Please log in again.', code: 'session_expired' });
    return;
  }
  if (user.passwordUpdatedAt) {
    const pwUpdatedMs = new Date(user.passwordUpdatedAt).getTime();
    if (Number.isFinite(pwUpdatedMs) && verified.iat < pwUpdatedMs) {
      if (viaCookie) clearSessionCookie(req, res);
      res.status(401).json({ error: 'Your session has expired. Please log in again.', code: 'session_invalidated' });
      return;
    }
  }
  if (user.accountStatus === 'deactivated') {
    if (viaCookie) clearSessionCookie(req, res);
    res.status(403).json({
      error: 'Your account could not be verified. Please contact support.',
      code: 'account_deactivated',
    });
    return;
  }

  const nowMs = Date.now();
  const sessionKey = getSessionKey(verified.jti, token);
  const lastActivityMs = sessionActivityMap.get(sessionKey) ?? verified.iat;
  if (lastActivityMs > 0 && nowMs - lastActivityMs > INACTIVITY_TIMEOUT_MS) {
    sessionActivityMap.delete(sessionKey);
    if (viaCookie) clearSessionCookie(req, res);
    res.status(401).json({
      error: 'You were automatically logged out after 10 minutes of inactivity. Please log in again.',
      code: 'inactivity_timeout',
    });
    return;
  }
  sessionActivityMap.set(sessionKey, nowMs);

  // Track recent activity in memory without forcing redundant disk rewrites on GETs
  const nowIso = new Date(nowMs).toISOString();
  if (!user.lastActiveAt || nowMs - new Date(user.lastActiveAt).getTime() > 60_000) {
    user.lastActiveAt = nowIso;
  }

  const expiredDowngraded = reconcileSubscriptionLifecycle(db, user);
  if (expiredDowngraded) {
    saveDb(db);
  }

  req.user = user;
  req.authViaCookie = viaCookie;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
    res.status(403).json({ error: 'Administrative authorization required.' });
    return;
  }
  next();
}

export function sanitizeText(value: unknown, maxLen = 4000): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\0/g, '').trim().slice(0, maxLen);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

// In-memory sliding-window rate limiter with bounded memory cleanup
interface RateBucket {
  timestamps: number[];
  windowMs: number;
}
const rateBuckets = new Map<string, RateBucket>();

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets.entries()) {
    const active = bucket.timestamps.filter((t) => now - t < bucket.windowMs);
    if (active.length === 0) {
      rateBuckets.delete(key);
    } else {
      bucket.timestamps = active;
    }
  }
  for (const [sKey, lastMs] of sessionActivityMap.entries()) {
    if (now - lastMs > INACTIVITY_TIMEOUT_MS * 2) {
      sessionActivityMap.delete(sKey);
    }
  }
}, 5 * 60 * 1000).unref();

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number | ((req: AuthenticatedRequest) => number);
  keyPrefix: string;
}) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const identity = req.user?.id || req.ip || 'anonymous';
    const key = `${options.keyPrefix}:${identity}`;
    const limit = typeof options.maxRequests === 'function' ? options.maxRequests(req) : options.maxRequests;
    const existing = rateBuckets.get(key);
    const timestamps = (existing?.timestamps ?? []).filter((t) => now - t < options.windowMs);
    if (timestamps.length >= limit) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a moment before sending another request.',
      });
      return;
    }
    timestamps.push(now);
    rateBuckets.set(key, { timestamps, windowMs: options.windowMs });
    next();
  };
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.ip || 'unknown';
}
