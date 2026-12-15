import zlib from 'node:zlib';
import {
  buildSessionCookieHeader,
  clearAuthFailures,
  extractSessionToken,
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
  computeHeadToHead,
  isChallengeAdminEmail,
  normalizeName,
  sanitizePhotoUrl,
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
  const session = verifySessionToken(token, process.env, await getDbAuthSeed(db));
  if (!session?.email) return null;
  const user = await db.getUserByEmail(session.email);
  if (!user || String(user.id) !== String(session.userId)) return null;
  return user;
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

function createStateEntry(state, dbRevision) {
  const etag = state?.revision ? `"${state.revision}"` : '';
  let jsonStr = null;
  let gzipBuf = null;
  return {
    revision: dbRevision || null,
    state,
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

async function getOrBuildStateEntry(db, options = {}, { knownRevision = undefined } = {}) {
  const optionsKey = getStateOptionsKey(options);
  let dbCache = db && typeof db === 'object' ? stateCacheByDb.get(db) : null;
  const cached = dbCache?.get(optionsKey) || null;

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
    const revPromise =
      fastRev !== undefined
        ? Promise.resolve(fastRev)
        : resolveFastRevision(db);

    const [settings, players, matches, doublesMatches, challenges, teamNames, photoHistory, dbRevision] =
      await Promise.all([
        db.getSettings(),
        db.listPlayers(),
        db.listMatches(),
        typeof db.listDoublesMatches === 'function' ? db.listDoublesMatches() : Promise.resolve([]),
        typeof db.listChallenges === 'function' ? db.listChallenges() : Promise.resolve([]),
        typeof db.getTeamNames === 'function' ? db.getTeamNames() : Promise.resolve({}),
        typeof db.getPhotoHistory === 'function' ? db.getPhotoHistory() : Promise.resolve({}),
        revPromise,
      ]);

    const snapshot = buildChampionshipSnapshot({
      settings,
      players,
      matches,
      doublesMatches,
      challenges,
      teamNames,
      photoHistory,
      storageMode: db.storageMode || 'sqlite',
      revision: dbRevision || undefined,
    });

    const payload = options.realtime ? { ...snapshot, realtime: options.realtime } : snapshot;
    const entry = createStateEntry(payload, dbRevision);

    if (db && typeof db === 'object' && dbRevision) {
      if (!dbCache) {
        dbCache = new Map();
        stateCacheByDb.set(db, dbCache);
      }
      dbCache.set(optionsKey, entry);
    }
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

async function sendMutationState(
  res,
  status,
  extraPayload,
  db,
  options,
  reason,
  extraHeaders = {},
  req = null,
) {
  invalidateStateCache(db);
  const state = await buildStatePayload(db, options);
  const eventPayload = {
    reason,
    revision: state.revision,
    actionAt: new Date().toISOString(),
  };

  await Promise.allSettled([
    typeof db.broadcastStateChange === 'function'
      ? db.broadcastStateChange(eventPayload)
      : Promise.resolve(),
    typeof options.onMutation === 'function'
      ? Promise.resolve(options.onMutation(eventPayload))
      : Promise.resolve(),
  ]);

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
      const currentUser = await resolveAuthenticatedUser(req, db);
      if (!currentUser) {
        sendJson(res, 401, { error: 'Faça login para editar seu perfil.' });
        return true;
      }

      const body = await readJsonBody(req);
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

      let nextLinkedPlayerId = currentUser.linkedPlayerId ?? null;
      if (body.linkedPlayerId !== undefined) {
        if (body.linkedPlayerId) {
          const targetPlayer = await db.getPlayerById(Number(body.linkedPlayerId));
          if (!targetPlayer) {
            sendJson(res, 404, { error: 'Jogador vinculado não encontrado.' });
            return true;
          }
          nextLinkedPlayerId = targetPlayer.id;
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
      if (updatedUser.linkedPlayerId && body.syncPlayerProfile !== false) {
        const playerPatch = {};
        if (body.photoUrl !== undefined) playerPatch.photoUrl = nextPhotoUrl;
        if (body.name !== undefined) playerPatch.name = nextName;
        if (Object.keys(playerPatch).length > 0) {
          const resPlayer = await db.updatePlayer(updatedUser.linkedPlayerId, {
            ...playerPatch,
            addedBy: { userId: updatedUser.id, name: updatedUser.name },
          });
          if (!resPlayer.error) {
            syncedPlayerUpdated = true;
          } else {
            playerSyncError = resPlayer.error;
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

    if (pathname === '/api/players' && method === 'GET') {
      const state = await buildStatePayload(db, options);
      sendJson(res, 200, { players: state.players }, {}, req);
      return true;
    }

    if (pathname === '/api/players' && method === 'POST') {
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
      const result = await db.createPlayer(body);
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(res, 201, { player: result.player }, db, options, 'player:created');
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
        );
        return true;
      }

      const id = parsePositiveId(restPath);
      if (!id) {
        sendJson(res, 400, { error: 'ID de jogador inválido.' });
        return true;
      }

      if (method === 'PATCH' || method === 'PUT') {
        const authUser = await requireAuthenticatedUser(req, res, db);
        if (!authUser) return true;
        const body = await readJsonBody(req);
        const result = await db.updatePlayer(id, {
          ...body,
          addedBy: { userId: authUser.id, name: authUser.name },
        });
        if (result.error) {
          sendJson(res, result.status, { error: result.error });
          return true;
        }
        if (authUser.linkedPlayerId === id && body.photoUrl !== undefined && typeof db.upsertUser === 'function') {
          await Promise.resolve()
            .then(() => db.upsertUser({ ...authUser, photoUrl: result.player.photoUrl }))
            .catch(() => {});
        }
        await sendMutationState(res, 200, { player: result.player }, db, options, 'player:updated');
        return true;
      }

      if (method === 'DELETE') {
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
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
      const result = await db.createMatch({
        ...body,
        addedBy: { userId: authUser.id, name: authUser.name },
      });
      if (result.error) {
        sendJson(res, result.status, { error: result.error, code: result.code });
        return true;
      }
      await sendMutationState(res, 201, { match: result.match }, db, options, 'match:created');
      return true;
    }

    if (pathname === '/api/matches/reset' && method === 'POST') {
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
      if (body.confirm !== true) {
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
      );
      return true;
    }

    if (pathname === '/api/import' && method === 'POST') {
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
      const result = await db.importSnapshot(body);
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return true;
      }
      await sendMutationState(res, 200, result, db, options, 'snapshot:imported');
      return true;
    }

    if (pathname.startsWith('/api/matches/')) {
      const id = parsePositiveId(pathname.slice('/api/matches/'.length));
      if (!id) {
        sendJson(res, 400, { error: 'ID de partida inválido.' });
        return true;
      }

      if (method === 'PATCH' || method === 'PUT') {
        const authUser = await requireAuthenticatedUser(req, res, db);
        if (!authUser) return true;
        const body = await readJsonBody(req);
        const result = await db.updateMatch(id, body);
        if (result.error) {
          sendJson(res, result.status, { error: result.error, code: result.code });
          return true;
        }
        await sendMutationState(res, 200, { match: result.match }, db, options, 'match:updated');
        return true;
      }

      if (method === 'DELETE') {
        const authUser = await requireAuthenticatedUser(req, res, db);
        if (!authUser) return true;
        const result = await db.deleteMatch(id);
        if (result.error) {
          sendJson(res, result.status, { error: result.error });
          return true;
        }
        await sendMutationState(res, 200, { deleted: result.deleted }, db, options, 'match:deleted');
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
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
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
      );
      return true;
    }

    if (pathname === '/api/doubles-matches/reset' && method === 'POST') {
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
      if (body.confirm !== true) {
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
        const authUser = await requireAuthenticatedUser(req, res, db);
        if (!authUser) return true;
        const body = await readJsonBody(req);
        const result = await db.updateDoublesMatch(id, body);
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
        );
        return true;
      }
      if (method === 'DELETE') {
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
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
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
      );
      return true;
    }

    if (pathname.startsWith('/api/challenges/') && pathname.endsWith('/bet') && method === 'POST') {
      const idPart = pathname.slice('/api/challenges/'.length, -'/bet'.length);
      const id = parsePositiveId(idPart);
      if (!id) {
        sendJson(res, 400, { error: 'ID de desafio inválido.' });
        return true;
      }
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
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
      );
      return true;
    }

    if (
      pathname.startsWith('/api/challenges/') &&
      (pathname.endsWith('/accept') || pathname.endsWith('/decline')) &&
      method === 'POST'
    ) {
      const action = pathname.endsWith('/accept') ? 'accept' : 'decline';
      const idPart = pathname.slice('/api/challenges/'.length, -`/${action}`.length);
      const id = parsePositiveId(idPart);
      if (!id) {
        sendJson(res, 400, { error: 'ID de desafio inválido.' });
        return true;
      }
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const currentChallenge =
        typeof db.getChallengeById === 'function'
          ? await db.getChallengeById(id)
          : (await db.listChallenges()).find((c) => c.id === id);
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
      const result =
        action === 'accept'
          ? await db.acceptChallenge(id, responder)
          : await db.declineChallenge(id, responder);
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
      );
      return true;
    }

    if (pathname.startsWith('/api/challenges/') && pathname.endsWith('/cancel') && method === 'POST') {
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
      );
      return true;
    }

    if (pathname.startsWith('/api/challenges/') && method === 'DELETE') {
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
      );
      return true;
    }

    if (pathname === '/api/settings' && method === 'PATCH') {
      const authUser = await requireAuthenticatedUser(req, res, db);
      if (!authUser) return true;
      const body = await readJsonBody(req);
      const result = await db.updateSettings(body);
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
