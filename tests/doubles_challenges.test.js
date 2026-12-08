import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildChampionshipSnapshot,
  computeDoublesStandings,
  computeDoublesTeamRivalries,
  computeDoublesTeams,
  getTeamKey,
  validateDoublesMatchInput,
} from '../src/rules.js';
import { createAppServer } from '../src/server.js';

async function startTestServer() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingpong-doubles-test-'));
  const dbPath = path.join(tempDir, 'test.db');
  const { server } = createAppServer({ dbPath });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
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

test('doubles domain rules: team key normalization, validation, chemistry, individual ranking & rivalries', () => {
  assert.equal(getTeamKey(2, 5), '2:5');
  assert.equal(getTeamKey(5, 2), '2:5');

  const dupErr = validateDoublesMatchInput({
    team1Player1Id: 1,
    team1Player2Id: 2,
    team2Player1Id: 2,
    team2Player2Id: 3,
    score1: 7,
    score2: 4,
  });
  assert.equal(dupErr.valid, false);
  assert.equal(dupErr.code, 'DUPLICATE_PLAYER');

  const ok = validateDoublesMatchInput({
    team1Player1Id: 1,
    team1Player2Id: 2,
    team2Player1Id: 3,
    team2Player2Id: 4,
    score1: 7,
    score2: 5,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.winningTeam, 1);

  const players = [
    { id: 1, name: 'Ana', color: '#111111', active: true },
    { id: 2, name: 'Bia', color: '#222222', active: true },
    { id: 3, name: 'Caio', color: '#333333', active: true },
    { id: 4, name: 'Davi', color: '#444444', active: true },
    { id: 5, name: 'Edu', color: '#555555', active: true },
  ];

  // Ana + Bia vs Caio + Davi (6x1 in matches), plus Ana + Edu losing 2 games so Ana's individual rate drops
  const doublesMatches = [
    { id: 1, team1Player1Id: 1, team1Player2Id: 2, team2Player1Id: 3, team2Player2Id: 4, score1: 7, score2: 3, playedAt: '2026-12-01T10:00:00Z' },
    { id: 2, team1Player1Id: 2, team1Player2Id: 1, team2Player1Id: 4, team2Player2Id: 3, score1: 7, score2: 4, playedAt: '2026-12-01T10:10:00Z' },
    { id: 3, team1Player1Id: 1, team1Player2Id: 2, team2Player1Id: 3, team2Player2Id: 4, score1: 7, score2: 5, playedAt: '2026-12-01T10:20:00Z' },
    { id: 4, team1Player1Id: 1, team1Player2Id: 2, team2Player1Id: 3, team2Player2Id: 4, score1: 2, score2: 7, playedAt: '2026-12-01T10:30:00Z' },
    { id: 5, team1Player1Id: 1, team1Player2Id: 2, team2Player1Id: 3, team2Player2Id: 4, score1: 7, score2: 1, playedAt: '2026-12-01T10:40:00Z' },
    { id: 6, team1Player1Id: 1, team1Player2Id: 2, team2Player1Id: 3, team2Player2Id: 4, score1: 7, score2: 6, playedAt: '2026-12-01T10:50:00Z' },
    { id: 7, team1Player1Id: 1, team1Player2Id: 2, team2Player1Id: 3, team2Player2Id: 4, score1: 7, score2: 2, playedAt: '2026-12-01T11:00:00Z' },
    { id: 8, team1Player1Id: 1, team1Player2Id: 5, team2Player1Id: 3, team2Player2Id: 4, score1: 3, score2: 7, playedAt: '2026-12-01T11:10:00Z' },
    { id: 9, team1Player1Id: 1, team1Player2Id: 5, team2Player1Id: 3, team2Player2Id: 4, score1: 4, score2: 7, playedAt: '2026-12-01T11:20:00Z' },
  ];

  const standings = computeDoublesStandings(players, doublesMatches);
  const anaRank = standings.find((s) => s.playerId === 1);
  assert.equal(anaRank.played, 9);
  assert.equal(anaRank.wins, 6);
  assert.equal(anaRank.bestPartnerId, 2);

  const teams = computeDoublesTeams(players, doublesMatches, standings);
  const anaBia = teams.find((t) => t.teamKey === '1:2');
  assert.ok(anaBia);
  assert.equal(anaBia.wins, 6);
  assert.equal(anaBia.losses, 1);
  assert.equal(anaBia.chemistry.code, 'fire');

  const snapshot = buildChampionshipSnapshot({
    settings: { pointsToWin: 7, pointsPerWin: 3, winByTwo: false, championshipName: 'Teste' },
    players,
    matches: [],
    doublesMatches,
    challenges: [],
  });

  const rivalries = computeDoublesTeamRivalries('1:2', snapshot.doublesMatches, snapshot.doublesTeams);
  assert.equal(rivalries.length, 1);
  assert.equal(rivalries[0].opponentTeamKey, '3:4');
  assert.equal(rivalries[0].wins, 6);
  assert.equal(rivalries[0].losses, 1);
  assert.equal(rivalries[0].matches.length, 7);
});

test('API supports doubles matches CRUD and X1 challenges with auto-resolution on match creation', async () => {
  const ctx = await startTestServer();
  try {
    const unauthDoubles = await apiFetch(ctx.baseUrl, '/api/doubles-matches', {
      method: 'POST',
      body: JSON.stringify({
        team1Player1Id: 1,
        team1Player2Id: 2,
        team2Player1Id: 3,
        team2Player2Id: 4,
        score1: 7,
        score2: 3,
      }),
    });
    assert.equal(unauthDoubles.status, 401);
    assert.equal(unauthDoubles.body.code, 'AUTH_REQUIRED');

    const enterRes = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Gabriel Sancinetti', email: 'gabriel@test.local' }),
    });
    const headers = { Authorization: `Bearer ${enterRes.body.token}` };

    // Create doubles match with optional custom team names
    const dRes = await apiFetch(ctx.baseUrl, '/api/doubles-matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        team1Player1Id: 1,
        team1Player2Id: 2,
        team2Player1Id: 3,
        team2Player2Id: 4,
        score1: 7,
        score2: 3,
        team1Name: 'Os Imbatíveis',
        team2Name: '',
      }),
    });
    assert.equal(dRes.status, 201);
    assert.equal(dRes.body.state.doublesMatches.length, 1);
    assert.equal(dRes.body.state.doublesTeams.length, 2);
    assert.equal(dRes.body.state.teamNames['1:2'], 'Os Imbatíveis');
    assert.equal(dRes.body.state.teamNames['3:4'], undefined);

    // Update doubles match
    const patchRes = await apiFetch(
      ctx.baseUrl,
      `/api/doubles-matches/${dRes.body.doublesMatch.id}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ score1: 7, score2: 5 }),
      },
    );
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.doublesMatch.score2, 5);

    // Create X1 challenge (player 1 challenges player 2)
    const chRes = await apiFetch(ctx.baseUrl, '/api/challenges', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        challengerId: 1,
        challengedId: 2,
        message: 'Vale o café!',
      }),
    });
    assert.equal(chRes.status, 201);
    assert.equal(chRes.body.challenge.status, 'open');
    assert.equal(chRes.body.challenge.acceptanceStatus, 'pending');

    // Bet on challenge winner and verify vote tally
    const betRes = await apiFetch(
      ctx.baseUrl,
      `/api/challenges/${chRes.body.challenge.id}/bet`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ winnerId: 2 }),
      },
    );
    assert.equal(betRes.status, 200);
    const betChallenge = betRes.body.state.challenges.find(
      (c) => c.id === chRes.body.challenge.id,
    );
    assert.equal(betChallenge.betsCount1, 0);
    assert.equal(betChallenge.betsCount2, 1);

    // Challenger (player 1) cannot accept or decline their own challenge
    const selfAccept = await apiFetch(
      ctx.baseUrl,
      `/api/challenges/${chRes.body.challenge.id}/accept`,
      { method: 'POST', headers, body: JSON.stringify({}) },
    );
    assert.equal(selfAccept.status, 403);

    // Playing before acceptance awards regular points (+4 / +1) and leaves challenge pending
    const casualMatch = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({ player1Id: 1, player2Id: 2, score1: 7, score2: 4 }),
    });
    assert.equal(casualMatch.status, 201);
    const stillPending = casualMatch.body.state.challenges.find(
      (c) => c.id === chRes.body.challenge.id,
    );
    assert.equal(stillPending.status, 'open');
    assert.equal(stillPending.acceptanceStatus, 'pending');
    assert.equal(
      casualMatch.body.state.standings.find((s) => s.playerId === 1).championshipPoints,
      4,
    );
    assert.equal(
      casualMatch.body.state.standings.find((s) => s.playerId === 2).championshipPoints,
      1,
    );

    // Duplicate open challenge returns 409
    const dupCh = await apiFetch(ctx.baseUrl, '/api/challenges', {
      method: 'POST',
      headers,
      body: JSON.stringify({ challengerId: 2, challengedId: 1 }),
    });
    assert.equal(dupCh.status, 409);

    // Log in as challenged player (Harlen Mendes, playerId 2) to respond
    const harlenAuth = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Harlen Mendes', email: 'harlen@test.local' }),
    });
    assert.equal(harlenAuth.status, 201);
    const harlenHeaders = { Authorization: `Bearer ${harlenAuth.body.token}` };

    // Decline first challenge -> status 'declined', zero points impact, unblocks new challenge
    const declineRes = await apiFetch(
      ctx.baseUrl,
      `/api/challenges/${chRes.body.challenge.id}/decline`,
      { method: 'POST', headers: harlenHeaders, body: JSON.stringify({}) },
    );
    assert.equal(declineRes.status, 200);
    assert.equal(declineRes.body.challenge.status, 'declined');
    assert.equal(declineRes.body.challenge.acceptanceStatus, 'declined');
    assert.equal(
      declineRes.body.state.standings.find((s) => s.playerId === 1).championshipPoints,
      4,
    );
    assert.equal(
      declineRes.body.state.standings.find((s) => s.playerId === 2).championshipPoints,
      1,
    );

    // Launch a new challenge 1 -> 2, Harlen accepts, and X1 match awards +5 pts / -1 pt
    const ch2Res = await apiFetch(ctx.baseUrl, '/api/challenges', {
      method: 'POST',
      headers,
      body: JSON.stringify({ challengerId: 1, challengedId: 2, message: 'Agora vai!' }),
    });
    assert.equal(ch2Res.status, 201);

    const accRes = await apiFetch(
      ctx.baseUrl,
      `/api/challenges/${ch2Res.body.challenge.id}/accept`,
      { method: 'POST', headers: harlenHeaders, body: JSON.stringify({}) },
    );
    assert.equal(accRes.status, 200);
    assert.equal(accRes.body.challenge.status, 'open');
    assert.equal(accRes.body.challenge.acceptanceStatus, 'accepted');

    const mRes = await apiFetch(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({ player1Id: 1, player2Id: 2, score1: 7, score2: 3 }),
    });
    assert.equal(mRes.status, 201);
    const updatedChallenge = mRes.body.state.challenges.find(
      (c) => c.id === ch2Res.body.challenge.id,
    );
    assert.equal(updatedChallenge.status, 'completed');
    assert.equal(updatedChallenge.matchId, mRes.body.match.id);
    const chMatch = mRes.body.state.matches.find((m) => m.id === mRes.body.match.id);
    assert.equal(chMatch.isChallenge, true);
    // P1 had 4 pts + 5 pts = 9 pts; P2 had 1 pt - 1 pt = 0 pts
    assert.equal(mRes.body.state.standings.find((s) => s.playerId === 1).championshipPoints, 9);
    assert.equal(mRes.body.state.standings.find((s) => s.playerId === 2).championshipPoints, 0);

    // Delete doubles match
    const delDRes = await apiFetch(
      ctx.baseUrl,
      `/api/doubles-matches/${dRes.body.doublesMatch.id}`,
      { method: 'DELETE', headers },
    );
    assert.equal(delDRes.status, 200);
    assert.equal(delDRes.body.state.doublesMatches.length, 0);

    // Player photo history tracks uploader and allows deleting a specific photo
    const pPhoto1 = await apiFetch(ctx.baseUrl, '/api/players/1', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ photoUrl: 'https://example.com/foto1.jpg' }),
    });
    assert.equal(pPhoto1.status, 200);
    const pPhoto2 = await apiFetch(ctx.baseUrl, '/api/players/1', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ photoUrl: 'https://example.com/foto2.jpg' }),
    });
    assert.equal(pPhoto2.status, 200);
    const p1After = pPhoto2.body.state.players.find((p) => p.id === 1);
    assert.equal(p1After.photoUrl, 'https://example.com/foto2.jpg');
    assert.equal(p1After.photoHistory.length, 2);
    assert.equal(p1After.photoHistory[0].addedByName, 'Gabriel Sancinetti');

    const delPhotoRes = await apiFetch(
      ctx.baseUrl,
      `/api/players/1/photos/${encodeURIComponent(p1After.photoHistory[0].id)}`,
      { method: 'DELETE', headers },
    );
    assert.equal(delPhotoRes.status, 200);
    const p1AfterDel = delPhotoRes.body.state.players.find((p) => p.id === 1);
    assert.equal(p1AfterDel.photoUrl, 'https://example.com/foto1.jpg');
    assert.equal(p1AfterDel.photoHistory.length, 1);
  } finally {
    await ctx.close();
  }
});

test('challenge admins (harlenmendes@gmail.com / gabrielsancinetti@gmail.com) can accept on behalf of others and delete challenges', async () => {
  const ctx = await startTestServer();
  try {
    const regularEnter = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Iuri Hidalgo', email: 'iuri@test.local' }),
    });
    const regularHeaders = { Authorization: `Bearer ${regularEnter.body.token}` };

    const adminEnter = await apiFetch(ctx.baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Harlen Mendes', email: 'harlenmendes@gmail.com' }),
    });
    const adminHeaders = { Authorization: `Bearer ${adminEnter.body.token}` };

    // Challenge between player 1 and player 3 (neither is Iuri, player 4)
    const chRes = await apiFetch(ctx.baseUrl, '/api/challenges', {
      method: 'POST',
      headers: regularHeaders,
      body: JSON.stringify({ challengerId: 1, challengedId: 3, message: 'Valendo!' }),
    });
    assert.equal(chRes.status, 201);
    const chId = chRes.body.challenge.id;

    // Regular user cannot accept for player 3 or delete challenge
    const forbidAccept = await apiFetch(ctx.baseUrl, `/api/challenges/${chId}/accept`, {
      method: 'POST',
      headers: regularHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(forbidAccept.status, 403);

    const forbidDelete = await apiFetch(ctx.baseUrl, `/api/challenges/${chId}`, {
      method: 'DELETE',
      headers: regularHeaders,
    });
    assert.equal(forbidDelete.status, 403);

    // Admin can accept on behalf of player 4, recording who accepted
    const adminAccept = await apiFetch(ctx.baseUrl, `/api/challenges/${chId}/accept`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(adminAccept.status, 200);
    assert.equal(adminAccept.body.challenge.acceptanceStatus, 'accepted');
    assert.equal(adminAccept.body.challenge.respondedByName, 'Harlen Mendes');

    // Admin can delete the challenge
    const adminDelete = await apiFetch(ctx.baseUrl, `/api/challenges/${chId}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(adminDelete.status, 200);
    assert.equal(adminDelete.body.state.challenges.length, 0);
  } finally {
    await ctx.close();
  }
});
