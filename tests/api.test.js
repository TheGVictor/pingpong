import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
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
  return { status: res.status, body };
}

test('seeds all 7 initial players, supports full player & match CRUD, and persists cleanly', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Verify initial seed and default championship rules
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    assert.equal(initial.status, 200);
    assert.deepEqual(
      initial.body.players.map((p) => p.name),
      EXPECTED_INITIAL_PLAYERS,
    );
    assert.equal(initial.body.settings.pointsToWin, 7);
    assert.equal(initial.body.settings.pointsPerWin, 3);

    // 2. Player CRUD: create, duplicate check, update, delete
    const createdPlayer = await apiFetch(ctx.baseUrl, '/api/players', {
      method: 'POST',
      body: JSON.stringify({ name: 'Lucas Teste', nickname: 'Canhoto' }),
    });
    assert.equal(createdPlayer.status, 201);
    assert.equal(createdPlayer.body.player.name, 'Lucas Teste');
    assert.equal(createdPlayer.body.player.nickname, 'Canhoto');

    const dupPlayer = await apiFetch(ctx.baseUrl, '/api/players', {
      method: 'POST',
      body: JSON.stringify({ name: '  gabriel sancinetti ' }),
    });
    assert.equal(dupPlayer.status, 409);

    const updatedPlayer = await apiFetch(
      ctx.baseUrl,
      `/api/players/${createdPlayer.body.player.id}`,
      {
        method: 'PATCH',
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
      { method: 'DELETE' },
    );
    assert.equal(deletedPlayer.status, 200);
    assert.equal(deletedPlayer.body.state.players.length, 7);

    // 3. Match CRUD and standings recalculation (1 victory = 3 pts, 7-point match)
    const gabriel = initial.body.players.find((p) => p.name === 'Gabriel Sancinetti');
    const harlen = initial.body.players.find((p) => p.name === 'Harlen Mendes');
    const aneska = initial.body.players.find((p) => p.name === 'Aneska Karina');

    const badMatch = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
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
    assert.equal(match1.body.state.standings[0].championshipPoints, 3);
    assert.equal(match1.body.state.standings[0].pointDiff, 3);

    // Edit match1 so Harlen wins 7x5 instead
    const editedMatch = await apiFetch(ctx.baseUrl, `/api/matches/${match1.body.match.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ score1: 5, score2: 7 }),
    });
    assert.equal(editedMatch.status, 200);
    assert.equal(editedMatch.body.state.standings[0].name, 'Harlen Mendes');
    assert.equal(editedMatch.body.state.standings[0].championshipPoints, 3);

    // Enable win-by-two rule and record 9x7
    const settingsRes = await apiFetch(ctx.baseUrl, '/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ winByTwo: true }),
    });
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.body.settings.winByTwo, true);

    const match2 = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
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
    });
    assert.equal(delMatch2.status, 200);
    const aneskaRow = delMatch2.body.state.standings.find((s) => s.playerId === aneska.id);
    assert.equal(aneskaRow.championshipPoints, 0);

    // Delete an initial player and ensure reopening the DB doesn't re-seed them
    const bruno = initial.body.players.find((p) => p.name === 'Bruno Grun');
    await apiFetch(ctx.baseUrl, `/api/players/${bruno.id}`, { method: 'DELETE' });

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
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const [p1, p2] = initial.body.players;

    await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      body: JSON.stringify({ player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 3 }),
    });

    const unconfirmed = await apiFetch(ctx.baseUrl, '/api/matches/reset', {
      method: 'POST',
      body: JSON.stringify({ confirm: false }),
    });
    assert.equal(unconfirmed.status, 400);

    const confirmed = await apiFetch(ctx.baseUrl, '/api/matches/reset', {
      method: 'POST',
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
    assert.match(htmlRes.headers.get('content-type'), /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /Campeonato de Ping Pong/);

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
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const [p1, p2] = initial.body.players;

    await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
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

test('POST /api/import restores players, matches, and settings from JSON backup', async () => {
  const ctx = await startTestServer();
  try {
    const initial = await apiFetch(ctx.baseUrl, '/api/state');
    const [p1, p2] = initial.body.players;

    const imported = await apiFetch(ctx.baseUrl, '/api/import', {
      method: 'POST',
      body: JSON.stringify({
        settings: { pointsToWin: 7, pointsPerWin: 3, winByTwo: false, championshipName: 'Copa Escritório' },
        players: [p1, p2],
        matches: [{ id: 10, player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 5 }],
      }),
    });
    assert.equal(imported.status, 200);
    assert.equal(imported.body.importedPlayers, 2);
    assert.equal(imported.body.importedMatches, 1);
    assert.equal(imported.body.state.settings.championshipName, 'Copa Escritório');
    assert.equal(imported.body.state.standings[0].championshipPoints, 3);
  } finally {
    await ctx.close();
  }
});

test('supports lightweight ?rev= sync checks and real-time SSE stream on local server', async () => {
  const ctx = await startTestServer();
  try {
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
