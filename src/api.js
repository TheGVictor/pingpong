import { buildChampionshipSnapshot, computeHeadToHead } from './rules.js';

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      const trimmed = req.body.trim();
      if (!trimmed) return {};
      try {
        const parsed = JSON.parse(trimmed);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        const error = new Error('JSON inválido no corpo da requisição.');
        error.status = 400;
        throw error;
      }
    }
    return req.body && typeof req.body === 'object' ? req.body : {};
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
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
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
export async function buildStatePayload(db, options = {}) {
  const [settings, players, matches, dbRevision] = await Promise.all([
    db.getSettings(),
    db.listPlayers(),
    db.listMatches(),
    Promise.resolve()
      .then(() => (typeof db.getRevision === 'function' ? db.getRevision() : null))
      .catch(() => null),
  ]);

  const snapshot = buildChampionshipSnapshot({
    settings,
    players,
    matches,
    storageMode: db.storageMode || 'sqlite',
    revision: dbRevision || undefined,
  });

  return options.realtime ? { ...snapshot, realtime: options.realtime } : snapshot;
}

async function sendMutationState(res, status, extraPayload, db, options, reason) {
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

  sendJson(res, status, { ...extraPayload, state });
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

    if (pathname === '/api/state' && method === 'GET') {
      const reqRev = url.searchParams.get('rev') || '';
      if (reqRev && typeof db.getRevision === 'function') {
        const fastRev = await Promise.resolve()
          .then(() => db.getRevision())
          .catch(() => null);
        if (fastRev && fastRev === reqRev) {
          sendJson(res, 200, {
            unchanged: true,
            revision: fastRev,
            ...(options.realtime ? { realtime: options.realtime } : {}),
          });
          return true;
        }
      }

      const state = await buildStatePayload(db, options);
      if (reqRev && reqRev === state.revision) {
        sendJson(res, 200, {
          unchanged: true,
          revision: state.revision,
          ...(options.realtime ? { realtime: options.realtime } : {}),
        });
        return true;
      }

      sendJson(res, 200, state);
      return true;
    }

    if (pathname === '/api/players' && method === 'GET') {
      const state = await buildStatePayload(db, options);
      sendJson(res, 200, { players: state.players });
      return true;
    }

    if (pathname === '/api/players' && method === 'POST') {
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
      const id = parsePositiveId(pathname.slice('/api/players/'.length));
      if (!id) {
        sendJson(res, 400, { error: 'ID de jogador inválido.' });
        return true;
      }

      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJsonBody(req);
        const result = await db.updatePlayer(id, body);
        if (result.error) {
          sendJson(res, result.status, { error: result.error });
          return true;
        }
        await sendMutationState(res, 200, { player: result.player }, db, options, 'player:updated');
        return true;
      }

      if (method === 'DELETE') {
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
      sendJson(res, 200, { matches: state.matches });
      return true;
    }

    if (pathname === '/api/matches' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await db.createMatch(body);
      if (result.error) {
        sendJson(res, result.status, { error: result.error, code: result.code });
        return true;
      }
      await sendMutationState(res, 201, { match: result.match }, db, options, 'match:created');
      return true;
    }

    if (pathname === '/api/matches/reset' && method === 'POST') {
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

    if (pathname === '/api/settings' && method === 'PATCH') {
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
