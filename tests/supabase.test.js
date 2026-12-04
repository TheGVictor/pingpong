import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import vercelHandler from '../api/index.js';
import { INITIAL_PLAYERS } from '../src/rules.js';

function createMockResponse() {
  let statusCode = 200;
  const chunks = [];

  return {
    writeHead(status) {
      statusCode = status;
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

function createMockPostgrestServer() {
  let nextPlayerId = INITIAL_PLAYERS.length + 1;
  let nextMatchId = 1;

  const state = {
    broadcasts: [],
    players: INITIAL_PLAYERS.map((p, idx) => ({
      id: idx + 1,
      name: p.name,
      nickname: '',
      color: p.color,
      photo_url: '',
      active: true,
      created_at: '2026-12-02T16:40:00Z',
    })),
    matches: [],
    settings: [
      {
        key: 'championship_rules',
        value: {
          pointsToWin: 7,
          pointsPerWin: 3,
          winByTwo: false,
          championshipName: 'WTT - Senac World',
        },
        updated_at: '2026-12-02T16:40:00Z',
      },
    ],
  };

  const server = http.createServer(async (req, res) => {
    assert.equal(req.headers.apikey, 'sb_secret_test_key');
    assert.equal(req.headers.authorization, undefined);

    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf-8');
    const body = rawBody ? JSON.parse(rawBody) : null;

    if (url.pathname === '/realtime/v1/api/broadcast' && req.method === 'POST') {
      state.broadcasts.push(body);
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    const table = url.pathname.replace(/^\/rest\/v1\//, '');
    res.writeHead(200, { 'Content-Type': 'application/json' });

    if (table === 'settings') {
      if (req.method === 'GET') {
        const keyFilter = url.searchParams.get('key');
        const targetKey = keyFilter?.startsWith('eq.') ? keyFilter.slice(3) : 'championship_rules';
        res.end(JSON.stringify(state.settings.filter((s) => s.key === targetKey)));
        return;
      }
      if (req.method === 'POST') {
        const idx = state.settings.findIndex((s) => s.key === body.key);
        if (idx >= 0) state.settings[idx] = body;
        else state.settings.push(body);
        res.end(JSON.stringify([body]));
        return;
      }
      if (req.method === 'DELETE') {
        const keyFilter = url.searchParams.get('key');
        const targetKey = keyFilter?.startsWith('eq.') ? keyFilter.slice(3) : '';
        state.settings = state.settings.filter((s) => s.key !== targetKey);
        res.end(JSON.stringify([]));
        return;
      }
    }

    if (table === 'players') {
      const idFilter = url.searchParams.get('id');
      const eqId = idFilter?.startsWith('eq.') ? Number(idFilter.slice(3)) : null;

      if (req.method === 'GET') {
        const rows = eqId ? state.players.filter((p) => p.id === eqId) : [...state.players];
        res.end(JSON.stringify(rows));
        return;
      }
      if (req.method === 'POST') {
        const items = Array.isArray(body) ? body : [body];
        const inserted = items.map((item) => {
          const row = {
            id: nextPlayerId++,
            name: item.name,
            nickname: item.nickname ?? '',
            color: item.color ?? '#0f4c81',
            photo_url: item.photo_url ?? '',
            active: item.active !== false,
            created_at: item.created_at ?? new Date().toISOString(),
          };
          state.players.push(row);
          return row;
        });
        res.end(JSON.stringify(inserted));
        return;
      }
      if (req.method === 'PATCH') {
        const target = state.players.find((p) => p.id === eqId);
        Object.assign(target, body);
        res.end(JSON.stringify([target]));
        return;
      }
      if (req.method === 'DELETE') {
        if (idFilter === 'gt.0') {
          const removed = [...state.players];
          state.players = [];
          state.matches = [];
          res.end(JSON.stringify(removed));
          return;
        }
        const idx = state.players.findIndex((p) => p.id === eqId);
        const [removed] = state.players.splice(idx, 1);
        state.matches = state.matches.filter(
          (m) => m.player1_id !== eqId && m.player2_id !== eqId,
        );
        res.end(JSON.stringify([removed]));
        return;
      }
    }

    if (table === 'matches') {
      const idFilter = url.searchParams.get('id');
      const eqId = idFilter?.startsWith('eq.') ? Number(idFilter.slice(3)) : null;
      const orFilter = url.searchParams.get('or');

      if (req.method === 'GET') {
        let rows = [...state.matches];
        if (eqId) rows = rows.filter((m) => m.id === eqId);
        if (orFilter) {
          const matchNum = Number(orFilter.match(/\d+/)?.[0]);
          rows = rows.filter((m) => m.player1_id === matchNum || m.player2_id === matchNum);
        }
        res.end(JSON.stringify(rows));
        return;
      }
      if (req.method === 'POST') {
        const items = Array.isArray(body) ? body : [body];
        const inserted = items.map((item) => {
          const row = {
            id: nextMatchId++,
            player1_id: item.player1_id,
            player2_id: item.player2_id,
            score1: item.score1,
            score2: item.score2,
            notes: item.notes ?? '',
            played_at: item.played_at ?? new Date().toISOString(),
            created_at: item.created_at ?? new Date().toISOString(),
          };
          state.matches.push(row);
          return row;
        });
        res.end(JSON.stringify(inserted));
        return;
      }
      if (req.method === 'PATCH') {
        const target = state.matches.find((m) => m.id === eqId);
        Object.assign(target, body);
        res.end(JSON.stringify([target]));
        return;
      }
      if (req.method === 'DELETE') {
        if (idFilter === 'gt.0') {
          const removed = [...state.matches];
          state.matches = [];
          res.end(JSON.stringify(removed));
          return;
        }
        const idx = state.matches.findIndex((m) => m.id === eqId);
        const [removed] = state.matches.splice(idx, 1);
        res.end(JSON.stringify([removed]));
        return;
      }
    }

    if (table === 'doubles_matches') {
      if (req.method === 'GET') {
        res.end(JSON.stringify([]));
        return;
      }
    }

    if (table === 'challenges') {
      if (req.method === 'GET') {
        res.end(JSON.stringify([]));
        return;
      }
    }

    if (!res.headersSent) {
      res.writeHead(404);
    }
    res.end(JSON.stringify({ message: 'Unknown route' }));
  });

  return server;
}

test('Vercel handler integrates with Supabase PostgREST end-to-end', async () => {
  const mockSupabase = createMockPostgrestServer();
  await new Promise((resolve) => mockSupabase.listen(0, '127.0.0.1', resolve));
  const { port } = mockSupabase.address();

  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_key';

  try {
    // 1. State returns storageMode 'supabase' and all 7 initial players
    const stateRes = createMockResponse();
    await vercelHandler(
      createMockRequest({ method: 'GET', url: '/api/index.js?__route=state' }),
      stateRes,
    );
    assert.equal(stateRes.status, 200);
    const initial = stateRes.json();
    assert.equal(initial.storageMode, 'supabase');
    assert.equal(initial.players.length, 7);

    // Unauthenticated mutation is rejected with 401 AUTH_REQUIRED
    const unauthPlayerRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=players',
        body: { name: 'Intruso' },
      }),
      unauthPlayerRes,
    );
    assert.equal(unauthPlayerRes.status, 401);
    assert.equal(unauthPlayerRes.json().code, 'AUTH_REQUIRED');

    // Authenticate user before performing writes
    const enterRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=auth/enter',
        body: { name: 'Gabriel Sancinetti', email: 'gabriel@supa.test' },
      }),
      enterRes,
    );
    assert.equal(enterRes.status, 201);
    const authHeaders = { Authorization: `Bearer ${enterRes.json().token}` };

    // 2. Create player with photoUrl and verify winRate + photoUrl persistence
    const createPlayerRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=players',
        headers: authHeaders,
        body: {
          name: 'Convidado Supabase',
          photoUrl: 'data:image/png;base64,iVBORw0KGgo=',
        },
      }),
      createPlayerRes,
    );
    assert.equal(createPlayerRes.status, 201);
    const createdPlayer = createPlayerRes.json().player;
    assert.equal(createdPlayer.name, 'Convidado Supabase');
    assert.equal(createdPlayer.photoUrl, 'data:image/png;base64,iVBORw0KGgo=');

    // 3. Create match (Gabriel 7 x 3 Harlen -> Gabriel 3 pts, 100% winRate)
    const [gabriel, harlen] = initial.players;
    const matchRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=matches',
        headers: authHeaders,
        body: { player1Id: gabriel.id, player2Id: harlen.id, score1: 7, score2: 3 },
      }),
      matchRes,
    );
    assert.equal(matchRes.status, 201);
    assert.equal(matchRes.json().state.standings[0].championshipPoints, 4);
    assert.equal(matchRes.json().state.standings[1].championshipPoints, 1);
    assert.equal(matchRes.json().state.standings[0].name, 'Gabriel Sancinetti');
    assert.equal(matchRes.json().state.standings[0].winRate, 100);
    const gabrielUpdated = matchRes.json().state.players.find((p) => p.id === gabriel.id);
    assert.equal(gabrielUpdated.winRate, 100);

    // 4. Empty backup import is rejected WITHOUT deleting existing players/matches
    const badImportRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=import',
        headers: authHeaders,
        body: { players: [], matches: [] },
      }),
      badImportRes,
    );
    assert.equal(badImportRes.status, 400);

    const checkStateRes = createMockResponse();
    await vercelHandler(
      createMockRequest({ method: 'GET', url: '/api/index.js?__route=state' }),
      checkStateRes,
    );
    assert.equal(checkStateRes.json().players.length, 8);
    assert.equal(checkStateRes.json().matches.length, 1);

    // 5. Delete player cascades matches cleanly
    const delPlayerRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'DELETE',
        url: `/api/index.js?__route=players/${gabriel.id}`,
        headers: authHeaders,
      }),
      delPlayerRes,
    );
    assert.equal(delPlayerRes.status, 200);
    assert.equal(delPlayerRes.json().removedMatches, 1);
    assert.equal(delPlayerRes.json().state.matches.length, 0);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = prevKey;
    await new Promise((resolve) => mockSupabase.close(resolve));
  }
});

test('createSupabaseStore sends Authorization Bearer header for legacy service_role JWT keys', async () => {
  const { createSupabaseStore } = await import('../src/supabaseStore.js');
  const legacyServer = http.createServer((req, res) => {
    assert.equal(req.headers.apikey, 'eyJ.legacy.jwt');
    assert.equal(req.headers.authorization, 'Bearer eyJ.legacy.jwt');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('[]');
  });

  await new Promise((resolve) => legacyServer.listen(0, '127.0.0.1', resolve));
  const { port } = legacyServer.address();
  try {
    const store = createSupabaseStore({ url: `http://127.0.0.1:${port}`, key: 'eyJ.legacy.jwt' });
    const players = await store.listPlayers();
    assert.deepEqual(players, []);
  } finally {
    await new Promise((resolve) => legacyServer.close(resolve));
  }
});

test('validateSupabaseConfig and handler report clear errors for swapped JWT URL or anon/publishable key', async () => {
  const { validateSupabaseConfig } = await import('../src/supabaseStore.js');

  const encodeJwt = (payload) =>
    `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

  const jwtUrlCheck = validateSupabaseConfig({
    url: encodeJwt({ role: 'anon' }),
    key: 'sb_secret_test_key',
  });
  assert.equal(jwtUrlCheck.valid, false);
  assert.match(jwtUrlCheck.message, /SUPABASE_URL inválida/);
  assert.match(jwtUrlCheck.message, /chave\/token no lugar da URL/);

  const pgUrlCheck = validateSupabaseConfig({
    url: 'postgresql://postgres:pass@db.example.supabase.co:5432/postgres',
    key: 'sb_secret_test_key',
  });
  assert.equal(pgUrlCheck.valid, false);
  assert.match(pgUrlCheck.message, /Project URL HTTPS/);

  const publishableCheck = validateSupabaseConfig({
    url: 'https://example.supabase.co',
    key: 'sb_publishable_123',
  });
  assert.equal(publishableCheck.valid, false);
  assert.match(publishableCheck.message, /chave pública/);

  const anonJwtCheck = validateSupabaseConfig({
    url: 'https://example.supabase.co',
    key: encodeJwt({ role: 'anon' }),
  });
  assert.equal(anonJwtCheck.valid, false);
  assert.match(anonJwtCheck.message, /anon\/publishable/);

  const serviceJwtCheck = validateSupabaseConfig({
    url: 'https://example.supabase.co/',
    key: encodeJwt({ role: 'service_role' }),
  });
  assert.equal(serviceJwtCheck.valid, true);
  assert.equal(serviceJwtCheck.url, 'https://example.supabase.co');

  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_URL = encodeJwt({ role: 'anon' });
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_key';
  try {
    const res = createMockResponse();
    await vercelHandler(createMockRequest({ url: '/api/index.js?__route=state' }), res);
    assert.equal(res.status, 500);
    assert.match(res.json().error, /SUPABASE_URL inválida/);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = prevKey;
  }
});

test('Supabase Realtime config, revision check, and broadcast push work cleanly', async () => {
  const { getSupabaseRealtimeConfig } = await import('../src/supabaseStore.js');

  assert.equal(
    getSupabaseRealtimeConfig({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_secret_never_leak',
    }),
    null,
  );

  const validRealtime = getSupabaseRealtimeConfig({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_safe',
  });
  assert.equal(validRealtime.mode, 'supabase');
  assert.equal(validRealtime.publishableKey, 'sb_publishable_safe');

  const mockSupabase = createMockPostgrestServer();
  await new Promise((resolve) => mockSupabase.listen(0, '127.0.0.1', resolve));
  const { port } = mockSupabase.address();

  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevPub = process.env.SUPABASE_PUBLISHABLE_KEY;
  process.env.SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_key';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';

  try {
    const initialRes = createMockResponse();
    await vercelHandler(createMockRequest({ url: '/api/index.js?__route=state' }), initialRes);
    assert.equal(initialRes.status, 200);
    assert.equal(initialRes.json().realtime.mode, 'supabase');

    // User onboarding + authenticated match attribution + revision sync in Supabase mode
    const enterRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=auth/enter',
        body: { name: 'Aneska', email: 'aneska@pingpong.com' },
      }),
      enterRes,
    );
    assert.equal(enterRes.status, 201);
    const token = enterRes.json().token;
    assert.ok(token);

    const [p1, p2] = initialRes.json().players;
    const matchRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=matches',
        headers: { Authorization: `Bearer ${token}` },
        body: { player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 0 },
      }),
      matchRes,
    );
    assert.equal(matchRes.status, 201);
    assert.equal(matchRes.json().match.addedByName, 'Aneska');
    const revAfterMatch = matchRes.json().state.revision;
    assert.match(revAfterMatch, /^db:/);

    const fastCheckRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        url: `/api/index.js?__route=state&rev=${encodeURIComponent(revAfterMatch)}`,
      }),
      fastCheckRes,
    );
    assert.equal(fastCheckRes.status, 200);
    assert.equal(fastCheckRes.json().unchanged, true);
    assert.equal(fastCheckRes.json().revision, revAfterMatch);

    const attributedMatchRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=matches',
        headers: { Authorization: `Bearer ${token}` },
        body: { player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 5 },
      }),
      attributedMatchRes,
    );
    assert.equal(attributedMatchRes.status, 201);
    assert.equal(attributedMatchRes.json().match.addedByName, 'Aneska');
    assert.equal(attributedMatchRes.json().state.matches[0].addedByName, 'Aneska');

    // Valid import preserves attribution metadata
    const importRes = createMockResponse();
    await vercelHandler(
      createMockRequest({
        method: 'POST',
        url: '/api/index.js?__route=import',
        headers: { Authorization: `Bearer ${token}` },
        body: {
          settings: initialRes.json().settings,
          players: [p1, p2],
          matches: [
            {
              id: 99,
              player1Id: p1.id,
              player2Id: p2.id,
              score1: 7,
              score2: 2,
              addedByName: 'Harlen',
            },
          ],
        },
      }),
      importRes,
    );
    assert.equal(importRes.status, 200);
    assert.equal(importRes.json().state.matches[0].addedByName, 'Harlen');
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = prevKey;
    if (prevPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
    else process.env.SUPABASE_PUBLISHABLE_KEY = prevPub;
    await new Promise((resolve) => mockSupabase.close(resolve));
  }
});
