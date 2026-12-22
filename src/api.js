import zlib from 'node:zlib';
import {
  buildSessionCookieHeader,
  clearAuthFailures,
  extractSessionToken,
  extractUnverifiedEmailFromToken,
  findMatchingPlayerForName,
  getRateLimitStatus,
  hashPassword,
  nameMatchesAccount,
  normalizeEmail,
  recordAuthFailure,
  sanitizeUserForClient,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './auth.js';
import {
  buildChampionshipSnapshot,
  buildEditionArchiveSnapshot,
  computeHeadToHead,
  isChallengeAdminEmail,
  isSeasonFrozenNow,
  normalizeName,
  sanitizePhotoUrl,
  shouldAutoRolloverSeason,
} from './rules.js';

const MAX_BODY_BYTES = 1024 * 1024;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const GZIP_MIN_BYTES = 1024;
const stateCacheByDb = new WeakMap();
const inFlightStateByDb = new WeakMap();

export const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
});

function acceptsGzip(req) {
  if (process.env.VERCEL) return false;
  const header = req?.headers?.['accept-encoding'];
  return typeof header === 'string' && /\bgzip\b/i.test(header);
}

function sendSerializedJson(res, status, bodyStr, extraHeaders = {}, req = null, gzipBuf = null) {
  const baseHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extraHeaders,
  };
  if (req && acceptsGzip(req) && bodyStr.length >= GZIP_MIN_BYTES) {
    const compressed = gzipBuf || zlib.gzipSync(Buffer.from(bodyStr, 'utf8'));
    res.writeHead(status, {
      ...baseHeaders,
      'Content-Encoding': 'gzip',
      Vary: baseHeaders.Vary ? baseHeaders.Vary : 'Accept-Encoding',
    });
    res.end(compressed);
    return;
  }
  res.writeHead(status, baseHeaders);
  res.end(bodyStr);
}

function sendJson(res, status, payload, extraHeaders = {}, req = null) {
  sendSerializedJson(res, status, JSON.stringify(payload), extraHeaders, req);
}

function sanitizeJsonObject(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sanitizeJsonObject);
  const clean = {};
  for (const [key, val] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(key)) continue;
    clean[key] = sanitizeJsonObject(val);
  }
  return clean;
}

async function getDbAuthSeed(db) {
  return typeof db?.getAuthSecretSeed === 'function' ? await db.getAuthSecretSeed() : '';
}

async function resolveAuthenticatedUser(req, db) {
  if (typeof db.getUserByEmail !== 'function') return null;
  const token = extractSessionToken(req);
  if (!token) return null;
  if (typeof db.preloadAuthContext === 'function') {
    await db.preloadAuthContext(extractUnverifiedEmailFromToken(token)).catch(() => {});
  }
  const session = verifySessionToken(token, process.env, await getDbAuthSeed(db));
  if (!session?.email) return null;
  const user = await db.getUserByEmail(session.email);
  if (!user || String(user.id) !== String(session.userId)) return null;
  return user;
}

async function authenticateAndReadJson(req, res, db) {
  const authPromise = resolveAuthenticatedUser(req, db);
  const bodyPromise = readJsonBody(req).then(
    (data) => ({ ok: true, data }),
    (error) => ({ ok: false, error }),
  );
  const [authUser, bodyResult] = await Promise.all([authPromise, bodyPromise]);
  if (!authUser) {
    sendJson(res, 401, {
      error: 'Faça login com seu nome e e-mail para fazer alterações.',
      code: 'AUTH_REQUIRED',
    });
    return null;
  }
  if (!bodyResult.ok) {
    throw bodyResult.error;
  }
  return { authUser, body: bodyResult.data };
}

async function requireAuthenticatedUser(req, res, db) {
  const user = await resolveAuthenticatedUser(req, db);
  if (!user) {
    sendJson(res, 401, {
      error: 'Faça login com seu nome e e-mail para fazer alterações.',
      code: 'AUTH_REQUIRED',
    });
    return null;
  }
  return user;
}

async function readJsonBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      const trimmed = req.body.trim();
      if (!trimmed) return {};
      try {
        const parsed = JSON.parse(trimmed);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? sanitizeJsonObject(parsed)
          : {};
      } catch {
        const error = new Error('JSON inválido no corpo da requisição.');
        error.status = 400;
        throw error;
      }
    }
    return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? sanitizeJsonObject(req.body)
      : {};
  }

  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const error = new Error('Corpo da requisição excede o limite permitido.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const error = new Error('Corpo JSON deve ser um objeto.');
      error.status = 400;
      throw error;
    }
    return sanitizeJsonObject(parsed);
  } catch (err) {
    if (err.status) throw err;
    const error = new Error('JSON inválido no corpo da requisição.');
    error.status = 400;
    throw error;
  }
}

function parsePositiveId(segment) {
  const num = Number(segment);
  return Number.isInteger(num) && num > 0 ? num : null;
}

/**
 * Assemble complete championship state snapshot for the frontend.
 */
function getStateOptionsKey(options) {
  return options?.realtime ? JSON.stringify(options.realtime) : '';
}

function invalidateStateCache(db) {
  if (db && typeof db === 'object') {
    stateCacheByDb.delete(db);
  }
}

function etagMatches(headerValue, etag) {
  if (!headerValue || !etag) return false;
  const target = String(headerValue).trim();
  if (target === '*') return true;
  return target.split(',').some((part) => part.trim().replace(/^W\//i, '') === etag);
}

async function resolveFastRevision(db) {
  if (typeof db?.getRevision !== 'function') return null;
  try {
    return await db.getRevision();
  } catch {
    return null;
  }
}

async function ensureSeasonRolloverIfDue(db) {
  if (typeof db?.processSeasonRolloverIfDue !== 'function') return;
  const cached = getCachedStateEntry(db);
  if (cached?.state?.season && !shouldAutoRolloverSeason(cached.state.season)) {
    return;
  }
  const rollover = await db.processSeasonRolloverIfDue();
  if (rollover?.rolledOver) {
    invalidateStateCache(db);
  }
}

async function ensureSeasonMutable(res, db) {
  const cached = getCachedStateEntry(db);
  if (cached?.state?.season) {
    if (shouldAutoRolloverSeason(cached.state.season)) {
      const rollover =
        typeof db?.processSeasonRolloverIfDue === 'function'
          ? await db.processSeasonRolloverIfDue()
          : null;
      if (rollover?.rolledOver) {
        invalidateStateCache(db);
      }
    } else if (isSeasonFrozenNow(cached.state.season)) {
      sendJson(res, 423, {
        error: 'Temporada encerrada! O sistema retorna com dados zerados em 04/01/2027.',
        code: 'SEASON_FROZEN',
        reopensAt: cached.state.season.reopensAt || null,
      });
      return false;
    } else {
      return true;
    }
  }

  if (typeof db?.getSeasonConfig !== 'function') return true;
  let season = await db.getSeasonConfig();
  if (shouldAutoRolloverSeason(season) && typeof db.processSeasonRolloverIfDue === 'function') {
    const rollover = await db.processSeasonRolloverIfDue();
    if (rollover?.rolledOver) {
      invalidateStateCache(db);
      season = rollover.season;
    }
  }
  if (isSeasonFrozenNow(season)) {
    sendJson(res, 423, {
      error: 'Temporada encerrada! O sistema retorna com dados zerados em 04/01/2027.',
      code: 'SEASON_FROZEN',
      reopensAt: season.reopensAt || null,
    });
    return false;
  }
  return true;
}

function createStateEntry(state, dbRevision, raw = null) {
  const etag = state?.revision ? `"${state.revision}"` : '';
  let jsonStr = null;
  let gzipBuf = null;
  return {
    revision: dbRevision || state?.revision || null,
    state,
    raw,
    etag,
    getJson() {
      if (jsonStr === null) {
        jsonStr = JSON.stringify(state);
      }
      return jsonStr;
    },
    getGzip() {
      const str = this.getJson();
      if (gzipBuf === null && str.length >= GZIP_MIN_BYTES) {
        gzipBuf = zlib.gzipSync(Buffer.from(str, 'utf8'));
      }
      return gzipBuf;
    },
  };
}

function getCachedStateEntry(db, options = {}) {
  if (!db || typeof db !== 'object') return null;
  const dbCache = stateCacheByDb.get(db);
  return dbCache?.get(getStateOptionsKey(options)) || null;
}

function storeCachedStateEntry(db, options, entry) {
  if (!db || typeof db !== 'object' || !entry?.revision) return;
  let dbCache = stateCacheByDb.get(db);
  if (!dbCache) {
    dbCache = new Map();
    stateCacheByDb.set(db, dbCache);
  }
  dbCache.set(getStateOptionsKey(options), entry);
}

function tryApplyMutationToCachedEntry(db, options, fastMeta) {
  if (!fastMeta || typeof fastMeta.rawMutator !== 'function') return null;
  const result = fastMeta.result;
  const revBefore = result?.revisionBefore;
  const nextRevision =
    result?.revision ||
    (typeof db?.getLastKnownRevision === 'function' ? db.getLastKnownRevision() : null);
  if (!revBefore || !nextRevision) return null;

  const prevEntry = getCachedStateEntry(db, options);
  if (!prevEntry?.raw || prevEntry.revision !== revBefore) return null;

  const nextRaw = fastMeta.rawMutator(prevEntry.raw);
  if (!nextRaw) return null;

  const snapshot = buildChampionshipSnapshot({
    ...nextRaw,
    storageMode: db.storageMode || 'sqlite',
    revision: nextRevision,
  });
  const payload = options.realtime ? { ...snapshot, realtime: options.realtime } : snapshot;
  const entry = createStateEntry(payload, snapshot.revision || nextRevision, nextRaw);
  storeCachedStateEntry(db, options, entry);
  return entry;
}

async function getOrBuildStateEntry(db, options = {}, { knownRevision = undefined } = {}) {
  const optionsKey = getStateOptionsKey(options);
  const cached = getCachedStateEntry(db, options);

  let fastRev = knownRevision;
  if (cached && cached.revision && fastRev === undefined) {
    fastRev = await resolveFastRevision(db);
  }
  if (cached && cached.revision && fastRev && fastRev === cached.revision) {
    return cached;
  }

  let inFlightMap = db && typeof db === 'object' ? inFlightStateByDb.get(db) : null;
  const existingPromise = inFlightMap?.get(optionsKey);
  if (existingPromise) {
    return existingPromise;
  }

  const buildPromise = (async () => {
    let rawInputs;
    let dbRevision;
    if (typeof db.getSnapshotInputs === 'function') {
      const bundle = await db.getSnapshotInputs({ knownRevision: fastRev });
      dbRevision = bundle.revision || fastRev || null;
      rawInputs = {
        settings: bundle.settings,
        season: bundle.season,
        editions: bundle.editions,
        players: bundle.players,
        matches: bundle.matches,
        doublesMatches: bundle.doublesMatches,
        challenges: bundle.challenges,
        teamNames: bundle.teamNames,
        photoHistory: bundle.photoHistory,
      };
    } else {
      const revPromise =
        fastRev !== undefined
          ? Promise.resolve(fastRev)
          : resolveFastRevision(db);

      const [
        settings,
        season,
        editions,
        players,
        matches,
        doublesMatches,
        challenges,
        teamNames,
        photoHistory,
        resolvedRev,
      ] = await Promise.all([
        db.getSettings(),
        typeof db.getSeasonConfig === 'function' ? db.getSeasonConfig() : Promise.resolve(null),
        typeof db.listArchivedEditions === 'function'
          ? db.listArchivedEditions()
          : Promise.resolve([]),
        db.listPlayers(),
        db.listMatches(),
        typeof db.listDoublesMatches === 'function' ? db.listDoublesMatches() : Promise.resolve([]),
        typeof db.listChallenges === 'function' ? db.listChallenges() : Promise.resolve([]),
        typeof db.getTeamNames === 'function' ? db.getTeamNames() : Promise.resolve({}),
        typeof db.getPhotoHistory === 'function' ? db.getPhotoHistory() : Promise.resolve({}),
        revPromise,
      ]);

      dbRevision = resolvedRev;
      rawInputs = {
        settings,
        season,
        editions,
        players,
        matches,
        doublesMatches,
        challenges,
        teamNames,
        photoHistory,
      };
    }

    const snapshot = buildChampionshipSnapshot({
      ...rawInputs,
      storageMode: db.storageMode || 'sqlite',
      revision: dbRevision || undefined,
    });

    const payload = options.realtime ? { ...snapshot, realtime: options.realtime } : snapshot;
    const entry = createStateEntry(payload, snapshot.revision || dbRevision, rawInputs);
    storeCachedStateEntry(db, options, entry);
    return entry;
  })();

  if (db && typeof db === 'object') {
    if (!inFlightMap) {
      inFlightMap = new Map();
      inFlightStateByDb.set(db, inFlightMap);
    }
    inFlightMap.set(optionsKey, buildPromise);
    try {
      return await buildPromise;
    } finally {
      if (inFlightMap.get(optionsKey) === buildPromise) {
        inFlightMap.delete(optionsKey);
      }
    }
  }

  return buildPromise;
}

export async function buildStatePayload(db, options = {}) {
  const entry = await getOrBuildStateEntry(db, options);
  return entry.state;
}

function notifyMutationListeners(db, options, eventPayload, { raceBroadcastMs = 0 } = {}) {
  const broadcastPromise =
    typeof db.broadcastStateChange === 'function'
      ? Promise.resolve(db.broadcastStateChange(eventPayload)).catch(() => {})
      : Promise.resolve();
  const boundedBroadcast =
    raceBroadcastMs > 0
      ? Promise.race([broadcastPromise, new Promise((resolve) => setTimeout(resolve, raceBroadcastMs))])
      : broadcastPromise;

  return Promise.allSettled([
    boundedBroadcast,
    typeof options.onMutation === 'function'
      ? Promise.resolve(options.onMutation(eventPayload))
      : Promise.resolve(),
  ]);
}

async function sendMutationState(
  res,
  status,
  extraPayload,
  db,
  options,
  reason,
  extraHeaders = {},
  req = null,
  fastMeta = null,
) {
  const actionAt = new Date().toISOString();
  const fastEntry = tryApplyMutationToCachedEntry(db, options, fastMeta);

  let state;
  if (fastEntry) {
    state = fastEntry.state;
    await notifyMutationListeners(
      db,
      options,
      { reason, revision: state.revision, actionAt },
      { raceBroadcastMs: 140 },
    );
  } else {
    invalidateStateCache(db);
    const knownRev =
      fastMeta?.result?.revision ||
      (typeof db?.getLastKnownRevision === 'function' ? db.getLastKnownRevision() : null) ||
      undefined;

    if (knownRev) {
      const [entry] = await Promise.all([
        getOrBuildStateEntry(db, options, { knownRevision: knownRev }),
        notifyMutationListeners(
          db,
          options,
          { reason, revision: knownRev, actionAt },
          { raceBroadcastMs: 140 },
        ),
      ]);
      state = entry.state;
    } else {
      const entry = await getOrBuildStateEntry(db, options);
      state = entry.state;
      await notifyMutationListeners(
        db,
        options,
        { reason, revision: state.revision, actionAt },
        { raceBroadcastMs: 140 },
      );
    }
  }

  sendJson(res, status, { ...extraPayload, state }, extraHeaders, req);
}

/**
 * Handle `/api/*` routes. Returns true if the request was handled.
 */
export async function handleApiRequest(req, res, url, db, options = {}) {
  const { pathname } = url;
  if (!pathname.startsWith('/api/')) return false;

  const method = req.method || 'GET';

  try {
    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        storageMode: db.storageMode || 'sqlite',
        realtime: options.realtime || null,
        timestamp: new Date().toISOString(),
      });
      return true;
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = await resolveAuthenticatedUser(req, db);
      sendJson(res, 200, { user: sanitizeUserForClient(user) });
      return true;
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const isSecure = req?.headers?.['x-forwarded-proto'] === 'https';
      sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': buildSessionCookieHeader('', { clear: true, secure: isSecure }) },
      );
      return true;
    }

    if (pathname === '/api/auth/enter' && method === 'POST') {
      if (typeof db.getUserByEmail !== 'function' || typeof db.upsertUser !== 'function') {
        sendJson(res, 501, { error: 'Autenticação indisponível neste armazenamento.' });
        return true;
      }

      const body = await readJsonBody(req);
      const cleanEmail = normalizeEmail(body.email);
      if (!cleanEmail) {
        sendJson(res, 400, { error: 'Informe um e-mail válido.' });
        return true;
      }

      const rawPassword = String(body.password ?? '');
      const existing = await db.getUserByEmail(cleanEmail);
      const isSecure = req?.headers?.['x-forwarded-proto'] === 'https';
      const rateKey = `enter:${cleanEmail}`;
      const limitCheck = getRateLimitStatus(rateKey);
      if (limitCheck.blocked) {
        sendJson(res, 429, {
          error: `Muitas tentativas de entrada. Aguarde ${limitCheck.retryAfterSec}s e tente novamente.`,
        });
        return true;
      }

      if (existing) {
        if (existing.passwordHash) {
          if (!rawPassword) {
            sendJson(res, 401, {
              error: `Olá, ${existing.name}! Essa conta já tem senha — digite sua senha para entrar.`,
              requiresPassword: true,
              accountName: existing.name,
            });
            return true;
          }
          if (!verifyPassword(rawPassword, existing.passwordHash)) {
            recordAuthFailure(rateKey);
            sendJson(res, 401, {
              error: 'Senha incorreta para este e-mail.',
              requiresPassword: true,
              accountName: existing.name,
            });
            return true;
          }
        } else if (body.name !== undefined && !nameMatchesAccount(body.name, existing.name)) {
          recordAuthFailure(rateKey);
          sendJson(res, 401, {
            error:
              'Este e-mail já pertence a outro participante. Confirme o nome cadastrado ou use outro e-mail.',
          });
          return true;
        }

        clearAuthFailures(rateKey);
        const token = signSessionToken(
          { userId: existing.id, email: existing.email },
          process.env,
          await getDbAuthSeed(db),
        );
        sendJson(
          res,
          200,
          {
            user: sanitizeUserForClient(existing),
            token,
            isNew: false,
            state: await buildStatePayload(db, options),
          },
          { 'Set-Cookie': buildSessionCookieHeader(token, { secure: isSecure }) },
        );
        return true;
      }

      const cleanName = normalizeName(body.name);
      if (!cleanName || cleanName.length < 2 || cleanName.length > 50) {
        sendJson(res, 400, { error: 'Informe seu nome (entre 2 e 50 caracteres).' });
        return true;
      }
      if (rawPassword && rawPassword.length < 4) {
        sendJson(res, 400, { error: 'Se informar senha, ela deve ter pelo menos 4 caracteres.' });
        return true;
      }

      const [players, claimedIds] = await Promise.all([
        db.listPlayers(),
        typeof db.getClaimedPlayerIds === 'function'
          ? Promise.resolve()
              .then(() => db.getClaimedPlayerIds())
              .catch(() => [])
          : Promise.resolve([]),
      ]);
      const matchedPlayer = findMatchingPlayerForName(cleanName, players, claimedIds);
      const created = await db.upsertUser({
        name: cleanName,
        email: cleanEmail,
        passwordHash: rawPassword ? hashPassword(rawPassword) : '',
        linkedPlayerId: matchedPlayer ? matchedPlayer.id : null,
        photoUrl: matchedPlayer?.photoUrl || '',
      });

      clearAuthFailures(rateKey);
      const token = signSessionToken(
        { userId: created.id, email: created.email },
        process.env,
        await getDbAuthSeed(db),
      );
      sendJson(
        res,
        201,
        {
          user: sanitizeUserForClient(created),
          token,
          isNew: true,
          state: await buildStatePayload(db, options),
        },
        { 'Set-Cookie': buildSessionCookieHeader(token, { secure: isSecure }) },
        req,
      );
      return true;
    }

    if (pathname === '/api/auth/profile' && method === 'PATCH') {
      const [currentUser, bodyResult] = await Promise.all([
        resolveAuthenticatedUser(req, db),
        readJsonBody(req).then(
          (data) => ({ ok: true, data }),
          (error) => ({ ok: false, error }),
        ),
      ]);
      if (!currentUser) {
        sendJson(res, 401, { error: 'Faça login para editar seu perfil.' });
        return true;
      }
      if (!bodyResult.ok) throw bodyResult.error;
      const body = bodyResult.data;
      const prevEmail = currentUser.email;
      const nextName =
        body.name !== undefined ? normalizeName(body.name) : normalizeName(currentUser.name);
      if (!nextName || nextName.length < 2 || nextName.length > 50) {
        sendJson(res, 400, { error: 'O nome deve ter entre 2 e 50 caracteres.' });
        return true;
      }

      const nextEmail = body.email !== undefined ? normalizeEmail(body.email) : currentUser.email;
      if (!nextEmail) {
        sendJson(res, 400, { error: 'Informe um e-mail válido.' });
        return true;
      }
      if (nextEmail !== currentUser.email) {
        const conflict = await db.getUserByEmail(nextEmail);
        if (conflict && String(conflict.id) !== String(currentUser.id)) {
          sendJson(res, 409, { error: 'Este e-mail já está em uso por outro usuário.' });
          return true;
        }
      }

      let nextPasswordHash = currentUser.passwordHash || '';
      const newPassword = String(body.newPassword ?? '');
      if (newPassword) {
        const profileRateKey = `profile-pw:${currentUser.email}`;
        const pwLimit = getRateLimitStatus(profileRateKey);
        if (pwLimit.blocked) {
          sendJson(res, 429, {
            error: `Muitas tentativas de senha incorreta. Aguarde ${pwLimit.retryAfterSec}s.`,
          });
          return true;
        }
        if (newPassword.length < 4 || newPassword.length > 100) {
          sendJson(res, 400, { error: 'A nova senha deve ter entre 4 e 100 caracteres.' });
          return true;
        }
        if (currentUser.passwordHash) {
          const currentPassword = String(body.currentPassword ?? '');
          if (!verifyPassword(currentPassword, currentUser.passwordHash)) {
            recordAuthFailure(profileRateKey);
            sendJson(res, 401, { error: 'Senha atual incorreta.' });
            return true;
          }
        }
        clearAuthFailures(profileRateKey);
        nextPasswordHash = hashPassword(newPassword);
      }

      let nextPhotoUrl = currentUser.photoUrl || '';
      if (body.photoUrl !== undefined) {
        const checkedPhoto = sanitizePhotoUrl(body.photoUrl);
        if (!checkedPhoto.valid) {
          sendJson(res, 400, { error: checkedPhoto.message });
          return true;
        }
        nextPhotoUrl = checkedPhoto.photoUrl;
      }

      const prevLinkedPlayerId = currentUser.linkedPlayerId
        ? Number(currentUser.linkedPlayerId)
        : null;
      let nextLinkedPlayerId = prevLinkedPlayerId;
      let linkedPlayerTarget = null;
      if (body.linkedPlayerId !== undefined) {
        if (body.linkedPlayerId) {
          const targetId = Number(body.linkedPlayerId);
          if (!Number.isInteger(targetId) || targetId <= 0) {
            sendJson(res, 400, { error: 'Jogador vinculado inválido.' });
            return true;
          }
          const targetPlayer = await db.getPlayerById(targetId);
          if (!targetPlayer) {
            sendJson(res, 404, { error: 'Jogador vinculado não encontrado.' });
            return true;
          }
          if (targetPlayer.id !== prevLinkedPlayerId) {
            if (typeof db.getClaimedPlayerIds === 'function') {
              const claimedIds = await db.getClaimedPlayerIds();
              const claimedSet =
                claimedIds instanceof Set
                  ? claimedIds
                  : new Set((Array.isArray(claimedIds) ? claimedIds : []).map(Number));
              if (claimedSet.has(Number(targetPlayer.id))) {
                sendJson(res, 409, {
                  error: 'Este perfil de jogador já está vinculado a outra conta.',
                });
                return true;
              }
            }
            const nextWords = normalizeName(nextName).split(' ').filter(Boolean);
            const targetWords = normalizeName(targetPlayer.name).split(' ').filter(Boolean);
            const targetMatchesAccount =
              nameMatchesAccount(nextName, targetPlayer.name) ||
              nameMatchesAccount(targetPlayer.name, nextName);
            if (nextWords.length >= 2 && targetWords.length >= 2 && !targetMatchesAccount) {
              sendJson(res, 409, {
                error:
                  'Este jogador tem outro nome completo. Crie seu próprio jogador na Home ou use seu nome correspondente.',
              });
              return true;
            }
          }
          nextLinkedPlayerId = targetPlayer.id;
          linkedPlayerTarget = targetPlayer;
        } else {
          nextLinkedPlayerId = null;
        }
      }

      const updatedUser = await db.upsertUser(
        {
          ...currentUser,
          name: nextName,
          email: nextEmail,
          passwordHash: nextPasswordHash,
          linkedPlayerId: nextLinkedPlayerId,
          photoUrl: nextPhotoUrl,
        },
        prevEmail,
      );

      let syncedPlayerUpdated = false;
      let playerSyncError = '';
      let syncedPlayerResult = null;
      if (updatedUser.linkedPlayerId && body.syncPlayerProfile !== false) {
        const currentSeason =
          typeof db.getSeasonConfig === 'function' ? await db.getSeasonConfig() : null;
        const seasonFrozen = Boolean(currentSeason && isSeasonFrozenNow(currentSeason));
        const isSameLinkedPlayer =
          Boolean(prevLinkedPlayerId) &&
          Number(updatedUser.linkedPlayerId) === prevLinkedPlayerId;
        const matchesTargetIdentity = Boolean(
          linkedPlayerTarget &&
            (nameMatchesAccount(nextName, linkedPlayerTarget.name) ||
              nameMatchesAccount(linkedPlayerTarget.name, nextName)),
        );
        if (!isSameLinkedPlayer && !matchesTargetIdentity) {
          playerSyncError =
            'Nome da conta difere do jogador selecionado; card da Home preservado sem sobrescrever.';
        } else {
          const playerPatch = {};
          if (body.photoUrl !== undefined) playerPatch.photoUrl = nextPhotoUrl;
          if (!seasonFrozen && body.name !== undefined) playerPatch.name = nextName;
          if (Object.keys(playerPatch).length > 0) {
            const resPlayer = await db.updatePlayer(updatedUser.linkedPlayerId, {
              ...playerPatch,
              addedBy: { userId: updatedUser.id, name: updatedUser.name },
            });
            if (!resPlayer.error) {
              syncedPlayerUpdated = true;
              syncedPlayerResult = resPlayer;
            } else {
              playerSyncError = resPlayer.error;
            }
          } else if (seasonFrozen) {
            playerSyncError = 'Temporada congelada — alteração na conta salva.';
          }
        }
      }

      const token = signSessionToken(
        { userId: updatedUser.id, email: updatedUser.email },
        process.env,
        await getDbAuthSeed(db),
      );
      const isSecure = req?.headers?.['x-forwarded-proto'] === 'https';

      if (syncedPlayerUpdated) {
        await sendMutationState(
          res,
          200,
          { user: sanitizeUserForClient(updatedUser), token },
          db,
          options,
          'profile:updated',
          { 'Set-Cookie': buildSessionCookieHeader(token, { secure: isSecure }) },
          req,
          syncedPlayerResult
            ? {
                result: syncedPlayerResult,
                rawMutator: (raw) => ({
                  ...raw,
                  players: raw.players.map((p) =>
                    p.id === syncedPlayerResult.player.id ? syncedPlayerResult.player : p,
                  ),
                  ...(syncedPlayerResult.photoHistoryPatch
                    ? {
                        photoHistory: {
                          ...raw.photoHistory,
                          [syncedPlayerResult.photoHistoryPatch.key]:
                            syncedPlayerResult.photoHistoryPatch.history,
                        },
                      }
                    : {}),
                }),
              }
            : null,
        );
        return true;
      }

      sendJson(
        res,
        200,
        {
          user: sanitizeUserForClient(updatedUser),
          token,
          ...(playerSyncError ? { playerSyncError } : {}),
          state: await buildStatePayload(db, options),
        },
        { 'Set-Cookie': buildSessionCookieHeader(token, { secure: isSecure }) },
        req,
      );
      return true;
    }

    if (pathname === '/api/state' && method === 'GET') {
      await ensureSeasonRolloverIfDue(db);
      const reqRev = url.searchParams.get('rev') || '';
      const ifNoneMatch = req?.headers?.['if-none-match'] || '';
      let knownRevision;
      if ((reqRev || ifNoneMatch) && typeof db.getRevision === 'function') {
        const fastRev = await resolveFastRevision(db);
        if (fastRev) {
          knownRevision = fastRev;
          if (reqRev && fastRev === reqRev) {
            sendJson(res, 200, {
              unchanged: true,
              revision: fastRev,
              ...(options.realtime ? { realtime: options.realtime } : {}),
            });
            return true;
          }
          if (!reqRev && ifNoneMatch && etagMatches(ifNoneMatch, `"${fastRev}"`)) {
            res.writeHead(304, {
              ETag: `"${fastRev}"`,
              'Cache-Control': 'no-cache',
              Vary: 'Accept-Encoding',
              ...SECURITY_HEADERS,
            });
            res.end();
            return true;
          }
        }
      }

      const entry = await getOrBuildStateEntry(db, options, { knownRevision });
      const state = entry.state;
      if (reqRev && reqRev === state.revision) {
        sendJson(res, 200, {
          unchanged: true,
          revision: state.revision,
          ...(options.realtime ? { realtime: options.realtime } : {}),
        });
        return true;
      }

      if (!reqRev && ifNoneMatch && entry.etag && etagMatches(ifNoneMatch, entry.etag)) {
        res.writeHead(304, {
          ETag: entry.etag,
          'Cache-Control': 'no-cache',
          Vary: 'Accept-Encoding',
          ...SECURITY_HEADERS,
        });
        res.end();
        return true;
      }

      sendSerializedJson(
        res,
        200,
        entry.getJson(),
        entry.etag
          ? {
              ETag: entry.etag,
              'Cache-Control': 'no-cache',
              Vary: 'Accept-Encoding',
            }
          : {},
        req,
        entry.getGzip(),
      );
      return true;
    }

    if (pathname === '/api/editions' && method === 'GET') {
      await ensureSeasonRolloverIfDue(db);
      const editions =
        typeof db.listArchivedEditions === 'function' ? await db.listArchivedEditions() : [];
      sendJson(res, 200, { editions }, {}, req);
      return true;
    }

    if (pathname.startsWith('/api/editions/') && method === 'GET') {
      const edId = parsePositiveId(pathname.slice('/api/editions/'.length));
      if (!edId) {
        sendJson(res, 400, { error: 'ID de edição inválido.' });
        return true;
      }
      let edition =
        typeof db.getArchivedEditionById === 'function'
          ? await db.getArchivedEditionById(edId)
          : null;
      if (!edition) {
        sendJson(res, 404, { error: 'Edição arquivada não encontrada.' });
        return true;
      }
      if (
        !Array.isArray(edition.standings) ||
        edition.standings.length === 0 ||
        !Array.isArray(edition.doublesTeams)
      ) {
        edition = buildEditionArchiveSnapshot({
          editionNumber: edition.editionNumber || edition.id || edId,
          label: edition.label || `${edId}ª Edição`,
          periodLabel: edition.periodLabel || '',
          startedAt: edition.startedAt || null,
          endedAt: edition.endedAt || null,
          settings: edition.settings,
          players: edition.players || [],
          matches: edition.matches || [],
          doublesMatches: edition.doublesMatches || [],
          challenges: edition.challenges || [],
          teamNames: edition.teamNames || {},
        });
      }
      sendJson(res, 200, { edition }, {}, req);
      return true;
    }

    if (pathname === '/api/players' && method === 'GET') {
      const state = await buildStatePayload(db, options);
      sendJson(res, 200, { players: state.players }, {}, req);
      return true;
    }

    if (pathname === '/api/players' && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      const result = await db.createPlayer(auth.body);
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(
        res,
        201,
        { player: result.player },
        db,
        options,
        'player:created',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            players: [...raw.players, result.player],
          }),
        },
      );
      return true;
    }

    if (pathname.startsWith('/api/players/')) {
      const restPath = pathname.slice('/api/players/'.length);
      const photosIdx = restPath.indexOf('/photos/');
      if (photosIdx !== -1 && method === 'DELETE') {
        const playerId = parsePositiveId(restPath.slice(0, photosIdx));
        const photoId = decodeURIComponent(restPath.slice(photosIdx + '/photos/'.length));
        if (!playerId || !photoId) {
          sendJson(res, 400, { error: 'Parâmetros inválidos.' });
          return true;
        }
        const authUser = await requireAuthenticatedUser(req, res, db);
        if (!authUser) return true;
        const result = await db.deletePlayerPhoto(playerId, photoId);
        if (result.error) {
          sendJson(res, result.status, { error: result.error });
          return true;
        }
        await sendMutationState(
          res,
          200,
          { player: result.player, deletedPhotoId: result.deletedPhotoId },
          db,
          options,
          'player:photo-deleted',
          {},
          req,
        );
        return true;
      }

      const id = parsePositiveId(restPath);
      if (!id) {
        sendJson(res, 400, { error: 'ID de jogador inválido.' });
        return true;
      }

      if (method === 'PATCH' || method === 'PUT') {
        const auth = await authenticateAndReadJson(req, res, db);
        if (!auth) return true;
        const { authUser, body } = auth;
        const bodyKeys = Object.keys(body || {});
        const isPhotoOnlyPatch =
          bodyKeys.length > 0 &&
          bodyKeys.every((key) => key === 'photoUrl') &&
          body.photoUrl !== undefined;
        if (!isPhotoOnlyPatch && !(await ensureSeasonMutable(res, db))) return true;
        const updatePayload = isPhotoOnlyPatch
          ? { photoUrl: body.photoUrl, addedBy: { userId: authUser.id, name: authUser.name } }
          : { ...body, addedBy: { userId: authUser.id, name: authUser.name } };
        const result = await db.updatePlayer(id, updatePayload);
        if (result.error) {
          sendJson(res, result.status, { error: result.error });
          return true;
        }
        const upsertLinkedPhotoPromise =
          authUser.linkedPlayerId === id &&
          body.photoUrl !== undefined &&
          typeof db.upsertUser === 'function'
            ? Promise.resolve()
                .then(() => db.upsertUser({ ...authUser, photoUrl: result.player.photoUrl }))
                .catch(() => {})
            : Promise.resolve();
        await Promise.all([
          upsertLinkedPhotoPromise,
          sendMutationState(
            res,
            200,
            { player: result.player },
            db,
            options,
            'player:updated',
            {},
            req,
            {
              result,
              rawMutator: (raw) => ({
                ...raw,
                players: raw.players.map((p) => (p.id === result.player.id ? result.player : p)),
                ...(result.photoHistoryPatch
                  ? {
                      photoHistory: {
                        ...raw.photoHistory,
                        [result.photoHistoryPatch.key]: result.photoHistoryPatch.history,
                      },
                    }
                  : {}),
              }),
            },
          ),
        ]);
        return true;
      }

      if (method === 'DELETE') {
        if (!(await ensureSeasonMutable(res, db))) return true;
        const authUser = await requireAuthenticatedUser(req, res, db);
        if (!authUser) return true;
        const result = await db.deletePlayer(id);
        if (result.error) {
          sendJson(res, result.status, { error: result.error });
          return true;
        }
        await sendMutationState(
          res,
          200,
          { deleted: result.deleted, removedMatches: result.removedMatches },
          db,
          options,
          'player:deleted',
          {},
          req,
        );
        return true;
      }
    }

    if (pathname === '/api/matches' && method === 'GET') {
      const state = await buildStatePayload(db, options);
      sendJson(res, 200, { matches: state.matches }, {}, req);
      return true;
    }

    if (pathname === '/api/matches' && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      const { authUser, body } = auth;
      const result = await db.createMatch({
        ...body,
        addedBy: { userId: authUser.id, name: authUser.name },
      });
      if (result.error) {
        sendJson(res, result.status, { error: result.error, code: result.code });
        return true;
      }
      await sendMutationState(
        res,
        201,
        { match: result.match },
        db,
        options,
        'match:created',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            matches: [result.match, ...raw.matches],
            ...(result.resolvedChallengeIds?.length
              ? {
                  challenges: raw.challenges.map((c) =>
                    result.resolvedChallengeIds.includes(c.id)
                      ? {
                          ...c,
                          status: 'completed',
                          acceptanceStatus: 'accepted',
                          matchId: result.match.id,
                          resolvedAt: result.resolvedAt,
                        }
                      : c,
                  ),
                }
              : {}),
          }),
        },
      );
      return true;
    }

    if (pathname === '/api/matches/reset' && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      if (auth.body.confirm !== true) {
        sendJson(res, 400, { error: 'Confirmação explícita obrigatória para zerar partidas.' });
        return true;
      }
      const result = await db.resetMatches();
      await sendMutationState(
        res,
        200,
        { removedCount: result.removedCount },
        db,
        options,
        'matches:reset',
        {},
        req,
      );
      return true;
    }

    if (pathname === '/api/import' && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      const result = await db.importSnapshot(auth.body);
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(res, 200, result, db, options, 'snapshot:imported', {}, req);
      return true;
    }

    if (pathname.startsWith('/api/matches/')) {
      const id = parsePositiveId(pathname.slice('/api/matches/'.length));
      if (!id) {
        sendJson(res, 400, { error: 'ID de partida inválido.' });
        return true;
      }

      if (method === 'PATCH' || method === 'PUT') {
        if (!(await ensureSeasonMutable(res, db))) return true;
        const auth = await authenticateAndReadJson(req, res, db);
        if (!auth) return true;
        const result = await db.updateMatch(id, auth.body);
        if (result.error) {
          sendJson(res, result.status, { error: result.error, code: result.code });
          return true;
        }
        await sendMutationState(
          res,
          200,
          { match: result.match },
          db,
          options,
          'match:updated',
          {},
          req,
          {
            result,
            rawMutator: (raw) => ({
              ...raw,
              matches: raw.matches.map((m) => (m.id === result.match.id ? result.match : m)),
            }),
          },
        );
        return true;
      }

      if (method === 'DELETE') {
        if (!(await ensureSeasonMutable(res, db))) return true;
        const authUser = await requireAuthenticatedUser(req, res, db);
        if (!authUser) return true;
        const result = await db.deleteMatch(id);
        if (result.error) {
          sendJson(res, result.status, { error: result.error });
          return true;
        }
        await sendMutationState(
          res,
          200,
          { deleted: result.deleted },
          db,
          options,
          'match:deleted',
          {},
          req,
          {
            result,
            rawMutator: (raw) => ({
              ...raw,
              matches: raw.matches.filter((m) => m.id !== result.deleted.id),
            }),
          },
        );
        return true;
      }
    }

    if (pathname === '/api/h2h' && method === 'GET') {
      const playerA = parsePositiveId(url.searchParams.get('playerA'));
      const playerB = parsePositiveId(url.searchParams.get('playerB'));
      if (!playerA || !playerB || playerA === playerB) {
        sendJson(res, 400, { error: 'Informe dois jogadores distintos para confronto direto.' });
        return true;
      }
      const matches = await db.listMatches();
      sendJson(res, 200, computeHeadToHead(playerA, playerB, matches));
      return true;
    }

    if (pathname === '/api/doubles-matches' && method === 'GET') {
      const state = await buildStatePayload(db, options);
      sendJson(res, 200, { doublesMatches: state.doublesMatches }, {}, req);
      return true;
    }

    if (pathname === '/api/doubles-matches' && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      const { authUser, body } = auth;
      const result = await db.createDoublesMatch({
        ...body,
        addedBy: { userId: authUser.id, name: authUser.name },
      });
      if (result.error) {
        sendJson(res, result.status, { error: result.error, code: result.code });
        return true;
      }
      await sendMutationState(
        res,
        201,
        { doublesMatch: result.doublesMatch },
        db,
        options,
        'doubles:created',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            doublesMatches: [result.doublesMatch, ...raw.doublesMatches],
            ...(result.teamNames ? { teamNames: result.teamNames } : {}),
          }),
        },
      );
      return true;
    }

    if (pathname === '/api/doubles-matches/reset' && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      if (auth.body.confirm !== true) {
        sendJson(res, 400, {
          error: 'Confirmação explícita obrigatória para zerar partidas de duplas.',
        });
        return true;
      }
      const result = await db.resetDoublesMatches();
      await sendMutationState(
        res,
        200,
        { removedCount: result.removedCount },
        db,
        options,
        'doubles:reset',
        {},
        req,
      );
      return true;
    }

    if (pathname.startsWith('/api/doubles-matches/')) {
      const id = parsePositiveId(pathname.slice('/api/doubles-matches/'.length));
      if (!id) {
        sendJson(res, 400, { error: 'ID de partida de duplas inválido.' });
        return true;
      }
      if (method === 'PATCH' || method === 'PUT') {
        if (!(await ensureSeasonMutable(res, db))) return true;
        const auth = await authenticateAndReadJson(req, res, db);
        if (!auth) return true;
        const result = await db.updateDoublesMatch(id, auth.body);
        if (result.error) {
          sendJson(res, result.status, { error: result.error, code: result.code });
          return true;
        }
        await sendMutationState(
          res,
          200,
          { doublesMatch: result.doublesMatch },
          db,
          options,
          'doubles:updated',
          {},
          req,
          {
            result,
            rawMutator: (raw) => ({
              ...raw,
              doublesMatches: raw.doublesMatches.map((m) =>
                m.id === result.doublesMatch.id ? result.doublesMatch : m,
              ),
              ...(result.teamNames ? { teamNames: result.teamNames } : {}),
            }),
          },
        );
        return true;
      }
      if (method === 'DELETE') {
        if (!(await ensureSeasonMutable(res, db))) return true;
        const authUser = await requireAuthenticatedUser(req, res, db);
        if (!authUser) return true;
        const result = await db.deleteDoublesMatch(id);
        if (result.error) {
          sendJson(res, result.status, { error: result.error });
          return true;
        }
        await sendMutationState(
          res,
          200,
          { deleted: result.deleted },
          db,
          options,
          'doubles:deleted',
          {},
          req,
          {
            result,
            rawMutator: (raw) => ({
              ...raw,
              doublesMatches: raw.doublesMatches.filter((m) => m.id !== result.deleted.id),
            }),
          },
        );
        return true;
      }
    }

    if (pathname === '/api/challenges' && method === 'GET') {
      const state = await buildStatePayload(db, options);
      sendJson(res, 200, { challenges: state.challenges }, {}, req);
      return true;
    }

    if (pathname === '/api/challenges' && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      const { authUser, body } = auth;
      const result = await db.createChallenge({
        ...body,
        addedBy: { userId: authUser.id, name: authUser.name },
      });
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(
        res,
        201,
        { challenge: result.challenge },
        db,
        options,
        'challenge:created',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            challenges: [result.challenge, ...raw.challenges],
          }),
        },
      );
      return true;
    }

    if (pathname.startsWith('/api/challenges/') && pathname.endsWith('/bet') && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const idPart = pathname.slice('/api/challenges/'.length, -'/bet'.length);
      const id = parsePositiveId(idPart);
      if (!id) {
        sendJson(res, 400, { error: 'ID de desafio inválido.' });
        return true;
      }
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      const { authUser, body } = auth;
      const result = await db.betOnChallenge(id, {
        winnerId: body.winnerId,
        voter: {
          key: `user:${authUser.id}`,
          userId: authUser.id,
          email: authUser.email,
          name: authUser.name,
        },
      });
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(
        res,
        200,
        { challenge: result.challenge },
        db,
        options,
        'challenge:bet',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            challenges: raw.challenges.map((c) =>
              c.id === result.challenge.id ? result.challenge : c,
            ),
          }),
        },
      );
      return true;
    }

    if (
      pathname.startsWith('/api/challenges/') &&
      (pathname.endsWith('/accept') || pathname.endsWith('/decline')) &&
      method === 'POST'
    ) {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const action = pathname.endsWith('/accept') ? 'accept' : 'decline';
      const idPart = pathname.slice('/api/challenges/'.length, -`/${action}`.length);
      const id = parsePositiveId(idPart);
      if (!id) {
        sendJson(res, 400, { error: 'ID de desafio inválido.' });
        return true;
      }
      const hasMetaLoader = typeof db.loadChallengeWithMeta === 'function';
      const [authUser, loaded] = await Promise.all([
        resolveAuthenticatedUser(req, db),
        hasMetaLoader
          ? db.loadChallengeWithMeta(id)
          : typeof db.getChallengeById === 'function'
            ? db.getChallengeById(id)
            : db.listChallenges().then((list) => list.find((c) => c.id === id) || null),
      ]);
      if (!authUser) {
        sendJson(res, 401, {
          error: 'Faça login com seu nome e e-mail para fazer alterações.',
          code: 'AUTH_REQUIRED',
        });
        return true;
      }
      const currentChallenge = hasMetaLoader ? loaded?.challenge : loaded;
      if (!currentChallenge) {
        sendJson(res, 404, { error: 'Desafio não encontrado.' });
        return true;
      }
      const isChallengedPlayer =
        Number(authUser.linkedPlayerId) === Number(currentChallenge.challengedId);
      const isAdminAccept = action === 'accept' && isChallengeAdminEmail(authUser.email);
      if (!isChallengedPlayer && !isAdminAccept) {
        const challenged = await db.getPlayerById(currentChallenge.challengedId);
        sendJson(res, 403, {
          error: challenged
            ? `Somente ${challenged.name} (desafiado) pode aceitar ou negar este desafio. Vincule seu perfil em 👤 se for você.`
            : 'Somente o jogador desafiado pode aceitar ou negar este desafio.',
        });
        return true;
      }
      const responder = { userId: authUser.id, name: authUser.name };
      const callOpts = hasMetaLoader ? { preloaded: loaded } : undefined;
      const result =
        action === 'accept'
          ? await db.acceptChallenge(id, responder, callOpts)
          : await db.declineChallenge(id, responder, callOpts);
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(
        res,
        200,
        { challenge: result.challenge },
        db,
        options,
        action === 'accept' ? 'challenge:accepted' : 'challenge:declined',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            challenges: raw.challenges.map((c) =>
              c.id === result.challenge.id ? result.challenge : c,
            ),
          }),
        },
      );
      return true;
    }

    if (pathname.startsWith('/api/challenges/') && pathname.endsWith('/cancel') && method === 'POST') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const idPart = pathname.slice('/api/challenges/'.length, -'/cancel'.length);
      const id = parsePositiveId(idPart);
      if (!id) {
        sendJson(res, 400, { error: 'ID de desafio inválido.' });
        return true;
      }
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const result = await db.cancelChallenge(id);
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(
        res,
        200,
        { challenge: result.challenge },
        db,
        options,
        'challenge:cancelled',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            challenges: raw.challenges.map((c) =>
              c.id === result.challenge.id ? result.challenge : c,
            ),
          }),
        },
      );
      return true;
    }

    if (pathname.startsWith('/api/challenges/') && method === 'DELETE') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const id = parsePositiveId(pathname.slice('/api/challenges/'.length));
      if (!id) {
        sendJson(res, 400, { error: 'ID de desafio inválido.' });
        return true;
      }
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      if (!isChallengeAdminEmail(authUser.email)) {
        sendJson(res, 403, {
          error: 'Somente administradores autorizados podem excluir desafios.',
        });
        return true;
      }
      const result = await db.deleteChallenge(id);
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(
        res,
        200,
        { deleted: result.deleted },
        db,
        options,
        'challenge:deleted',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            challenges: raw.challenges.filter((c) => c.id !== result.deleted.id),
          }),
        },
      );
      return true;
    }

    if (pathname === '/api/settings' && method === 'PATCH') {
      if (!(await ensureSeasonMutable(res, db))) return true;
      const auth = await authenticateAndReadJson(req, res, db);
      if (!auth) return true;
      const result = await db.updateSettings(auth.body);
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(
        res,
        200,
        { settings: result.settings },
        db,
        options,
        'settings:updated',
        {},
        req,
        {
          result,
          rawMutator: (raw) => ({
            ...raw,
            settings: result.settings,
          }),
        },
      );
      return true;
    }

    sendJson(res, 404, { error: 'Rota da API não encontrada.' });
    return true;
  } catch (error) {
    const status = error.status || 500;
    sendJson(res, status, { error: error.message || 'Erro interno no servidor.' });
    return true;
  }
}
