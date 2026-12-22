import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createDatabase } from '../src/db.js';
import { handleApiRequest } from '../src/api.js';
import { DEFAULT_SETTINGS, INITIAL_PLAYERS, buildChampionshipSnapshot } from '../src/rules.js';
import { createSupabaseStore } from '../src/supabaseStore.js';
import { buildEditionSuperlatives, buildPlayerRetrospective } from '../public/js/retrospective.js';
import { createJsonStateStore } from '../public/js/jsonStore.js';
import { createBrowserStore } from '../public/js/browserRepo.js';

function createMemoryServer() {
  const db = createDatabase(':memory:');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const handled = await handleApiRequest(req, res, url, db);
    if (!handled) {
      res.writeHead(404);
      res.end('not found');
    }
  });
  return {
    db,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      return `http://127.0.0.1:${addr.port}`;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

async function apiFetch(baseUrl, pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? JSON.parse(text) : {},
  };
}

test('season freeze zeroes open challenges, locks write endpoints (423), and preserves Top 3 & archived editions', async () => {
  const srv = createMemoryServer();
  const baseUrl = await srv.start();
  try {
    const auth = await apiFetch(baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Gabriel Sancinetti', email: 'gabriel@pingpong.test' }),
    });
    assert.equal(auth.status, 201);
    const headers = { Authorization: `Bearer ${auth.body.token}` };
    const players = auth.body.state.players;
    const [p1, p2, p3, p4] = players;

    // Seed matches, doubles match, an open challenge + a completed challenge
    assert.equal(
      (
        await apiFetch(baseUrl, '/api/matches', {
          method: 'POST',
          headers,
          body: JSON.stringify({ player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 3 }),
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await apiFetch(baseUrl, '/api/matches', {
          method: 'POST',
          headers,
          body: JSON.stringify({ player1Id: p2.id, player2Id: p3.id, score1: 7, score2: 1 }),
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await apiFetch(baseUrl, '/api/matches', {
          method: 'POST',
          headers,
          body: JSON.stringify({ player1Id: p1.id, player2Id: p3.id, score1: 7, score2: 2 }),
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await apiFetch(baseUrl, '/api/doubles-matches', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            team1Player1Id: p1.id,
            team1Player2Id: p2.id,
            team2Player1Id: p3.id,
            team2Player2Id: p4.id,
            score1: 7,
            score2: 4,
          }),
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await apiFetch(baseUrl, '/api/challenges', {
          method: 'POST',
          headers,
          body: JSON.stringify({ challengerId: p1.id, challengedId: p4.id, message: 'Aberto!' }),
        })
      ).status,
      201,
    );

    const beforeFreeze = await apiFetch(baseUrl, '/api/state');
    assert.equal(beforeFreeze.body.challenges.filter((c) => c.status === 'open').length, 1);

    // Freeze season until future 2027-01-04
    srv.db.freezeSeason({
      label: '1ª Edição • Dez/2026',
      reopensAt: '2099-01-04T03:00:00.000Z',
    });

    const frozenState = await apiFetch(baseUrl, '/api/state');
    assert.equal(frozenState.status, 200);
    assert.equal(frozenState.body.season.isFrozen, true);
    assert.equal(frozenState.body.season.currentEditionLabel, '1ª Edição • Dez/2026');
    assert.equal(frozenState.body.season.top3.length, 3);
    assert.equal(frozenState.body.season.top3[0].playerId, p1.id);
    assert.equal(frozenState.body.challenges.filter((c) => c.status === 'open').length, 0);
    assert.equal(frozenState.body.editions.length, 1);
    assert.equal(frozenState.body.editions[0].totalMatches, 3);
    assert.equal(frozenState.body.editions[0].totalDoublesMatches, 1);

    // Archived edition endpoints work while frozen
    const listEd = await apiFetch(baseUrl, '/api/editions');
    assert.equal(listEd.status, 200);
    assert.equal(listEd.body.editions.length, 1);

    const detailEd = await apiFetch(baseUrl, '/api/editions/1');
    assert.equal(detailEd.status, 200);
    assert.equal(detailEd.body.edition.matches.length, 3);
    assert.equal(detailEd.body.edition.doublesMatches.length, 1);
    assert.equal(detailEd.body.edition.top3[0].name, p1.name);

    // Write endpoints return 423 SEASON_FROZEN
    for (const reqSpec of [
      ['/api/matches', { player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 0 }],
      [
        '/api/doubles-matches',
        {
          team1Player1Id: p1.id,
          team1Player2Id: p2.id,
          team2Player1Id: p3.id,
          team2Player2Id: p4.id,
          score1: 7,
          score2: 2,
        },
      ],
      ['/api/challenges', { challengerId: p1.id, challengedId: p3.id }],
      ['/api/players', { name: 'Bloqueado Teste' }],
      ['/api/matches/reset', { confirm: true }],
    ]) {
      const blocked = await apiFetch(baseUrl, reqSpec[0], {
        method: 'POST',
        headers,
        body: JSON.stringify(reqSpec[1]),
      });
      assert.equal(blocked.status, 423, `expected 423 for ${reqSpec[0]}`);
      assert.equal(blocked.body.code, 'SEASON_FROZEN');
    }

    const blockedSettings = await apiFetch(baseUrl, '/api/settings', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ pointsToWin: 11 }),
    });
    assert.equal(blockedSettings.status, 423);

    // Auth enter stays working during freeze so users can log in & view Top 3 popup
    const secondLogin = await apiFetch(baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Harlen Mendes', email: 'harlen@pingpong.test' }),
    });
    assert.equal(secondLogin.status, 201);
    assert.equal(secondLogin.body.state.season.isFrozen, true);
  } finally {
    await srv.close();
  }
});

test('auto-rollover on reopen date resets active matches/doubles/challenges, unfreezes Edition 2, and preserves Edition 1 archive', async () => {
  const srv = createMemoryServer();
  const baseUrl = await srv.start();
  try {
    const auth = await apiFetch(baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Gabriel Sancinetti', email: 'rollover@pingpong.test' }),
    });
    const headers = { Authorization: `Bearer ${auth.body.token}` };
    const [p1, p2, p3, p4] = auth.body.state.players;

    await apiFetch(baseUrl, '/api/matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({ player1Id: p1.id, player2Id: p2.id, score1: 7, score2: 2 }),
    });
    await apiFetch(baseUrl, '/api/doubles-matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        team1Player1Id: p1.id,
        team1Player2Id: p2.id,
        team2Player1Id: p3.id,
        team2Player2Id: p4.id,
        score1: 7,
        score2: 5,
      }),
    });

    // Freeze first, capture frozen revision
    srv.db.freezeSeason({
      label: '1ª Edição • Dez/2026',
      reopensAt: '2099-01-04T03:00:00.000Z',
    });
    const frozenRes = await apiFetch(baseUrl, '/api/state');
    const frozenRev = frozenRes.body.revision;
    assert.equal(frozenRes.body.season.isFrozen, true);
    assert.equal(frozenRes.body.matches.length, 1);

    // Move reopensAt into the past (simulating 04/01/2027 00:00 arrival)
    srv.db.setSeasonConfig({ reopensAt: '2020-01-04T03:00:00.000Z' });

    // Even polling with previous ?rev= MUST trigger rollover and return fresh Edition 2!
    const afterReopen = await apiFetch(baseUrl, `/api/state?rev=${encodeURIComponent(frozenRev)}`);
    assert.equal(afterReopen.status, 200);
    assert.notEqual(afterReopen.body.unchanged, true);
    assert.equal(afterReopen.body.season.isFrozen, false);
    assert.equal(afterReopen.body.season.currentEdition, 2);
    assert.equal(afterReopen.body.matches.length, 0);
    assert.equal(afterReopen.body.doublesMatches.length, 0);
    assert.equal(afterReopen.body.challenges.length, 0);
    assert.equal(afterReopen.body.players.length, INITIAL_PLAYERS.length);
    assert.equal(afterReopen.body.editions.length, 1);

    // Archived Edition 1 intact with all prior data
    const ed1 = await apiFetch(baseUrl, '/api/editions/1');
    assert.equal(ed1.status, 200);
    assert.equal(ed1.body.edition.matches.length, 1);
    assert.equal(ed1.body.edition.doublesMatches.length, 1);
    assert.equal(ed1.body.edition.top3[0].playerId, p1.id);

    // Mutations work immediately in fresh Edition 2
    const ed2Match = await apiFetch(baseUrl, '/api/matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({ player1Id: p2.id, player2Id: p1.id, score1: 7, score2: 3 }),
    });
    assert.equal(ed2Match.status, 201);
    assert.equal(ed2Match.body.state.matches.length, 1);
    assert.equal(ed2Match.body.state.standings.find((s) => s.playerId === p2.id).wins, 1);
  } finally {
    await srv.close();
  }
});

test('SupabaseStore supports freeze, open challenge cleanup, and automatic rollover on 04/01', async () => {
  const mockState = {
    players: [
      { id: 1, name: 'Gabriel', nickname: '', color: '#0f4c81', photo_url: '', active: true, created_at: '2026-12-01T12:00:00Z' },
      { id: 2, name: 'Harlen', nickname: '', color: '#e65100', photo_url: '', active: true, created_at: '2026-12-01T12:00:00Z' },
      { id: 3, name: 'Iuri', nickname: '', color: '#6a1b9a', photo_url: '', active: true, created_at: '2026-12-01T12:00:00Z' },
      { id: 4, name: 'Leo', nickname: '', color: '#00796b', photo_url: '', active: true, created_at: '2026-12-01T12:00:00Z' },
    ],
    matches: [
      { id: 1, player1_id: 1, player2_id: 2, score1: 7, score2: 3, notes: '', played_at: '2026-12-10T15:00:00Z', created_at: '2026-12-10T15:00:00Z' },
    ],
    doubles_matches: [],
    challenges: [
      { id: 10, challenger_id: 1, challenged_id: 3, message: 'pendente', status: 'open', match_id: null, created_at: '2026-12-15T15:00:00Z', resolved_at: null },
    ],
    settings: [{ key: 'state_revision', value: 'rev-1', updated_at: '2026-12-15T15:00:00Z' }],
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    const table = url.pathname.replace(/^\/rest\/v1\//, '');
    res.writeHead(200, { 'Content-Type': 'application/json' });

    if (table === 'settings') {
      if (req.method === 'GET') {
        const keyFilter = url.searchParams.get('key');
        if (keyFilter?.startsWith('in.(') && keyFilter.endsWith(')')) {
          const wanted = new Set(
            keyFilter
              .slice(4, -1)
              .split(',')
              .map((k) => decodeURIComponent(k.trim()).replace(/^"(.*)"$/, '$1')),
          );
          res.end(JSON.stringify(mockState.settings.filter((s) => wanted.has(s.key))));
          return;
        }
        const targetKey = keyFilter?.startsWith('eq.') ? decodeURIComponent(keyFilter.slice(3)) : '';
        res.end(JSON.stringify(mockState.settings.filter((s) => s.key === targetKey)));
        return;
      }
      if (req.method === 'POST') {
        const idx = mockState.settings.findIndex((s) => s.key === body.key);
        if (idx >= 0) mockState.settings[idx] = body;
        else mockState.settings.push(body);
        res.end(JSON.stringify([body]));
        return;
      }
    }
    if (table === 'players') {
      res.end(JSON.stringify(mockState.players));
      return;
    }
    if (table === 'matches') {
      if (req.method === 'DELETE') {
        mockState.matches = [];
        res.end(JSON.stringify([]));
        return;
      }
      res.end(JSON.stringify(mockState.matches));
      return;
    }
    if (table === 'doubles_matches') {
      if (req.method === 'DELETE') {
        mockState.doubles_matches = [];
        res.end(JSON.stringify([]));
        return;
      }
      res.end(JSON.stringify(mockState.doubles_matches));
      return;
    }
    if (table === 'challenges') {
      if (req.method === 'DELETE') {
        const statusEq = url.searchParams.get('status');
        if (statusEq === 'eq.open') {
          const deleted = mockState.challenges.filter((c) => c.status === 'open');
          mockState.challenges = mockState.challenges.filter((c) => c.status !== 'open');
          res.end(JSON.stringify(deleted));
          return;
        }
        const deleted = [...mockState.challenges];
        mockState.challenges = [];
        res.end(JSON.stringify(deleted));
        return;
      }
      res.end(JSON.stringify(mockState.challenges));
      return;
    }
    res.end('[]');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const store = createSupabaseStore({ url: `http://127.0.0.1:${port}`, key: 'sb_secret_test_key' });
    await store.freezeSeason({
      label: '1ª Edição • Dez/2026',
      reopensAt: '2099-01-04T03:00:00.000Z',
    });
    assert.equal(mockState.challenges.length, 0);
    const frozenInputs = await store.getSnapshotInputs();
    assert.equal(frozenInputs.season.isFrozen, true);
    assert.equal(frozenInputs.editions.length, 1);

    // Move reopen to the past and check getRevision triggers rollover
    await store.setSeasonConfig({ reopensAt: '2020-01-04T03:00:00.000Z' });
    const revAfter = await store.getRevision();
    assert.ok(revAfter);
    const reopenedInputs = await store.getSnapshotInputs();
    assert.equal(reopenedInputs.season.isFrozen, false);
    assert.equal(reopenedInputs.season.currentEdition, 2);
    assert.equal(reopenedInputs.matches.length, 0);
    assert.equal(reopenedInputs.players.length, 4);
    const ed1 = await store.getArchivedEditionById(1);
    assert.equal(ed1.matches.length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('retrospective computes rivalries, nemesis, best doubles, Brasília hours, streaks, and superlatives', () => {
  const state = buildChampionshipSnapshot({
    settings: DEFAULT_SETTINGS,
    players: [
      { id: 1, name: 'Gabriel', color: '#0f4c81', active: true },
      { id: 2, name: 'Harlen', color: '#e65100', active: true },
      { id: 3, name: 'Iuri', color: '#6a1b9a', active: true },
      { id: 4, name: 'Leo', color: '#00796b', active: true },
    ],
    matches: [
      // 17:00 UTC == 14:00 Brasília
      { id: 1, player1Id: 1, player2Id: 2, score1: 3, score2: 7, playedAt: '2026-12-10T17:10:00Z' },
      { id: 2, player1Id: 1, player2Id: 2, score1: 4, score2: 7, playedAt: '2026-12-10T17:20:00Z' },
      { id: 3, player1Id: 1, player2Id: 3, score1: 7, score2: 0, playedAt: '2026-12-10T17:30:00Z' },
      { id: 4, player1Id: 1, player2Id: 3, score1: 8, score2: 6, playedAt: '2026-12-10T17:35:00Z' },
      { id: 5, player1Id: 1, player2Id: 2, score1: 5, score2: 7, playedAt: '2026-12-10T19:00:00Z' }, // 16:00 BRT
    ],
    doublesMatches: [
      {
        id: 1,
        team1Player1Id: 1,
        team1Player2Id: 3,
        team2Player1Id: 2,
        team2Player2Id: 4,
        score1: 7,
        score2: 2,
        playedAt: '2026-12-10T17:50:00Z',
      },
      {
        id: 2,
        team1Player1Id: 1,
        team1Player2Id: 3,
        team2Player1Id: 2,
        team2Player2Id: 4,
        score1: 7,
        score2: 4,
        playedAt: '2026-12-10T17:55:00Z',
      },
    ],
  });

  const retroG = buildPlayerRetrospective(state, 1);
  assert.equal(retroG.rivalries.mostPlayedOpponent.opponentId, 2); // 3 jogos vs Harlen
  assert.equal(retroG.rivalries.nemesis.opponentId, 2); // 3 derrotas vs Harlen
  assert.equal(retroG.rivalries.favoriteVictim.opponentId, 3); // 2 vitorias vs Iuri
  assert.equal(retroG.doubles.bestTeam.partner.id, 3);
  assert.equal(retroG.doubles.bestTeam.wins, 2);
  assert.equal(retroG.timing.busiestHour.hour, 14); // 17:00 UTC -> 14h BRT!
  assert.equal(retroG.highlights.bestWinStreak, 2);
  assert.equal(retroG.highlights.shutoutsGiven, 1);
  assert.equal(retroG.highlights.closeGames, 1);

  const sup = buildEditionSuperlatives(state);
  assert.equal(sup.topRivalry.games, 3);
  assert.equal(sup.shutoutKing.player.id, 1);
  assert.equal(sup.peakHour.hour, 14);
});

test('Top 3 popup, Retrospective modal, Season Frozen Home, and Editions tab render cleanly', async () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { scrollY: 0, scrollTo: () => {} };
  globalThis.document = {
    body: { classList: { contains: () => false, add: () => {}, remove: () => {} }, style: {} },
    documentElement: { classList: { add: () => {}, remove: () => {} } },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    const { openTop3WinnerModal, openRetrospectiveModal } = await import(
      '../public/js/components/seasonModals.js'
    );
    const { renderProfilesView } = await import('../public/js/components/profilesView.js');
    const { renderEditionsView } = await import('../public/js/components/editionsView.js');

    const makeBox = () => {
      const listeners = new Map();
      const bodyProxy = {
        get innerHTML() {
          return box.innerHTML;
        },
        set innerHTML(v) {
          box.innerHTML = v;
        },
      };
      const box = {
        innerHTML: '',
        hidden: true,
        style: {},
        addEventListener: () => {},
        removeEventListener: () => {},
        querySelector: (sel) => {
          if (sel === '.modal-body') return bodyProxy;
          return {
            innerHTML: '',
            hidden: false,
            style: {},
            addEventListener: (ev, fn) => listeners.set(`${sel}:${ev}`, fn),
          };
        },
        querySelectorAll: (sel) => {
          if (sel === '[data-retro-tab]') {
            return ['player', 'awards'].map((tab) => ({
              dataset: { retroTab: tab },
              addEventListener: (ev, fn) => listeners.set(`[data-retro-tab="${tab}"]:${ev}`, fn),
            }));
          }
          return [];
        },
        trigger: (key) => listeners.get(key)?.(),
      };
      return box;
    };

    const frozenSnap = buildChampionshipSnapshot({
      settings: DEFAULT_SETTINGS,
      season: {
        currentEdition: 1,
        currentEditionLabel: '1ª Edição • Dez/2026',
        isFrozen: true,
        reopensAt: '2099-01-04T03:00:00.000Z',
      },
      editions: [
        {
          id: 1,
          editionNumber: 1,
          label: '1ª Edição • Dez/2026',
          totalPlayers: 4,
          totalMatches: 2,
          totalDoublesMatches: 0,
          top3: [{ rank: 1, playerId: 1, name: 'Gabriel', championshipPoints: 8, wins: 2, losses: 0, played: 2, winRate: 100 }],
        },
      ],
      players: [
        { id: 1, name: 'Gabriel', color: '#0f4c81', active: true },
        { id: 2, name: 'Harlen', color: '#e65100', active: true },
        { id: 3, name: 'Iuri', color: '#6a1b9a', active: true },
      ],
      matches: [
        { id: 1, player1Id: 1, player2Id: 2, score1: 7, score2: 3, playedAt: '2026-12-10T17:00:00Z' },
        { id: 2, player1Id: 1, player2Id: 3, score1: 7, score2: 4, playedAt: '2026-12-10T17:10:00Z' },
      ],
    });

    const modalRoot = makeBox();
    openTop3WinnerModal({ modalRoot, state: frozenSnap, currentUser: { linkedPlayerId: 1 } });
    assert.match(modalRoot.innerHTML, /🥇/);
    assert.match(modalRoot.innerHTML, /🥈/);
    assert.match(modalRoot.innerHTML, /🥉/);
    assert.match(modalRoot.innerHTML, /Gabriel/);
    assert.match(modalRoot.innerHTML, /Ver Retrospectiva/);

    const retroModalRoot = makeBox();
    openRetrospectiveModal({
      modalRoot: retroModalRoot,
      state: frozenSnap,
      currentUser: { linkedPlayerId: 1 },
    });
    assert.match(retroModalRoot.innerHTML, /Quem mais enfrentou/);
    retroModalRoot.trigger('[data-retro-tab="awards"]:click');
    assert.match(retroModalRoot.innerHTML, /Campeão da Edição/);
    assert.match(retroModalRoot.innerHTML, /Hora de Pico/);

    const homeBox = makeBox();
    renderProfilesView({ container: homeBox, state: frozenSnap });
    assert.match(homeBox.innerHTML, /TEMPORADA ENCERRADA/);
    assert.match(homeBox.innerHTML, /Retrospectiva da Edição/);
    assert.match(homeBox.innerHTML, /Últimos Placares/);
    assert.equal(homeBox.innerHTML.includes('id="add-player-home-btn"'), false);

    const edBox = makeBox();
    const loadedMap = new Map([[1, { ...frozenSnap, label: '1ª Edição • Dez/2026' }]]);
    renderEditionsView({
      container: edBox,
      state: frozenSnap,
      uiState: { selectedEditionId: 1, subTab: 'ranking', loadedEditions: loadedMap },
      onUiStateChange: () => {},
    });
    assert.match(edBox.innerHTML, /1ª Edição • Dez\/2026/);
    assert.match(edBox.innerHTML, /Classificação Final/);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('GET /api/editions/:id hydrates compact archives and browser jsonStore freezes + rolls over cleanly', async () => {
  const srv = createMemoryServer();
  const baseUrl = await srv.start();
  try {
    const players = srv.db.listPlayers().slice(0, 4);
    const origGetArchivedEditionById = srv.db.getArchivedEditionById.bind(srv.db);
    srv.db.getArchivedEditionById = (id) => {
      if (Number(id) === 1) {
        return {
          id: 1,
          label: '1ª Edição • Dez/2026',
          settings: DEFAULT_SETTINGS,
          players,
          matches: [
            {
              id: 1,
              player1Id: players[0].id,
              player2Id: players[1].id,
              score1: 7,
              score2: 2,
              playedAt: '2026-12-10T15:00:00Z',
            },
          ],
          doublesMatches: [
            {
              id: 1,
              team1Player1Id: players[0].id,
              team1Player2Id: players[1].id,
              team2Player1Id: players[2].id,
              team2Player2Id: players[3].id,
              score1: 7,
              score2: 4,
              playedAt: '2026-12-10T16:00:00Z',
            },
          ],
          challenges: [],
        };
      }
      return origGetArchivedEditionById(id);
    };

    const hydrated = await apiFetch(baseUrl, '/api/editions/1');
    assert.equal(hydrated.status, 200);
    assert.equal(hydrated.body.edition.standings.length, 4);
    assert.equal(hydrated.body.edition.doublesStandings.length, 4);
    assert.equal(hydrated.body.edition.doublesTeams.length, 2);
    assert.equal(hydrated.body.edition.top3[0].playerId, players[0].id);
  } finally {
    await srv.close();
  }

  let raw = null;
  const store = createJsonStateStore({
    load: () => raw,
    save: (next) => {
      raw = next;
    },
    storageMode: 'local-browser',
  });
  const localPlayers = await store.listPlayers();
  await store.createMatch({
    player1Id: localPlayers[0].id,
    player2Id: localPlayers[1].id,
    score1: 7,
    score2: 3,
  });
  await store.createChallenge({
    challengerId: localPlayers[0].id,
    challengedId: localPlayers[2].id,
    message: 'aberto',
  });
  const frozen = await store.freezeSeason({
    label: '1ª Edição • Dez/2026',
    reopensAt: '2099-01-04T03:00:00.000Z',
  });
  assert.equal(frozen.season.isFrozen, true);
  assert.equal((await store.listChallenges()).filter((c) => c.status === 'open').length, 0);
  assert.equal((await store.listArchivedEditions()).length, 1);

  await store.setSeasonConfig({ reopensAt: '2020-01-04T03:00:00.000Z' });
  const rolled = await store.processSeasonRolloverIfDue(new Date('2027-01-04T03:05:00.000Z'));
  assert.equal(rolled.rolledOver, true);
  assert.equal(rolled.season.isFrozen, false);
  assert.equal(rolled.season.currentEdition, 2);
  assert.equal((await store.listMatches()).length, 0);
  assert.equal((await store.listPlayers()).length, localPlayers.length);
  assert.equal((await store.getArchivedEditionById(1)).matches.length, 1);
  assert.equal((await store.getArchivedEditionById(1)).standings.length, localPlayers.length);
});

test('photo edits, swaps, and deletions remain allowed during season freeze across API, browserStore, and UI', async () => {
  const samplePhoto = 'data:image/png;base64,iVBORw0KGgo=';
  const secondPhoto = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4';

  const srv = createMemoryServer();
  const baseUrl = await srv.start();
  try {
    const auth = await apiFetch(baseUrl, '/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify({ name: 'Gabriel Sancinetti', email: 'foto@pingpong.test' }),
    });
    assert.equal(auth.status, 201);
    const headers = { Authorization: `Bearer ${auth.body.token}` };
    const p1 = auth.body.state.players[0];
    const p2 = auth.body.state.players[1];

    srv.db.freezeSeason({
      label: '1ª Edição • Dez/2026',
      reopensAt: '2099-01-04T03:00:00.000Z',
    });

    // Pure photo update on player card succeeds while frozen
    const photoUpdate = await apiFetch(baseUrl, `/api/players/${p2.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ photoUrl: samplePhoto }),
    });
    assert.equal(photoUpdate.status, 200);
    assert.equal(photoUpdate.body.player.photoUrl, samplePhoto);
    const hist = photoUpdate.body.state.players.find((p) => p.id === p2.id)?.photoHistory || [];
    assert.equal(hist.length, 1);

    // Non-photo or mixed player edits remain blocked (423 SEASON_FROZEN)
    const blockedRename = await apiFetch(baseUrl, `/api/players/${p2.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: 'Novo Nome Bloqueado' }),
    });
    assert.equal(blockedRename.status, 423);
    assert.equal(blockedRename.body.code, 'SEASON_FROZEN');

    const blockedMixed = await apiFetch(baseUrl, `/api/players/${p2.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: 'Outro Nome', photoUrl: secondPhoto }),
    });
    assert.equal(blockedMixed.status, 423);
    assert.equal(blockedMixed.body.code, 'SEASON_FROZEN');

    // Deleting a photo from photo gallery succeeds while frozen
    const delPhoto = await apiFetch(
      baseUrl,
      `/api/players/${p2.id}/photos/${encodeURIComponent(hist[0].id)}`,
      { method: 'DELETE', headers },
    );
    assert.equal(delPhoto.status, 200);
    assert.equal(delPhoto.body.player.photoUrl, '');

    // Updating linked user profile photo via /api/auth/profile syncs photo to player card during freeze
    const profilePhoto = await apiFetch(baseUrl, '/api/auth/profile', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        name: auth.body.user.name,
        email: auth.body.user.email,
        photoUrl: secondPhoto,
        linkedPlayerId: p1.id,
        syncPlayerProfile: true,
      }),
    });
    assert.equal(profilePhoto.status, 200);
    assert.equal(profilePhoto.body.playerSyncError, undefined);
    assert.equal(
      profilePhoto.body.state.players.find((p) => p.id === p1.id)?.photoUrl,
      secondPhoto,
    );
  } finally {
    await srv.close();
  }

  // Browser fallback store also allows photo updates/deletions while keeping name locked
  const prevStorage = globalThis.localStorage;
  const prevWinLocal = globalThis.window;
  const mem = new Map();
  const mockLocalStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  globalThis.localStorage = mockLocalStorage;
  globalThis.window = { localStorage: mockLocalStorage };
  try {
    const bs = createBrowserStore();
    const enter = await bs.enterAuth({ name: 'Gabriel Sancinetti', email: 'localfoto@pingpong.test' });
    const rawKey = [...mem.keys()].find((k) => String(mem.get(k)).includes('"players"'));
    assert.ok(rawKey);
    const parsed = JSON.parse(mem.get(rawKey));
    parsed.seasonConfig = {
      currentEdition: 1,
      currentEditionLabel: '1ª Edição • Dez/2026',
      isFrozen: true,
      freezeStartedAt: '2026-12-22T17:00:00.000Z',
      reopensAt: '2099-01-04T03:00:00.000Z',
      rolloverCompletedAt: null,
      startedAt: '2026-12-01T12:00:00.000Z',
    };
    mem.set(rawKey, JSON.stringify(parsed));

    const updated = await bs.updatePlayer(enter.user.linkedPlayerId, { photoUrl: samplePhoto });
    assert.equal(updated.player.photoUrl, samplePhoto);
    await assert.rejects(
      () => bs.updatePlayer(enter.user.linkedPlayerId, { name: 'Bloqueado Offline' }),
      (err) => err?.code === 'SEASON_FROZEN',
    );
    const localHist = updated.state.players.find((p) => p.id === enter.user.linkedPlayerId)?.photoHistory || [];
    const removed = await bs.deletePlayerPhoto(enter.user.linkedPlayerId, localHist[0].id);
    assert.equal(removed.player.photoUrl, '');
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.window = prevWinLocal;
  }

  // UI modals expose photo edit controls on active frozen season, hide match writes, and lock archived editions
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { scrollY: 0, scrollTo: () => {} };
  globalThis.document = {
    body: { classList: { contains: () => false, add: () => {}, remove: () => {} }, style: {} },
    documentElement: { classList: { add: () => {}, remove: () => {} } },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  try {
    const { resolveSeasonTop3 } = await import('../public/js/components/seasonModals.js');
    const { openPlayerHistoryModal } = await import('../public/js/components/modals.js');
    const { openPhotoViewerModal } = await import('../public/js/components/photoCropper.js');

    const baseState = buildChampionshipSnapshot({
      settings: DEFAULT_SETTINGS,
      players: [
        { id: 1, name: 'Gabriel', color: '#0f4c81', photoUrl: secondPhoto, active: true },
        { id: 2, name: 'Harlen', color: '#e65100', photoUrl: '', active: true },
      ],
      matches: [{ id: 1, player1Id: 1, player2Id: 2, score1: 7, score2: 3, playedAt: '2026-12-10T17:10:00Z' }],
      season: {
        currentEdition: 1,
        currentEditionLabel: '1ª Edição • Dez/2026',
        isFrozen: true,
        reopensAt: '2099-01-04T03:00:00.000Z',
        top3: [{ rank: 1, playerId: 1, name: 'Gabriel', color: '#0f4c81', photoUrl: samplePhoto, championshipPoints: 4 }],
      },
    });

    assert.equal(resolveSeasonTop3(baseState)[0].photoUrl, secondPhoto);

    const makeBox = () => {
      const box = {
        innerHTML: '',
        hidden: true,
        style: {},
        addEventListener: () => {},
        removeEventListener: () => {},
        querySelector: () => ({
          innerHTML: '',
          hidden: false,
          style: {},
          addEventListener: () => {},
          querySelectorAll: () => [],
        }),
        querySelectorAll: () => [],
      };
      return box;
    };

    const viewerRoot = makeBox();
    openPhotoViewerModal({
      modalRoot: viewerRoot,
      player: baseState.players[0],
      readOnly: false,
    });
    assert.match(viewerRoot.innerHTML, /id="viewer-photo-file"/);
    assert.match(viewerRoot.innerHTML, /Trocar foto/);

    const activeHistoryRoot = makeBox();
    openPlayerHistoryModal({
      modalRoot: activeHistoryRoot,
      cropModalRoot: makeBox(),
      playerId: 1,
      state: baseState,
      readOnly: true,
      photoReadOnly: false,
      onPhotoUpdated: () => {},
    });
    assert.match(activeHistoryRoot.innerHTML, /id="history-avatar-file"/);
    assert.match(activeHistoryRoot.innerHTML, /id="history-avatar-toggle-btn"/);
    assert.equal(activeHistoryRoot.innerHTML.includes('id="profile-new-match-btn"'), false);

    const archivedHistoryRoot = makeBox();
    openPlayerHistoryModal({
      modalRoot: archivedHistoryRoot,
      cropModalRoot: makeBox(),
      playerId: 1,
      state: baseState,
      readOnly: true,
    });
    assert.equal(archivedHistoryRoot.innerHTML.includes('id="history-avatar-file"'), false);
    assert.equal(archivedHistoryRoot.innerHTML.includes('id="history-avatar-toggle-btn"'), false);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});
