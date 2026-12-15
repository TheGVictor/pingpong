import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import vercelHandler from '../api/index.js';

function createMockResponse() {
  let statusCode = 200;
  let headers = {};
  const chunks = [];

  return {
    writeHead(status, hdrs = {}) {
      statusCode = status;
      headers = hdrs;
    },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    },
    json() {
      return JSON.parse(Buffer.concat(chunks).toString('utf-8'));
    },
    get status() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
  };
}

function createMockRequest({ method = 'GET', url, body, headers = {} }) {
  return {
    method,
    url,
    headers: { host: 'pingpong.vercel.app', ...headers },
    body,
  };
}

function withoutCloudEnv(fn) {
  const keys = [
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SECRET_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
  ];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });
}

test('Vercel handler signals browser-fallback cleanly when cloud env vars are absent', async () => {
  await withoutCloudEnv(async () => {
    const req = createMockRequest({ url: '/api?__route=state' });
    const res = createMockResponse();
    await vercelHandler(req, res);

    assert.equal(res.status, 200);
    const data = res.json();
    assert.equal(data.storageMode, 'browser-fallback');
    assert.equal(data.unconfigured, true);
    assert.equal(data.diagnostics.hasSupabaseUrl, false);
    assert.equal(data.diagnostics.hasSupabaseSecretKey, false);
  });
});

test('Vercel handler works end-to-end with Upstash Redis REST API and __route rewrite', async () => {
  const kvStore = new Map();
  const mockRedis = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer test-token');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const [cmd, key, value] = JSON.parse(Buffer.concat(chunks).toString('utf-8'));

    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (cmd === 'GET') {
      res.end(JSON.stringify({ result: kvStore.has(key) ? kvStore.get(key) : null }));
    } else if (cmd === 'SET') {
      kvStore.set(key, value);
      res.end(JSON.stringify({ result: 'OK' }));
    } else {
      res.end(JSON.stringify({ error: 'unsupported' }));
    }
  });

  await new Promise((resolve) => mockRedis.listen(0, '127.0.0.1', resolve));
  const { port } = mockRedis.address();

  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${port}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';

  try {
    // 1. Initial GET /api/state seeds all 7 players in cloud store
    const resState = createMockResponse();
    await vercelHandler(
      createMockRequest({ method: 'GET', url: '/api/index.js?__route=state' }),
      resState,
    );
    assert.equal(resState.status, 200);
    const initial = resState.json();
    assert.equal(initial.storageMode, 'cloud');
    assert.equal(initial.players.length, 7);

    // Unauthenticated mutation returns 401 AUTH_REQUIRED
    const unauthCreateRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=players',
        body: { name: 'Nao Autorizado' },
      }),
      unauthCreateRes,
    );
    assert.equal(unauthCreateRes.status, 401);
    assert.equal(unauthCreateRes.json().code, 'AUTH_REQUIRED');

    // Authenticate first to obtain session Bearer token
    const enterRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=auth/enter',
        body: { name: 'Gabriel', email: 'gabriel@cloud.test' },
      }),
      enterRes,
    );
    assert.equal(enterRes.status, 201);
    const authHeaders = { Authorization: `Bearer ${enterRes.json().token}` };

    // 2. POST /api/players with pre-parsed req.body (Vercel Node behavior)
    const resCreatePlayer = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=players',
        headers: authHeaders,
        body: { name: 'Novo Nuvem' },
      }),
      resCreatePlayer,
    );
    assert.equal(resCreatePlayer.status, 201);
    assert.equal(resCreatePlayer.json().state.players.length, 8);

    // 3. POST /api/matches awards 3 championship points
    const [p1, p2] = initial.players;
    const resCreateMatch = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=matches',
        headers: authHeaders,
        body: { player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 4 },
      }),
      resCreateMatch,
    );
    assert.equal(resCreateMatch.status, 201);
    assert.equal(resCreateMatch.json().state.standings[0].championshipPoints, 4);
    assert.equal(resCreateMatch.json().state.standings[1].championshipPoints, 1);
    assert.equal(resCreateMatch.json().state.matches.length, 1);

    // 4. GET /api/h2h preserves query params after __route extraction
    const resH2H = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'GET',
        url: `/api/index.js?__route=h2h&playerA=${p1.id}&playerB=${p2.id}`,
      }),
      resH2H,
    );
    assert.equal(resH2H.status, 200);
    assert.equal(resH2H.json().winsA, 1);
  } finally {
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    await new Promise((resolve) => mockRedis.close(resolve));
  }
});

test('browserRepo seeds 7 players and runs full CRUD offline via localStorage', async () => {
  const storeMap = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
      setItem: (k, v) => storeMap.set(k, String(v)),
      removeItem: (k) => storeMap.delete(k),
    },
  };

  try {
    const { createBrowserStore } = await import('../public/js/browserRepo.js');
    const browserRepo = createBrowserStore();
    const initial = await browserRepo.getState();
    assert.equal(initial.storageMode, 'browser');
    assert.equal(initial.players.length, 7);

    const auth = await browserRepo.enterAuth({ name: 'Harlen', email: 'harlen@local.test' });
    assert.equal(auth.user.name, 'Harlen');

    // Second Bruno with surname must not match Bruno Grun offline either
    const bruno2 = await browserRepo.enterAuth({ name: 'Bruno Silva', email: 'bruno2@local.test' });
    assert.equal(bruno2.user.linkedPlayerId, null);

    // After Harlen is logged in, switch to Bruno Grun then verify a plain "Bruno" cannot hijack claimed Bruno Grun
    const brunoGrunPlayer = initial.players.find((p) => p.name === 'Bruno Grun');
    const bruno1 = await browserRepo.enterAuth({ name: 'Bruno Grun', email: 'bruno1@local.test' });
    assert.equal(bruno1.user.linkedPlayerId, brunoGrunPlayer.id);
    const bruno3 = await browserRepo.enterAuth({ name: 'Bruno', email: 'bruno3@local.test' });
    assert.equal(bruno3.user.linkedPlayerId, null);
    await browserRepo.enterAuth({ name: 'Harlen', email: 'harlen@local.test' });

    const [p1, p2] = initial.players;
    const afterMatch = await browserRepo.createMatch({
      player1Id: p1.id,
      player2Id: p2.id,
      score1: 7,
      score2: 3,
    });
    assert.equal(afterMatch.state.standings[0].championshipPoints, 4);
    assert.equal(afterMatch.state.standings[1].championshipPoints, 1);
    assert.equal(afterMatch.state.matches.length, 1);
    assert.equal(afterMatch.match.addedByName, 'Harlen');

    const updated = await browserRepo.updateProfile({ name: 'Harlen M.', newPassword: 'abcd' });
    assert.equal(updated.user.hasPassword, true);

    const created = await browserRepo.createPlayer({ name: 'Novo Local' });
    assert.equal(created.state.players.length, 8);

    // Offline challenge flow: create (player 1 -> 2), accept as Harlen (player 2), resolve with +5 / -1
    const ch = await browserRepo.createChallenge({ challengerId: p1.id, challengedId: p2.id });
    assert.equal(ch.challenge.acceptanceStatus, 'pending');
    const acc = await browserRepo.acceptChallenge(ch.challenge.id);
    assert.equal(acc.challenge.acceptanceStatus, 'accepted');
    const chPlayed = await browserRepo.createMatch({
      player1Id: p1.id,
      player2Id: p2.id,
      score1: 7,
      score2: 2,
    });
    assert.equal(
      chPlayed.state.challenges.find((c) => c.id === ch.challenge.id).status,
      'completed',
    );
    assert.equal(
      chPlayed.state.standings.find((s) => s.playerId === p1.id).championshipPoints,
      9,
    );
    assert.equal(
      chPlayed.state.standings.find((s) => s.playerId === p2.id).championshipPoints,
      0,
    );
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});
