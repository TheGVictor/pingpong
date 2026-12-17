import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { createAppServer } from '../src/server.js';

const EXPECTED_INITIAL_PLAYERS = [
  'Gabriel Sancinetti',
  'Harlen Mendes',
  'Leonardo Magalhães',
  'Iuri Hidalgo',
  'Aneska Karina',
  'Bruno Grun',
  'João Victor',
];

async function startTestServer() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingpong-test-'));
  const dbPath = path.join(tempDir, 'test.db');
  const { server } = createAppServer({ dbPath });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    dbPath,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

async function apiFetch(baseUrl, pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const body = await res.json();
  return { status: res.status, headers: res.headers, body };
}

async function enterAuthSession(
  baseUrl,
  { name = 'Gabriel Sancinetti', email = 'gabriel@test.local', password = '' } = {},
) {
  const res = await apiFetch(baseUrl, '/api/auth/enter', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(res.status === 200 || res.status === 201, true);
  assert.ok(res.body.token);
  return {
    token: res.body.token,
    user: res.body.user,
    headers: { Authorization: `Bearer ${res.body.token}` },
  };
}

test('seeds all 7 initial players, supports full player & match CRUD, and persists cleanly', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Verify initial seed, default rules, and security headers
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    assert.equal(initial.status, 200);
    assert.equal(initial.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(initial.headers.get('x-frame-options'), 'DENY');
    assert.deepEqual(
      initial.body.players.map((p) => p.name),
      EXPECTED_INITIAL_PLAYERS,
    );
    assert.equal(initial.body.settings.pointsToWin, 7);
    assert.equal(initial.body.settings.pointsPerWin, 3);

    const auth = await enterAuthSession(ctx.baseUrl);

    // 2. Player CRUD: create, duplicate check, update, delete
    const createdPlayer = await apiFetch(ctx.baseUrl, '/api/players', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({ name: 'Lucas Teste', nickname: 'Canhoto' }),
    });
    assert.equal(createdPlayer.status, 201);
    assert.equal(createdPlayer.body.player.name, 'Lucas Teste');
    assert.equal(createdPlayer.body.player.nickname, 'Canhoto');

    const dupPlayer = await apiFetch(ctx.baseUrl, '/api/players', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({ name: '  gabriel sancinetti ' }),
    });
    assert.equal(dupPlayer.status, 409);

    const updatedPlayer = await apiFetch(
      ctx.baseUrl,
      `/api/players/${createdPlayer.body.player.id}`,
      {
        method: 'PATCH',
        headers: auth.headers,
        body: JSON.stringify({
          name: 'Lucas Editado',
          active: false,
          photoUrl: 'https://example.com/lucas.jpg',
        }),
      },
    );
    assert.equal(updatedPlayer.status, 200);
    assert.equal(updatedPlayer.body.player.name, 'Lucas Editado');
    assert.equal(updatedPlayer.body.player.active, false);
    assert.equal(updatedPlayer.body.player.photoUrl, 'https://example.com/lucas.jpg');

    const deletedPlayer = await apiFetch(
      ctx.baseUrl,
      `/api/players/${createdPlayer.body.player.id}`,
      { method: 'DELETE', headers: auth.headers },
    );
    assert.equal(deletedPlayer.status, 200);
    assert.equal(deletedPlayer.body.state.players.length, 7);

    // 3. Match CRUD and standings recalculation (1 victory = 3 pts, 7-point match)
    const gabriel = initial.body.players.find((p) => p.name === 'Gabriel Sancinetti');
    const harlen = initial.body.players.find((p) => p.name === 'Harlen Mendes');
    const aneska = initial.body.players.find((p) => p.name === 'Aneska Karina');

    const badMatch = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({
        player1Id: gabriel.id,
        player2Id: harlen.id,
        score1: 6,
        score2: 4,
      }),
    });
    assert.equal(badMatch.status, 400);

    const match1 = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({
        player1Id: gabriel.id,
        player2Id: harlen.id,
        score1: 7,
        score2: 4,
        notes: '1º Turno',
      }),
    });
    assert.equal(match1.status, 201);
    assert.equal(match1.body.state.standings[0].name, 'Gabriel Sancinetti');
    assert.equal(match1.body.state.standings[0].championshipPoints, 4);
    assert.equal(match1.body.state.standings[1].name, 'Harlen Mendes');
    assert.equal(match1.body.state.standings[1].championshipPoints, 1);
    assert.equal(match1.body.state.standings[0].pointDiff, 3);

    // Matches that went up to 11 points are accepted even under default 7-point direct settings
    const matchTo11 = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({
        player1Id: aneska.id,
        player2Id: gabriel.id,
        score1: 11,
        score2: 9,
      }),
    });
    assert.equal(matchTo11.status, 201);
    const delMatchTo11 = await apiFetch(ctx.baseUrl, `/api/matches/${matchTo11.body.match.id}`, {
      method: 'DELETE',
      headers: auth.headers,
    });
    assert.equal(delMatchTo11.status, 200);

    // Edit match1 so Harlen wins 7x5 instead
    const editedMatch = await apiFetch(ctx.baseUrl, `/api/matches/${match1.body.match.id}`, {
      method: 'PATCH',
      headers: auth.headers,
      body: JSON.stringify({ score1: 5, score2: 7 }),
    });
    assert.equal(editedMatch.status, 200);
    assert.equal(editedMatch.body.state.standings[0].name, 'Harlen Mendes');
    assert.equal(editedMatch.body.state.standings[0].championshipPoints, 4);

    // Enable win-by-two rule and record 9x7
    const settingsRes = await apiFetch(ctx.baseUrl, '/api/settings', {
      method: 'PATCH',
      headers: auth.headers,
      body: JSON.stringify({ winByTwo: true }),
    });
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.body.settings.winByTwo, true);

    const match2 = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({
        player1Id: aneska.id,
        player2Id: gabriel.id,
        score1: 9,
        score2: 7,
      }),
    });
    assert.equal(match2.status, 201);

    // Delete match2 and confirm standings drop Aneska back to 0
    const delMatch2 = await apiFetch(ctx.baseUrl, `/api/matches/${match2.body.match.id}`, {
      method: 'DELETE',
      headers: auth.headers,
    });
    assert.equal(delMatch2.status, 200);
    const aneskaRow = delMatch2.body.state.standings.find((s) => s.playerId === aneska.id);
    assert.equal(aneskaRow.championshipPoints, 0);

    // Delete an initial player and ensure reopening the DB doesn't re-seed them
    const bruno = initial.body.players.find((p) => p.name === 'Bruno Grun');
    await apiFetch(ctx.baseUrl, `/api/players/${bruno.id}`, {
      method: 'DELETE',
      headers: auth.headers,
    });

    const { server: server2 } = createAppServer({ dbPath: ctx.dbPath });
    await new Promise((resolve) => server2.listen(0, '127.0.0.1', resolve));
    try {
      const port2 = server2.address().port;
      const reopened = await apiFetch(`http://127.0.0.1:${port2}`, '/api/state');
      assert.equal(reopened.body.players.length, 6);
      assert.equal(
        reopened.body.players.some((p) => p.name === 'Bruno Grun'),
        false,
      );
    } finally {
      await new Promise((resolve) => server2.close(resolve));
    }
  } finally {
    await ctx.close();
  }
});

test('reset matches requires explicit confirmation and preserves players', async () => {
  const ctx = await startTestServer();
  try {
    const auth = await enterAuthSession(ctx.baseUrl);
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const [p1, p2] = initial.body.players;

    await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({ player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 3 }),
    });

    const unconfirmed = await apiFetch(ctx.baseUrl, '/api/matches/reset', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({ confirm: false }),
    });
    assert.equal(unconfirmed.status, 400);

    const confirmed = await apiFetch(ctx.baseUrl, '/api/matches/reset', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.removedCount, 1);
    assert.equal(confirmed.body.state.matches.length, 0);
    assert.equal(confirmed.body.state.players.length, 7);
  } finally {
    await ctx.close();
  }
});

test('serves mobile-first static assets and blocks path traversal', async () => {
  const ctx = await startTestServer();
  try {
    const htmlRes = await fetch(`${ctx.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlRes.headers.get('x-frame-options'), 'DENY');
    assert.match(htmlRes.headers.get('content-type'), /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /WTT - Senac World/);
    assert.match(html, /id="open-scoring-info-btn"/);

    const cssRes = await fetch(`${ctx.baseUrl}/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type'), /text\/css/);

    const jsRes = await fetch(`${ctx.baseUrl}/js/app.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get('content-type'), /application\/javascript/);

    const manifestRes = await fetch(`${ctx.baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifestJson = await manifestRes.json();
    assert.equal(
      manifestJson.icons.some((icon) => icon.src === '/icon-512.png' && icon.sizes === '512x512'),
      true,
    );

    const pngRes = await fetch(`${ctx.baseUrl}/apple-touch-icon.png`);
    assert.equal(pngRes.status, 200);
    assert.match(pngRes.headers.get('content-type'), /image\/png/);

    const traversalRes = await fetch(`${ctx.baseUrl}/..%2Fpackage.json`);
    assert.equal(traversalRes.status, 403);
  } finally {
    await ctx.close();
  }
});

test('GET /api/h2h returns head-to-head stats for two players', async () => {
  const ctx = await startTestServer();
  try {
    const auth = await enterAuthSession(ctx.baseUrl);
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const [p1, p2] = initial.body.players;

    await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({ player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 2 }),
    });

    const h2h = await apiFetch(ctx.baseUrl, `/api/h2h?playerA=${p1.id}&playerB=${p2.id}`);
    assert.equal(h2h.status, 200);
    assert.equal(h2h.body.totalMatches, 1);
    assert.equal(h2h.body.winsA, 1);
    assert.equal(h2h.body.winsB, 0);
  } finally {
    await ctx.close();
  }
});

test('POST /api/import restores players, matches, and settings from JSON backup and rejects empty imports', async () => {
  const ctx = await startTestServer();
  try {
    const auth = await enterAuthSession(ctx.baseUrl);
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const [p1, p2] = initial.body.players;

    // Invalid empty backup must fail WITHOUT wiping existing players
    const rejectedImport = await apiFetch(ctx.baseUrl, '/api/import', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({
        settings: initial.body.settings,
        players: [],
        matches: [],
      }),
    });
    assert.equal(rejectedImport.status, 400);

    const afterRejected = await apiFetch(ctx.baseUrl, '/api/state');
    assert.equal(afterRejected.body.players.length, 7);

    const imported = await apiFetch(ctx.baseUrl, '/api/import', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({
        settings: { pointsToWin: 7, pointsPerWin: 3, winByTwo: false, championshipName: 'Copa Escritório' },
        players: [p1, p2],
        matches: [{ id: 10, player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 5, addedByName: 'Harlen' }],
      }),
    });
    assert.equal(imported.status, 200);
    assert.equal(imported.body.importedPlayers, 2);
    assert.equal(imported.body.importedMatches, 1);
    assert.equal(imported.body.state.settings.championshipName, 'Copa Escritório');
    assert.equal(imported.body.state.standings[0].championshipPoints, 4);
    assert.equal(imported.body.state.standings[1].championshipPoints, 1);
    assert.equal(imported.body.state.matches[0].addedByName, 'Harlen');
  } finally {
    await ctx.close();
  }
});

test('supports lightweight ?rev= sync checks and real-time SSE stream on local server', async () => {
  const ctx = await startTestServer();
  try {
    const auth = await enterAuthSession(ctx.baseUrl);
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    assert.ok(initial.body.revision);
    assert.equal(initial.body.realtime?.mode, 'sse');

    const unchanged = await apiFetch(
      ctx.baseUrl,
      `/api/state?rev=${encodeURIComponent(initial.body.revision)}`,
    );
    assert.equal(unchanged.status, 200);
    assert.equal(unchanged.body.unchanged, true);
    assert.equal(unchanged.body.revision, initial.body.revision);

    const abortCtrl = new AbortController();
    const sseRes = await fetch(`${ctx.baseUrl}/api/events`, { signal: abortCtrl.signal });
    assert.equal(sseRes.status, 200);
    assert.equal(sseRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(sseRes.headers.get('content-type'), /text\/event-stream/);

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const waitForEvent = async (eventName) => {
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        if (buffer.includes(`event: ${eventName}`)) return buffer;
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
      return buffer;
    };

    await waitForEvent('connected');

    const [p1, p2] = initial.body.players;
    const created = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers: auth.headers,
      body: JSON.stringify({ player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 0 }),
    });
    assert.equal(created.status, 201);
    assert.notEqual(created.body.state.revision, initial.body.revision);

    const sseText = await waitForEvent('state-changed');
    assert.match(sseText, /event: state-changed/);
    assert.match(sseText, /match:created/);

    abortCtrl.abort();
    await reader.cancel().catch(() => {});
  } finally {
    await ctx.close();
  }
});

test('supports name/email entry, profile editing with password, and match creator attribution', async () => {
  const ctx = await startTestServer();
  try {
    const enterRes = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Harlen', email: 'harlen@pingpong.com' }),
    });
    assert.equal(enterRes.status, 201);
    assert.equal(enterRes.body.isNew, true);
    assert.equal(enterRes.body.user.name, 'Harlen');
    assert.equal(enterRes.body.user.hasPassword, false);
    const harlenPlayer = enterRes.body.state.players.find((p) => p.name === 'Harlen Mendes');
    assert.equal(enterRes.body.user.linkedPlayerId, harlenPlayer.id);
    const token = enterRes.body.token;

    // Create match while authenticated -> stamps addedByName
    const gabriel = enterRes.body.state.players.find((p) => p.name === 'Gabriel Sancinetti');
    const createdMatch = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ player1Id: harlenPlayer.id, player2Id: gabriel.id, score1: 7, score2: 4 }),
    });
    assert.equal(createdMatch.status, 201);
    assert.equal(createdMatch.body.match.addedByName, 'Harlen');
    assert.equal(createdMatch.body.state.matches[0].addedByName, 'Harlen');

    // Edit profile: update name and define a password
    const editRes = await apiFetch(ctx.baseUrl, '/api/auth/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'Harlen Silva',
        newPassword: 'secret123',
        syncPlayerProfile: true,
      }),
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.user.name, 'Harlen Silva');
    assert.equal(editRes.body.user.hasPassword, true);
    assert.equal(
      editRes.body.state.players.some((p) => p.id === harlenPlayer.id && p.name === 'Harlen Silva'),
      true,
    );

    // Re-entering without password is rejected with requiresPassword
    const missingPass = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ email: 'harlen@pingpong.com' }),
    });
    assert.equal(missingPass.status, 401);
    assert.equal(missingPass.body.requiresPassword, true);

    // Re-entering with valid password succeeds
    const validLogin = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ email: 'harlen@pingpong.com', password: 'secret123' }),
    });
    assert.equal(validLogin.status, 200);
    assert.equal(validLogin.body.isNew, false);
    assert.equal(validLogin.body.user.name, 'Harlen Silva');

    // Format helper matches Portuguese timestamp expectation
    const { formatAddedTimestamp } = await import('../public/js/format.js');
    const formatted = formatAddedTimestamp('2026-12-03T10:35:00');
    assert.match(formatted, /^às \d{2}h\d{2}min, \d{2}\/\d{2}$/);
  } finally {
    await ctx.close();
  }
});

test('enforces authentication on mutations, verifies passwordless re-entry names, rate-limits bad logins, and strips prototype keys', async () => {
  const ctx = await startTestServer();
  try {
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const [p1, p2] = initial.body.players;

    // 1. Every mutating endpoint requires authentication
    const protectedRequests = [
      ['/api/players', 'POST', { name: 'Sem Login' }],
      ['/api/matches', 'POST', { player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 0 }],
      ['/api/settings', 'PATCH', { winByTwo: true }],
      ['/api/matches/reset', 'POST', { confirm: true }],
      ['/api/import', 'POST', { players: [p1], matches: [] }],
    ];
    for (const [route, method, payload] of protectedRequests) {
      const unauth = await apiFetch(ctx.baseUrl, route, {
        method,
        body: JSON.stringify(payload),
      });
      assert.equal(unauth.status, 401, `${method} ${route} should require auth`);
      assert.equal(unauth.body.code, 'AUTH_REQUIRED');
    }

    // 2. Passwordless email re-entry rejects mismatched names
    await enterAuthSession(ctx.baseUrl, {
      name: 'Leonardo Magalhães',
      email: 'leo-protect@test.local',
    });
    const mismatch = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Outra Pessoa', email: 'leo-protect@test.local' }),
    });
    assert.equal(mismatch.status, 401);

    // 3. Repeated wrong password attempts hit rate limiter (429)
    await enterAuthSession(ctx.baseUrl, {
      name: 'Bruno Grun',
      email: 'ratelimit-protect@test.local',
      password: 'correta123',
    });
    for (let i = 0; i < 6; i += 1) {
      const attempt = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Bruno Grun',
          email: 'ratelimit-protect@test.local',
          password: `errada-${i}`,
        }),
      });
      assert.equal(attempt.status, 401);
    }
    const blocked = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bruno Grun',
        email: 'ratelimit-protect@test.local',
        password: 'correta123',
      }),
    });
    assert.equal(blocked.status, 429);

    // 4. Prototype-pollution payloads are sanitized cleanly
    const auth = await enterAuthSession(ctx.baseUrl, {
      name: 'Iuri Hidalgo',
      email: 'iuri-clean@test.local',
    });
    const pollutedRes = await apiFetch(ctx.baseUrl, '/api/players', {
      method: 'POST',
      headers: auth.headers,
      body: '{"name":"Seguro Teste","__proto__":{"polluted":true}}',
    });
    assert.equal(pollutedRes.status, 201);
    assert.equal(({}).polluted, undefined);
  } finally {
    await ctx.close();
  }
});

function rawHttpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
  });
}

test('supports gzip compression and ETag 304 validation on API state and static assets', async () => {
  const ctx = await startTestServer();
  try {
    const compressedState = await rawHttpGet(`${ctx.baseUrl}/api/state`, {
      'Accept-Encoding': 'gzip',
    });
    assert.equal(compressedState.status, 200);
    assert.equal(compressedState.headers['content-encoding'], 'gzip');
    assert.ok(compressedState.headers.etag);
    const parsedState = JSON.parse(zlib.gunzipSync(compressedState.body).toString('utf8'));
    assert.equal(parsedState.players.length, 7);

    const notModifiedState = await rawHttpGet(`${ctx.baseUrl}/api/state`, {
      'If-None-Match': compressedState.headers.etag,
    });
    assert.equal(notModifiedState.status, 304);
    assert.equal(notModifiedState.body.length, 0);

    const compressedCss = await rawHttpGet(`${ctx.baseUrl}/styles.css`, {
      'Accept-Encoding': 'gzip',
    });
    assert.equal(compressedCss.status, 200);
    assert.equal(compressedCss.headers['content-encoding'], 'gzip');
    assert.ok(compressedCss.headers.etag);
    assert.ok(zlib.gunzipSync(compressedCss.body).toString('utf8').length > 512);

    const notModifiedCss = await rawHttpGet(`${ctx.baseUrl}/styles.css`, {
      'If-None-Match': compressedCss.headers.etag,
    });
    assert.equal(notModifiedCss.status, 304);
    assert.equal(notModifiedCss.body.length, 0);
  } finally {
    await ctx.close();
  }
});

test('prevents second Bruno from conflicting with or hijacking existing Bruno Grun on signup', async () => {
  const ctx = await startTestServer();
  try {
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const brunoGrun = initial.body.players.find((p) => p.name === 'Bruno Grun');
    assert.ok(brunoGrun);

    // 1. Another Bruno with a different surname must NOT match Bruno Grun
    const secondBruno = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bruno Silva', email: 'bruno.silva@test.local' }),
    });
    assert.equal(secondBruno.status, 201);
    assert.equal(secondBruno.body.user.linkedPlayerId, null);

    // 2. Real Bruno Grun signing up later still matches his unclaimed player card
    const realBruno = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bruno Grun', email: 'bruno.grun@test.local' }),
    });
    assert.equal(realBruno.status, 201);
    assert.equal(realBruno.body.user.linkedPlayerId, brunoGrun.id);

    // 3. A third user typing just "Bruno" after Bruno Grun was already claimed gets linkedPlayerId: null
    const thirdBruno = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bruno', email: 'bruno.terceiro@test.local' }),
    });
    assert.equal(thirdBruno.status, 201);
    assert.equal(thirdBruno.body.user.linkedPlayerId, null);

    // Bruno Silva creating his own player card works cleanly without overwriting Bruno Grun
    const addPlayer = await apiFetch(ctx.baseUrl, '/api/players', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secondBruno.body.token}` },
      body: JSON.stringify({ name: 'Bruno Silva' }),
    });
    assert.equal(addPlayer.status, 201);
    assert.equal(
      addPlayer.body.state.players.some((p) => p.id === brunoGrun.id && p.name === 'Bruno Grun'),
      true,
    );
    assert.equal(
      addPlayer.body.state.players.some((p) => p.name === 'Bruno Silva'),
      true,
    );
  } finally {
    await ctx.close();
  }
});

test('PATCH /api/auth/profile blocks linking/overwriting another player card (claimed or distinct full name)', async () => {
  const ctx = await startTestServer();
  try {
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const brunoGrun = initial.body.players.find((p) => p.name === 'Bruno Grun');
    assert.ok(brunoGrun);

    // 1. Bruno Bucci signs in and creates his own card
    const bucciAuth = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bruno Bucci', email: 'bruno.bucci@test.local' }),
    });
    assert.equal(bucciAuth.status, 201);
    assert.equal(bucciAuth.body.user.linkedPlayerId, null);

    // 2. Trying to link unclaimed Bruno Grun via PATCH /api/auth/profile is blocked (409)
    const hijackUnclaimed = await apiFetch(ctx.baseUrl, '/api/auth/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${bucciAuth.body.token}` },
      body: JSON.stringify({
        name: 'Bruno Bucci',
        linkedPlayerId: brunoGrun.id,
        syncPlayerProfile: true,
      }),
    });
    assert.equal(hijackUnclaimed.status, 409);

    // Verify Bruno Grun remained intact and unclaimed so the real Bruno Grun can claim it
    const afterAttempt = await apiFetch(ctx.baseUrl, '/api/state');
    const preservedGrun = afterAttempt.body.players.find((p) => p.id === brunoGrun.id);
    assert.equal(preservedGrun?.name, 'Bruno Grun');

    const grunAuth = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bruno Grun', email: 'bruno.grun@test.local' }),
    });
    assert.equal(grunAuth.status, 201);
    assert.equal(grunAuth.body.user.linkedPlayerId, brunoGrun.id);

    // 3. Trying to link already-claimed Bruno Grun returns 409 claimed error
    const hijackClaimed = await apiFetch(ctx.baseUrl, '/api/auth/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${bucciAuth.body.token}` },
      body: JSON.stringify({
        name: 'Bruno Bucci',
        linkedPlayerId: brunoGrun.id,
        syncPlayerProfile: true,
      }),
    });
    assert.equal(hijackClaimed.status, 409);
    assert.match(hijackClaimed.body.error, /vinculado a outra conta/i);

    // 4. Bruno Bucci creates and links his own separate player card safely
    const createBucci = await apiFetch(ctx.baseUrl, '/api/players', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bucciAuth.body.token}` },
      body: JSON.stringify({ name: 'Bruno Bucci' }),
    });
    assert.equal(createBucci.status, 201);
    const bucciPlayer = createBucci.body.player;
    assert.ok(bucciPlayer?.id);

    const linkOwn = await apiFetch(ctx.baseUrl, '/api/auth/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${bucciAuth.body.token}` },
      body: JSON.stringify({
        name: 'Bruno Bucci',
        linkedPlayerId: bucciPlayer.id,
        syncPlayerProfile: true,
      }),
    });
    assert.equal(linkOwn.status, 200);
    assert.equal(linkOwn.body.user.linkedPlayerId, bucciPlayer.id);

    const finalState = await apiFetch(ctx.baseUrl, '/api/state');
    assert.equal(finalState.body.players.find((p) => p.id === brunoGrun.id)?.name, 'Bruno Grun');
    assert.equal(finalState.body.players.find((p) => p.id === bucciPlayer.id)?.name, 'Bruno Bucci');
  } finally {
    await ctx.close();
  }
});
