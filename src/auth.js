import crypto from 'node:crypto';
import { normalizeName } from './rules.js';

const SESSION_COOKIE_NAME = 'pingpong_session';
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export function normalizeEmail(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value || value.length > 120) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return null;
  return value;
}

export function hashPassword(password) {
  const raw = String(password ?? '');
  if (!raw) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  const raw = String(password ?? '');
  if (!raw || !storedHash || !String(storedHash).startsWith('scrypt:')) return false;
  const parts = String(storedHash).split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const actualBuf = crypto.scryptSync(raw, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
const AUTH_WINDOW_MS = 60 * 1000;
const AUTH_MAX_FAILURES = 6;
const authFailures = new Map();

const AUTH_SECRET_CACHE = new Map();

export function getAuthSecret(env = process.env, storeSecret = '') {
  const base =
    env.AUTH_SECRET ||
    env.SUPABASE_SECRET_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.UPSTASH_REDIS_REST_TOKEN ||
    env.KV_REST_API_TOKEN ||
    storeSecret ||
    EPHEMERAL_FALLBACK_SECRET;
  const cacheKey = String(base);
  let digest = AUTH_SECRET_CACHE.get(cacheKey);
  if (!digest) {
    digest = crypto.createHash('sha256').update(`pingpong-session-v1:${cacheKey}`).digest();
    if (AUTH_SECRET_CACHE.size >= 16) {
      AUTH_SECRET_CACHE.clear();
    }
    AUTH_SECRET_CACHE.set(cacheKey, digest);
  }
  return digest;
}

export function signSessionToken({ userId, email }, env = process.env, storeSecret = '') {
  const now = Date.now();
  const payload = {
    uid: userId,
    email: normalizeEmail(email) || '',
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAuthSecret(env, storeSecret))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function extractUnverifiedEmailFromToken(token) {
  const raw = String(token ?? '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return '';
  try {
    const parsed = JSON.parse(Buffer.from(raw.slice(0, dotIdx), 'base64url').toString('utf-8'));
    if (!parsed || !parsed.email || !parsed.exp || Date.now() > Number(parsed.exp)) {
      return '';
    }
    return normalizeEmail(parsed.email);
  } catch {
    return '';
  }
}

export function verifySessionToken(token, env = process.env, storeSecret = '') {
  const raw = String(token ?? '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;

  const encoded = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getAuthSecret(env, storeSecret))
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8'));
    if (!parsed || !parsed.email || !parsed.exp || Date.now() > Number(parsed.exp)) {
      return null;
    }
    return {
      userId: parsed.uid,
      email: normalizeEmail(parsed.email),
    };
  } catch {
    return null;
  }
}

export function getRateLimitStatus(key, now = Date.now()) {
  const entry = authFailures.get(key);
  if (!entry) return { blocked: false, retryAfterSec: 0 };
  if (now - entry.windowStart >= AUTH_WINDOW_MS) {
    authFailures.delete(key);
    return { blocked: false, retryAfterSec: 0 };
  }
  if (entry.count >= AUTH_MAX_FAILURES) {
    const retryAfterSec = Math.max(1, Math.ceil((AUTH_WINDOW_MS - (now - entry.windowStart)) / 1000));
    return { blocked: true, retryAfterSec };
  }
  return { blocked: false, retryAfterSec: 0 };
}

export function recordAuthFailure(key, now = Date.now()) {
  if (authFailures.size > 1000) {
    for (const [k, v] of authFailures.entries()) {
      if (now - v.windowStart >= AUTH_WINDOW_MS) authFailures.delete(k);
    }
  }
  const existing = authFailures.get(key);
  if (!existing || now - existing.windowStart >= AUTH_WINDOW_MS) {
    authFailures.set(key, { count: 1, windowStart: now });
    return;
  }
  existing.count += 1;
}

export function clearAuthFailures(key) {
  authFailures.delete(key);
}

export function nameMatchesAccount(inputName, existingName) {
  const inputClean = normalizeName(inputName).toLocaleLowerCase('pt-BR');
  const existingClean = normalizeName(existingName).toLocaleLowerCase('pt-BR');
  if (!inputClean || !existingClean) return false;
  if (inputClean === existingClean) return true;
  const inputParts = inputClean.split(' ');
  const existingParts = existingClean.split(' ');
  return inputParts.length === 1 && inputParts[0].length >= 2 && inputParts[0] === existingParts[0];
}

export function parseCookieValue(cookieHeader, name = SESSION_COOKIE_NAME) {
  const raw = String(cookieHeader ?? '');
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return '';
}

export function extractSessionToken(req) {
  const authHeader = String(req?.headers?.authorization || req?.headers?.Authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return parseCookieValue(req?.headers?.cookie || req?.headers?.Cookie || '');
}

export function buildSessionCookieHeader(token, { clear = false, secure = false } = {}) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    clear ? 'Max-Age=0' : `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function sanitizeUserForClient(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: normalizeName(user.name),
    email: normalizeEmail(user.email) || user.email,
    hasPassword: Boolean(user.passwordHash),
    linkedPlayerId: user.linkedPlayerId ?? null,
    photoUrl: user.photoUrl || '',
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function findMatchingPlayerForName(name, players = [], claimedPlayerIds = []) {
  const clean = normalizeName(name).toLocaleLowerCase('pt-BR');
  if (!clean) return null;

  const claimedSet =
    claimedPlayerIds instanceof Set
      ? claimedPlayerIds
      : new Set((Array.isArray(claimedPlayerIds) ? claimedPlayerIds : []).map(Number));
  const unclaimed = players.filter((p) => !claimedSet.has(Number(p.id)));
  if (unclaimed.length === 0) return null;

  const exact = unclaimed.find((p) => normalizeName(p.name).toLocaleLowerCase('pt-BR') === clean);
  if (exact) return exact;

  const nickExact = unclaimed.find(
    (p) => p.nickname && normalizeName(p.nickname).toLocaleLowerCase('pt-BR') === clean,
  );
  if (nickExact) return nickExact;

  const inputParts = clean.split(' ');
  // Only match by first name when the user entered a single name without a surname
  // AND exactly one unclaimed player matches that first name.
  if (inputParts.length !== 1) return null;

  const inputFirst = inputParts[0];
  if (!inputFirst || inputFirst.length < 3) return null;

  const firstMatches = unclaimed.filter(
    (p) => normalizeName(p.name).toLocaleLowerCase('pt-BR').split(' ')[0] === inputFirst,
  );
  return firstMatches.length === 1 ? firstMatches[0] : null;
}
