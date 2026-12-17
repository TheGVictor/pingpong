import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHALLENGE_LOSS_POINTS,
  CHALLENGE_WIN_POINTS,
  DEFAULT_SETTINGS,
  buildChampionshipSnapshot,
  computeDoublesStandings,
  computeDoublesTeams,
  computeHeadToHead,
  computeHeadToHeadComparison,
  computeStandings,
  getLatestDoublesWinnerIds,
  getLatestSoloWinnerId,
  getMatchScoreAward,
  sanitizePhotoUrl,
  validateMatchInput,
  validateSettings,
} from '../src/rules.js';
import {
  buildChampionshipSnapshot as clientBuildChampionshipSnapshot,
  computeHeadToHeadComparison as clientComputeHeadToHeadComparison,
  computeStandings as clientComputeStandings,
  getLatestDoublesWinnerIds as clientGetLatestDoublesWinnerIds,
  getLatestSoloWinnerId as clientGetLatestSoloWinnerId,
} from '../public/js/domain.js';
import { evaluateMatchPreview } from '../public/js/format.js';

test('validateMatchInput accepts standard 7-point match results (direct 7) and sets up to 11 points', () => {
  const res1 = validateMatchInput({ player1Id: 1, player2Id: 2, score1: 7, score2: 4 });
  assert.equal(res1.valid, true);
  assert.equal(res1.winnerId, 1);

  const res2 = validateMatchInput({ player1Id: 1, player2Id: 2, score1: 6, score2: 7 });
  assert.equal(res2.valid, true);
  assert.equal(res2.winnerId, 2);

  // Matches played up to 11 points must always be allowed in both direct and winByTwo modes
  for (const [s1, s2] of [
    [11, 0],
    [11, 5],
    [8, 11],
    [11, 9],
    [10, 11],
  ]) {
    assert.equal(
      validateMatchInput({ player1Id: 1, player2Id: 2, score1: s1, score2: s2, settings: DEFAULT_SETTINGS }).valid,
      true,
    );
    assert.equal(
      validateMatchInput({
        player1Id: 1,
        player2Id: 2,
        score1: s1,
        score2: s2,
        settings: { ...DEFAULT_SETTINGS, winByTwo: true },
      }).valid,
      true,
    );
    assert.equal(
      evaluateMatchPreview({ player1Id: 1, player2Id: 2, score1: s1, score2: s2, settings: DEFAULT_SETTINGS })
        .valid,
      true,
    );
  }
});

test('validateMatchInput rejects invalid scores, ties, and same player', () => {
  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 1, score1: 7, score2: 2 }).code,
    'SAME_PLAYER',
  );
  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: 7, score2: 7 }).code,
    'TIE_NOT_ALLOWED',
  );
  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: 6, score2: 3 }).code,
    'TARGET_NOT_REACHED',
  );
  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: -1, score2: 7 }).code,
    'INVALID_SCORE',
  );
  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: 8, score2: 6 }).code,
    'RULE_MISMATCH_WIN_BY_TWO',
  );
});

test('validateMatchInput enforces win-by-two rule when enabled', () => {
  const settings = { ...DEFAULT_SETTINGS, winByTwo: true };

  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: 7, score2: 5, settings }).valid,
    true,
  );
  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: 8, score2: 6, settings }).valid,
    true,
  );
  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: 10, score2: 8, settings }).valid,
    true,
  );

  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: 7, score2: 6, settings }).code,
    'RULE_MISMATCH_DIRECT_SEVEN',
  );
  assert.equal(
    validateMatchInput({ player1Id: 1, player2Id: 2, score1: 9, score2: 6, settings }).code,
    'WIN_BY_TWO_REQUIRED',
  );
});

test('computeStandings awards 4 pts on win (1 play + 3 bonus) and 1 pt on loss with head-to-head tiebreaker', () => {
  const players = [
    { id: 1, name: 'Gabriel Sancinetti', color: '#0f4c81', active: true },
    { id: 2, name: 'Harlen Mendes', color: '#e65100', active: true },
    { id: 3, name: 'Leonardo Magalhães', color: '#00796b', active: true },
  ];

  // Gabriel beats Harlen 7x6 (Gabriel H2H winner over Harlen)
  // Harlen beats Leonardo 7x0 (Harlen has much higher overall point diff)
  // Leonardo beats Gabriel 7x5 -> Wait: let's make Gabriel & Harlen tied at 3 pts (1V-1D) while Leonardo has 0 pts:
  // Match 1: Gabriel 7 x 6 Harlen (Gabriel +1, Harlen -1)
  // Match 2: Harlen 7 x 0 Leonardo (Harlen +7, net +6)
  // Match 3: Gabriel 2 x 7 Leonardo? No, then all 3 have 1 win!
  // Instead add 4th player to break 3-way tie cleanly:
  players.push({ id: 4, name: 'Iuri Hidalgo', color: '#6a1b9a', active: true });

  const matches = [
    // Gabriel beats Harlen 7x5 (standard loss -> both tie at 5 pts with 1V-1D)
    { id: 1, player1Id: 1, player2Id: 2, score1: 7, score2: 5, playedAt: '2026-12-02T10:00:00Z' },
    // Harlen crushes Iuri 7x0 -> Harlen 1V-1D (5 pts, diff +5)
    { id: 2, player1Id: 2, player2Id: 4, score1: 7, score2: 0, playedAt: '2026-12-02T10:10:00Z' },
    // Leonardo beats Gabriel 7x5 -> Gabriel 1V-1D (5 pts, diff 0), Leonardo 1V-0D
    { id: 3, player1Id: 3, player2Id: 1, score1: 7, score2: 5, playedAt: '2026-12-02T10:20:00Z' },
    // Iuri beats Leonardo 7x5 -> Leonardo 1V-1D (3 pts), Iuri 1V-1D (3 pts)
    // Wait: let's keep Leonardo at 6 pts (2 wins) so ONLY Gabriel and Harlen tie at 3 pts!
  ];

  // Let Leonardo beat Iuri 7x1 too -> Leonardo 2V (6 pts), Iuri 0V (0 pts)
  matches.push({
    id: 4,
    player1Id: 3,
    player2Id: 4,
    score1: 7,
    score2: 1,
    playedAt: '2026-12-02T10:30:00Z',
  });

  const standings = computeStandings(players, matches, DEFAULT_SETTINGS);

  assert.equal(standings[0].name, 'Leonardo Magalhães');
  assert.equal(standings[0].championshipPoints, 8);

  // Gabriel (diff -1) must rank ahead of Harlen (diff +6) because Gabriel beat Harlen H2H!
  assert.equal(standings[1].name, 'Gabriel Sancinetti');
  assert.equal(standings[1].championshipPoints, 5);
  assert.equal(standings[2].name, 'Harlen Mendes');
  assert.equal(standings[2].championshipPoints, 5);

  assert.equal(standings[3].name, 'Iuri Hidalgo');
  assert.equal(standings[3].championshipPoints, 2);
});

test('computeHeadToHead aggregates matches in either player order', () => {
  const h2h = computeHeadToHead(1, 2, [
    { id: 1, player1Id: 1, player2Id: 2, score1: 7, score2: 4, playedAt: '2026-12-02T10:00:00Z' },
    { id: 2, player1Id: 2, player2Id: 1, score1: 7, score2: 5, playedAt: '2026-12-02T11:00:00Z' },
  ]);
  assert.equal(h2h.totalMatches, 2);
  assert.equal(h2h.winsA, 1);
  assert.equal(h2h.winsB, 1);
  assert.equal(h2h.pointsA, 12);
  assert.equal(h2h.pointsB, 11);
});

test('client evaluateMatchPreview matches server validation for 7-point and win-by-two scores', () => {
  assert.equal(
    evaluateMatchPreview({
      player1Id: 1,
      player2Id: 2,
      score1: 7,
      score2: 6,
      settings: DEFAULT_SETTINGS,
    }).valid,
    true,
  );
  assert.equal(
    evaluateMatchPreview({
      player1Id: 1,
      player2Id: 2,
      score1: 8,
      score2: 6,
      settings: DEFAULT_SETTINGS,
    }).code,
    'RULE_MISMATCH_WIN_BY_TWO',
  );
  assert.equal(
    evaluateMatchPreview({
      player1Id: 1,
      player2Id: 2,
      score1: 8,
      score2: 6,
      settings: { ...DEFAULT_SETTINGS, winByTwo: true },
    }).valid,
    true,
  );
});

test('sanitizePhotoUrl allows safe http(s) and raster data URLs and rejects unsafe or malformed inputs', () => {
  assert.equal(sanitizePhotoUrl('').valid, true);
  assert.equal(sanitizePhotoUrl('https://example.com/avatar.jpg').valid, true);
  assert.equal(sanitizePhotoUrl('data:image/webp;base64,UklGRh4AAABXRUJQVlA4').valid, true);
  assert.equal(sanitizePhotoUrl('javascript:alert(1)').valid, false);
  assert.equal(sanitizePhotoUrl('data:image/svg+xml;base64,PHN2Zz4=').valid, false);
  assert.equal(sanitizePhotoUrl('http://').valid, false);
  assert.equal(sanitizePhotoUrl('https://example.com/avatar"onerror=alert(1).png').valid, false);
  assert.equal(sanitizePhotoUrl('https://example.com/with space.png').valid, false);
  assert.equal(sanitizePhotoUrl('https://example.com/bad<tag>.png').valid, false);
});

test('generateChampionshipFacts builds humorous facts for shutouts, marathon games, and rivalries', async () => {
  const { buildChampionshipSnapshot, INITIAL_PLAYERS: SEED_PLAYERS } = await import(
    '../src/rules.js'
  );
  const { buildMarqueeHeadlines, generateChampionshipFacts } = await import('../public/js/facts.js');

  const emptySnapshot = buildChampionshipSnapshot({
    settings: DEFAULT_SETTINGS,
    players: SEED_PLAYERS.map((p, i) => ({ id: i + 1, ...p, nickname: '', active: true })),
    matches: [],
  });
  const starterFacts = generateChampionshipFacts(emptySnapshot);
  assert.equal(starterFacts.length >= 3, true);
  assert.match(starterFacts[0].text, /jogadores inscritos/i);

  const players = [
    { id: 1, name: 'Gabriel Sancinetti', nickname: '', color: '#0f4c81', active: true },
    { id: 2, name: 'Leonardo Magalhães', nickname: 'Léo', color: '#00796b', active: true },
    { id: 3, name: 'Harlen Mendes', nickname: '', color: '#e65100', active: true },
  ];
  const matches = [
    {
      id: 1,
      player1Id: 1,
      player2Id: 2,
      score1: 7,
      score2: 0,
      playedAt: '2026-12-03T12:00:00Z',
    },
    {
      id: 2,
      player1Id: 1,
      player2Id: 2,
      score1: 7,
      score2: 2,
      playedAt: '2026-12-03T12:15:00Z',
    },
    {
      id: 3,
      player1Id: 3,
      player2Id: 2,
      score1: 15,
      score2: 13,
      playedAt: '2026-12-03T12:30:00Z',
    },
  ];
  const snapshot = buildChampionshipSnapshot({
    settings: { ...DEFAULT_SETTINGS, winByTwo: true },
    players,
    matches,
  });

  const facts = generateChampionshipFacts(snapshot);
  assert.equal(facts.some((f) => /Léo/.test(f.text) && /7×0/.test(f.text)), true);
  assert.equal(facts.some((f) => /A maior partida foi de 15×13/.test(f.text)), true);
  assert.equal(facts.some((f) => /Freguesia|Gabriel/.test(f.text)), true);

  const marquee = buildMarqueeHeadlines(facts);
  assert.equal(marquee.length > 0 && marquee.length <= 8, true);
});

test('RESENHA_PACK provides 30+ unique phrases, new dynamic situations trigger, and marquee rotates gradually', async () => {
  const { buildChampionshipSnapshot, INITIAL_PLAYERS: SEED_PLAYERS } = await import(
    '../src/rules.js'
  );
  const {
    RESENHA_PACK,
    buildMarqueeHeadlines,
    generateChampionshipFacts,
    generateDoublesFacts,
  } = await import('../public/js/facts.js');

  assert.equal(RESENHA_PACK.length >= 50, true);
  assert.equal(new Set(RESENHA_PACK.map((item) => item.key)).size, RESENHA_PACK.length);

  const players = SEED_PLAYERS.slice(0, 5).map((p, idx) => ({
    id: idx + 1,
    ...p,
    nickname: '',
    active: true,
  }));
  const matches = [
    // 7x1 ("Gol de honra") + same-day split between 1 & 2
    { id: 1, player1Id: 1, player2Id: 2, score1: 7, score2: 1, playedAt: '2026-12-04T11:00:00Z' },
    { id: 2, player1Id: 2, player2Id: 1, score1: 7, score2: 6, playedAt: '2026-12-04T11:15:00Z' },
    // 2 shutouts by player 1 -> "Fábrica de pneus"
    { id: 3, player1Id: 1, player2Id: 3, score1: 7, score2: 0, playedAt: '2026-12-04T11:25:00Z' },
    { id: 4, player1Id: 1, player2Id: 4, score1: 7, score2: 0, playedAt: '2026-12-04T11:35:00Z' },
    // Player 2 gets into another 6x6+ match -> "Coração de aço"
    { id: 5, player1Id: 3, player2Id: 2, score1: 7, score2: 6, playedAt: '2026-12-04T11:45:00Z' },
  ];

  const snapshot = buildChampionshipSnapshot({
    settings: DEFAULT_SETTINGS,
    players,
    matches,
  });

  const facts = generateChampionshipFacts(snapshot);
  assert.equal(facts.length >= 35, true);
  assert.equal(facts.some((f) => f.category === 'GOL DE HONRA'), true);
  assert.equal(facts.some((f) => f.category === 'FÁBRICA DE PNEUS'), true);
  assert.equal(facts.some((f) => f.category === 'TROCO NA HORA'), true);
  assert.equal(facts.some((f) => f.category === 'CORAÇÃO DE AÇO'), true);
  assert.equal(facts.some((f) => f.category === 'CADÊ VOCÊ?'), true);

  const pageA = buildMarqueeHeadlines(facts, { maxItems: 8, offset: 0 });
  const pageB = buildMarqueeHeadlines(facts, { maxItems: 8, offset: 6 });
  assert.equal(pageA.length, 8);
  assert.equal(pageB.length, 8);
  assert.notDeepEqual(
    pageA.map((h) => h.id),
    pageB.map((h) => h.id),
  );

  const doublesFacts = generateDoublesFacts(snapshot);
  assert.equal(doublesFacts.length >= 30, true);
});

test('computeHeadToHeadComparison computes duel metrics, overall stats, best win, and streak across server and client', () => {
  const players = [
    { id: 1, name: 'Gustavo', color: '#0f4c81', active: true },
    { id: 2, name: 'Deivid', color: '#e65100', active: true },
    { id: 3, name: 'Harlen', color: '#00796b', active: true },
  ];
  const matches = [
    // Earliest: Deivid beats Gustavo 7x5
    { id: 1, player1Id: 2, player2Id: 1, score1: 7, score2: 5, playedAt: '2026-12-03T10:00:00Z' },
    // Gustavo beats Harlen 7x2 (overall boost)
    { id: 2, player1Id: 1, player2Id: 3, score1: 7, score2: 2, playedAt: '2026-12-03T11:00:00Z' },
    // Gustavo beats Deivid 7x1
    { id: 3, player1Id: 1, player2Id: 2, score1: 7, score2: 1, playedAt: '2026-12-03T12:00:00Z' },
    // Most recent: Gustavo beats Deivid 9x7
    { id: 4, player1Id: 1, player2Id: 2, score1: 9, score2: 7, playedAt: '2026-12-03T12:42:00Z' },
  ];
  const standings = computeStandings(players, matches, DEFAULT_SETTINGS);

  const serverCmp = computeHeadToHeadComparison(1, 2, { standings, matches });
  const clientCmp = clientComputeHeadToHeadComparison(1, 2, { standings, matches });
  assert.deepEqual(clientCmp, serverCmp);

  assert.equal(serverCmp.totalMatches, 3);
  assert.equal(serverCmp.streakWinnerId, 1);
  assert.equal(serverCmp.streakCount, 2);

  assert.equal(serverCmp.playerA.h2hWins, 2);
  assert.equal(serverCmp.playerA.h2hLosses, 1);
  assert.equal(serverCmp.playerA.h2hWinRate, 67);
  assert.equal(serverCmp.playerA.h2hPointsFor, 21);
  assert.equal(serverCmp.playerA.h2hPointsAgainst, 15);
  assert.equal(serverCmp.playerA.h2hPointDiff, 6);
  assert.equal(serverCmp.playerA.h2hAvgPoints, 7);
  assert.deepEqual(serverCmp.playerA.h2hBestWin, { scoreFor: 7, scoreAgainst: 1, margin: 6 });
  assert.equal(serverCmp.playerA.rank, 1);
  assert.equal(serverCmp.playerA.overallWinRate, 75);

  assert.equal(serverCmp.playerB.h2hWins, 1);
  assert.equal(serverCmp.playerB.h2hWinRate, 33);
  assert.equal(serverCmp.playerB.h2hAvgPoints, 5);
  assert.deepEqual(serverCmp.playerB.h2hBestWin, { scoreFor: 7, scoreAgainst: 5, margin: 2 });
  assert.equal(serverCmp.playerB.rank, 2);
  assert.equal(serverCmp.playerB.overallWinRate, 33);
});

test('fair points system ranks 10 games / 6 wins ahead of 3 games / 3 wins while preventing 0-win spam from passing undefeated', () => {
  const players = [
    { id: 1, name: 'Ativo Forte', color: '#0f4c81', active: true },
    { id: 2, name: 'Invicto Curto', color: '#e65100', active: true },
    { id: 3, name: 'Só Derrotas', color: '#00796b', active: true },
    { id: 4, name: 'Sparring', color: '#6a1b9a', active: true },
  ];

  let nextId = 1;
  const matches = [];
  const addMatch = (winnerId, loserId) => {
    matches.push({
      id: nextId++,
      player1Id: winnerId,
      player2Id: loserId,
      score1: 7,
      score2: 4,
      playedAt: `2026-12-04T10:${String(nextId).padStart(2, '0')}:00Z`,
    });
  };

  // Player 1: 6V - 4D (10 games, 60% winRate -> 28 pts)
  for (let i = 0; i < 6; i += 1) addMatch(1, 4);
  for (let i = 0; i < 4; i += 1) addMatch(4, 1);

  // Player 2: 3V - 0D (3 games, 100% winRate -> 12 pts)
  for (let i = 0; i < 3; i += 1) addMatch(2, 4);

  // Player 3: 0V - 10D (10 games, 0% winRate -> 10 pts)
  for (let i = 0; i < 10; i += 1) addMatch(4, 3);

  const standings = computeStandings(players, matches, DEFAULT_SETTINGS);
  const clientStandings = clientComputeStandings(players, matches, DEFAULT_SETTINGS);
  assert.deepEqual(clientStandings, standings);

  const byId = new Map(standings.map((row) => [row.playerId, row]));
  assert.equal(byId.get(1).championshipPoints, 28);
  assert.equal(byId.get(2).championshipPoints, 12);
  assert.equal(byId.get(3).championshipPoints, 10);

  // 10 games / 6 wins (60%) MUST outrank 3 games / 3 wins (100%)
  assert.equal(byId.get(1).rank < byId.get(2).rank, true);
  // 3 games / 3 wins MUST still stay ahead of 0V - 10D
  assert.equal(byId.get(2).rank < byId.get(3).rank, true);

  // Doubles teams and individual doubles standings use the same fair points rule
  const doublesMatches = [
    ...Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      team1Player1Id: 1,
      team1Player2Id: 4,
      team2Player1Id: 2,
      team2Player2Id: 3,
      score1: 7,
      score2: 3,
      playedAt: `2026-12-04T11:0${i}:00Z`,
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      id: i + 10,
      team1Player1Id: 2,
      team1Player2Id: 3,
      team2Player1Id: 1,
      team2Player2Id: 4,
      score1: 7,
      score2: 4,
      playedAt: `2026-12-04T11:1${i}:00Z`,
    })),
  ];
  const dStandings = computeDoublesStandings(players, doublesMatches, DEFAULT_SETTINGS);
  const dTeams = computeDoublesTeams(players, doublesMatches, dStandings, DEFAULT_SETTINGS);
  assert.equal(dTeams[0].teamKey, '1:4');
  assert.equal(dTeams[0].championshipPoints, 28);
  assert.equal(dTeams[1].teamKey, '2:3');
  assert.equal(dTeams[1].championshipPoints, 22);

  // Admin can customize or disable participation points cleanly
  assert.equal(validateSettings({ pointsPerParticipation: 0 }).settings.pointsPerParticipation, 0);
  assert.equal(validateSettings({ pointsPerParticipation: 2 }).settings.pointsPerParticipation, 2);
  assert.equal(validateSettings({ pointsPerParticipation: -1 }).valid, false);
  assert.equal(validateSettings({ pointsPerParticipation: 6 }).valid, false);
});

test('deuce/overtime loss (6x6+ such as 15x13, 8x6, or 7x6) awards 2 pts while 7x0 awards 1 pt across singles and doubles', () => {
  // Unit score award check
  assert.deepEqual(getMatchScoreAward(7, 0, DEFAULT_SETTINGS), {
    isDeuce: false,
    winnerPoints: 4,
    loserPoints: 1,
  });
  assert.deepEqual(getMatchScoreAward(7, 5, DEFAULT_SETTINGS), {
    isDeuce: false,
    winnerPoints: 4,
    loserPoints: 1,
  });
  assert.deepEqual(getMatchScoreAward(7, 6, DEFAULT_SETTINGS), {
    isDeuce: true,
    winnerPoints: 4,
    loserPoints: 2,
  });
  assert.deepEqual(getMatchScoreAward(15, 13, { ...DEFAULT_SETTINGS, winByTwo: true }), {
    isDeuce: true,
    winnerPoints: 4,
    loserPoints: 2,
  });
  // Regular 11-point sets like 11x7, 11x6, 11x8 did not go to overtime/deuce -> loser earns 1 pt
  for (const [s1, s2] of [
    [11, 6],
    [11, 7],
    [11, 8],
  ]) {
    assert.deepEqual(getMatchScoreAward(s1, s2, DEFAULT_SETTINGS), {
      isDeuce: false,
      winnerPoints: 4,
      loserPoints: 1,
    });
    assert.deepEqual(getMatchScoreAward(s1, s2, { ...DEFAULT_SETTINGS, winByTwo: true }), {
      isDeuce: false,
      winnerPoints: 4,
      loserPoints: 1,
    });
  }
  assert.deepEqual(getMatchScoreAward(11, 9, DEFAULT_SETTINGS), {
    isDeuce: false,
    winnerPoints: 4,
    loserPoints: 1,
  });
  assert.deepEqual(getMatchScoreAward(11, 9, { ...DEFAULT_SETTINGS, winByTwo: true }), {
    isDeuce: true,
    winnerPoints: 4,
    loserPoints: 2,
  });
  assert.deepEqual(getMatchScoreAward(11, 10, DEFAULT_SETTINGS), {
    isDeuce: true,
    winnerPoints: 4,
    loserPoints: 2,
  });

  const players = [
    { id: 1, name: 'Vencedor', color: '#0f4c81', active: true },
    { id: 2, name: 'Lutou 15x13', color: '#e65100', active: true },
    { id: 3, name: 'Levou 7x0', color: '#00796b', active: true },
    { id: 4, name: 'Parceiro', color: '#6a1b9a', active: true },
  ];

  const singlesMatches = [
    { id: 1, player1Id: 1, player2Id: 2, score1: 15, score2: 13, playedAt: '2026-12-04T12:00:00Z' },
    { id: 2, player1Id: 1, player2Id: 3, score1: 7, score2: 0, playedAt: '2026-12-04T12:10:00Z' },
  ];
  const standings = computeStandings(players, singlesMatches, {
    ...DEFAULT_SETTINGS,
    winByTwo: true,
  });
  const byId = new Map(standings.map((r) => [r.playerId, r]));
  assert.equal(byId.get(1).championshipPoints, 8);
  assert.equal(byId.get(2).championshipPoints, 2); // Lost 15x13 -> 2 pts!
  assert.equal(byId.get(3).championshipPoints, 1); // Lost 7x0 -> 1 pt!
  assert.equal(byId.get(2).rank < byId.get(3).rank, true);

  // Doubles mirrors identical rule for both players and teams
  const doublesMatches = [
    {
      id: 1,
      team1Player1Id: 1,
      team1Player2Id: 4,
      team2Player1Id: 2,
      team2Player2Id: 3,
      score1: 8,
      score2: 6,
      playedAt: '2026-12-04T12:20:00Z',
    },
  ];
  const dStandings = computeDoublesStandings(players, doublesMatches, {
    ...DEFAULT_SETTINGS,
    winByTwo: true,
  });
  const dById = new Map(dStandings.map((r) => [r.playerId, r]));
  assert.equal(dById.get(1).championshipPoints, 4);
  assert.equal(dById.get(2).championshipPoints, 2);

  const dTeams = computeDoublesTeams(players, doublesMatches, dStandings, {
    ...DEFAULT_SETTINGS,
    winByTwo: true,
  });
  assert.equal(dTeams.find((t) => t.teamKey === '1:4').championshipPoints, 4);
  assert.equal(dTeams.find((t) => t.teamKey === '2:3').championshipPoints, 2);

  // Validation guards keep overtimeLossBonus < pointsPerWin
  assert.equal(validateSettings({ pointsPerWin: 3, overtimeLossBonus: 1 }).valid, true);
  assert.equal(validateSettings({ pointsPerWin: 3, overtimeLossBonus: 3 }).valid, false);
  assert.equal(validateSettings({ pointsPerWin: 3, overtimeLossBonus: -1 }).valid, false);
});

test('accepted X1 challenges award +5 pts to winner and -1 pt to loser across server and client rules', () => {
  assert.equal(CHALLENGE_WIN_POINTS, 5);
  assert.equal(CHALLENGE_LOSS_POINTS, -1);

  assert.deepEqual(
    getMatchScoreAward(8, 6, { ...DEFAULT_SETTINGS, winByTwo: true }, { isChallenge: true }),
    {
      isDeuce: false,
      isChallenge: true,
      winnerPoints: 5,
      loserPoints: -1,
    },
  );

  const players = [
    { id: 1, name: 'Desafiante', color: '#0f4c81', active: true },
    { id: 2, name: 'Desafiado', color: '#e65100', active: true },
    { id: 3, name: 'Neutro', color: '#00796b', active: true },
  ];
  const matches = [
    // Match 1 resolves an accepted challenge (1 wins -> +5, 2 loses -> -1)
    { id: 10, player1Id: 1, player2Id: 2, score1: 7, score2: 5, playedAt: '2026-12-04T13:00:00Z' },
    // Match 2 had a declined challenge -> normal +4 / +1
    { id: 11, player1Id: 1, player2Id: 3, score1: 7, score2: 2, playedAt: '2026-12-04T13:10:00Z' },
  ];
  const challenges = [
    {
      id: 1,
      challengerId: 1,
      challengedId: 2,
      status: 'completed',
      acceptanceStatus: 'accepted',
      matchId: 10,
      createdAt: '2026-12-04T12:55:00Z',
    },
    {
      id: 2,
      challengerId: 1,
      challengedId: 3,
      status: 'declined',
      acceptanceStatus: 'declined',
      matchId: null,
      createdAt: '2026-12-04T13:05:00Z',
    },
  ];

  const srvSnap = buildChampionshipSnapshot({
    settings: DEFAULT_SETTINGS,
    players,
    matches,
    challenges,
  });
  const cliSnap = clientBuildChampionshipSnapshot({
    settings: DEFAULT_SETTINGS,
    players,
    matches,
    challenges,
  });

  for (const snap of [srvSnap, cliSnap]) {
    const map = new Map(snap.standings.map((r) => [r.playerId, r]));
    assert.equal(map.get(1).championshipPoints, 9); // +5 + 4
    assert.equal(map.get(2).championshipPoints, -1); // -1
    assert.equal(map.get(3).championshipPoints, 1); // +1
    assert.equal(snap.matches.find((m) => m.id === 10).isChallenge, true);
    assert.equal(snap.matches.find((m) => m.id === 11).isChallenge, false);
  }
});

test('info modal tabs, challenge cards, and profile modal UI render and switch without Editar / Foto', async () => {
  function makeStubEl() {
    const listeners = new Map();
    const classSet = new Set();
    const el = {
      id: '',
      innerHTML: '',
      hidden: true,
      style: {},
      dataset: {},
      classList: {
        contains: (c) => classSet.has(c),
        add: (c) => classSet.add(c),
        remove: (c) => classSet.delete(c),
      },
      addEventListener: (evt, fn) => {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      removeEventListener: () => {},
      querySelector: () => el,
      querySelectorAll: () => [],
      trigger: (evt) => (listeners.get(evt) || []).forEach((fn) => fn({ target: el, stopPropagation() {} })),
    };
    return el;
  }

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.window = { scrollY: 0, scrollTo: () => {} };
  globalThis.document = {
    body: { classList: { contains: () => false, add: () => {}, remove: () => {} }, style: {} },
    documentElement: { classList: { add: () => {}, remove: () => {} } },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    const { openPlayerHistoryModal, openScoringInfoModal } = await import(
      '../public/js/components/modals.js'
    );
    const { renderProfilesView } = await import('../public/js/components/profilesView.js');

    // Track clickable elements inside a modal container by regex scanning innerHTML
    const makeContainer = () => {
      const clickRegistry = new Map();
      const bodyProxy = {
        get innerHTML() {
          return box.innerHTML;
        },
        set innerHTML(v) {
          box.innerHTML = v;
        },
      };
      const box = {
        id: 'modal-root',
        innerHTML: '',
        hidden: true,
        style: {},
        addEventListener: () => {},
        removeEventListener: () => {},
        querySelector: (sel) => {
          if (sel === '.modal-body') return bodyProxy;
          if (sel === '#history-opp-filter') return null;
          return {
            innerHTML: '',
            textContent: '',
            hidden: false,
            style: {},
            querySelectorAll: () => [],
            addEventListener: (ev, fn) => {
              if (ev === 'click') clickRegistry.set(sel, fn);
            },
          };
        },
        querySelectorAll: (sel) => {
          if (sel === '[data-info-tab]') {
            return ['scoring', 'challenge'].map((tab) => ({
              dataset: { infoTab: tab },
              addEventListener: (ev, fn) => {
                if (ev === 'click') clickRegistry.set(`[data-info-tab="${tab}"]`, fn);
              },
            }));
          }
          return [];
        },
        clickSelector: (sel) => clickRegistry.get(sel)?.(),
      };
      return box;
    };

    const sampleSnap = buildChampionshipSnapshot({
      settings: DEFAULT_SETTINGS,
      players: [
        { id: 1, name: 'Gabriel Sancinetti', color: '#0f4c81', active: true },
        { id: 2, name: 'Harlen Mendes', color: '#e65100', active: true },
      ],
      matches: [
        { id: 1, player1Id: 1, player2Id: 2, score1: 7, score2: 3, playedAt: '2026-12-04T14:00:00Z' },
      ],
      challenges: [
        {
          id: 9,
          challengerId: 1,
          challengedId: 2,
          status: 'open',
          acceptanceStatus: 'pending',
          createdAt: '2026-12-04T14:05:00Z',
        },
      ],
    });

    // 1. Info modal starts on Pontuação and switches to Desafio tab
    const infoRoot = makeContainer();
    openScoringInfoModal({ modalRoot: infoRoot, state: sampleSnap });
    assert.match(infoRoot.innerHTML, /data-info-tab="scoring"/);
    assert.match(infoRoot.innerHTML, /data-info-tab="challenge"/);
    assert.match(infoRoot.innerHTML, /Por que esse sistema é mais justo\?/);

    infoRoot.clickSelector('[data-info-tab="challenge"]');
    assert.match(infoRoot.innerHTML, /Desafiante vs Desafiado/);
    assert.match(infoRoot.innerHTML, /\+5 pts/);
    assert.match(infoRoot.innerHTML, /-1 pt/);
    assert.match(infoRoot.innerHTML, /Aceitar ou negar/);

    // 2. Profile modal no longer contains "Editar / Foto"
    const profRoot = makeContainer();
    openPlayerHistoryModal({
      modalRoot: profRoot,
      playerId: 1,
      state: sampleSnap,
      onPlayWithPlayer: () => {},
      onChallengePlayer: () => {},
      onEditMatch: () => {},
      onDeleteMatch: () => {},
    });
    assert.doesNotMatch(profRoot.innerHTML, /Editar \/ Foto/);
    assert.doesNotMatch(profRoot.innerHTML, /profile-edit-btn/);

    // 3. Challenge board shows Aceitar / Negar ONLY for challenged player (id 2), wait label for challenger (id 1)
    const homeChallenged = makeStubEl();
    renderProfilesView({
      container: homeChallenged,
      state: sampleSnap,
      currentUser: { id: 2, name: 'Harlen Mendes', linkedPlayerId: 2 },
    });
    assert.match(homeChallenged.innerHTML, /data-accept-challenge="9"/);
    assert.match(homeChallenged.innerHTML, /data-decline-challenge="9"/);

    const homeChallenger = makeStubEl();
    renderProfilesView({
      container: homeChallenger,
      state: sampleSnap,
      currentUser: { id: 1, name: 'Gabriel Sancinetti', linkedPlayerId: 1 },
    });
    assert.doesNotMatch(homeChallenger.innerHTML, /data-accept-challenge="9"/);
    assert.match(homeChallenger.innerHTML, /Aguardando resposta/);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('latest match winner stays pre-filled in new solo and doubles modals after saving', async () => {
  const players = [
    { id: 1, name: 'Aneska Karina', color: '#c2185b', active: true },
    { id: 2, name: 'Gabriel Sancinetti', color: '#0f4c81', active: true },
    { id: 3, name: 'Harlen Mendes', color: '#e65100', active: true },
    { id: 4, name: 'Leonardo Magalhães', color: '#00796b', active: true },
    { id: 5, name: 'Bruno Grun', color: '#2e7d32', active: false },
  ];

  // Empty history -> null
  assert.equal(getLatestSoloWinnerId([], players), null);
  assert.equal(getLatestDoublesWinnerIds([], players), null);

  const soloMatches = [
    {
      id: 1,
      player1Id: 1,
      player2Id: 2,
      score1: 7,
      score2: 2,
      playedAt: '2026-12-08T14:00:00Z',
      createdAt: '2026-12-08T14:00:00Z',
    },
    {
      id: 2,
      player1Id: 2,
      player2Id: 3,
      score1: 4,
      score2: 7,
      playedAt: '2026-12-08T13:00:00Z',
      createdAt: '2026-12-08T15:00:00Z', // Saved most recently -> player 3 (Harlen) won
    },
  ];
  const doublesMatches = [
    {
      id: 10,
      team1Player1Id: 1,
      team1Player2Id: 2,
      team2Player1Id: 3,
      team2Player2Id: 4,
      score1: 3,
      score2: 7,
      playedAt: '2026-12-08T15:10:00Z',
      createdAt: '2026-12-08T15:10:00Z',
    },
  ];

  assert.equal(getLatestSoloWinnerId(soloMatches, players), 3);
  assert.equal(clientGetLatestSoloWinnerId(soloMatches, players), 3);
  assert.deepEqual(getLatestDoublesWinnerIds(doublesMatches, players), [3, 4]);
  assert.deepEqual(clientGetLatestDoublesWinnerIds(doublesMatches, players), [3, 4]);

  // Inactive winner is skipped cleanly
  assert.equal(
    getLatestSoloWinnerId(
      [{ id: 9, player1Id: 5, player2Id: 1, score1: 7, score2: 1, createdAt: '2026-12-08T16:00:00Z' }],
      players,
    ),
    null,
  );

  // Verify Solo & Doubles modals pre-fill Slot 1 / Dupla A with the latest winner and leave opponent slots empty
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.window = { scrollY: 0, scrollTo: () => {} };
  globalThis.document = {
    body: { classList: { contains: () => false, add: () => {}, remove: () => {} }, style: {} },
    documentElement: { classList: { add: () => {}, remove: () => {} } },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const makeTrackedModalRoot = () => {
    const nodes = new Map();
    const getNode = (sel) => {
      if (!nodes.has(sel)) {
        const classes = new Set();
        const listeners = new Map();
        const node = {
          textContent: '',
          innerHTML: '',
          value: '',
          disabled: false,
          hidden: false,
          style: {},
          className: '',
          dataset: {},
          classList: {
            toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
            contains: (c) => classes.has(c),
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
          },
          _classes: classes,
          addEventListener: (ev, fn) => {
            if (!listeners.has(ev)) listeners.set(ev, []);
            listeners.get(ev).push(fn);
          },
          trigger: (ev) => (listeners.get(ev) || []).forEach((fn) => fn({ target: node })),
          querySelectorAll: () => [],
          querySelector: (s) => getNode(s),
        };
        nodes.set(sel, node);
      }
      return nodes.get(sel);
    };
    const root = {
      id: 'modal-root',
      innerHTML: '',
      hidden: true,
      style: {},
      addEventListener: () => {},
      removeEventListener: () => {},
      querySelector: (sel) => getNode(sel),
      querySelectorAll: (sel) => {
        if (sel === '[data-dslot]') {
          return [0, 1, 2, 3].map((idx) => {
            const btn = getNode(`[data-dslot="${idx}"]`);
            btn.dataset = { dslot: String(idx) };
            return btn;
          });
        }
        return [];
      },
      _nodes: nodes,
    };
    return root;
  };

  try {
    const { openMatchModal } = await import('../public/js/components/modals.js');
    const { openDoublesMatchModal } = await import('../public/js/components/doublesModals.js');
    const { openChallengeModal } = await import('../public/js/components/challengeModals.js');
    const snap = buildChampionshipSnapshot({
      settings: DEFAULT_SETTINGS,
      players,
      matches: soloMatches,
      doublesMatches,
    });

    const soloRoot = makeTrackedModalRoot();
    openMatchModal({ modalRoot: soloRoot, state: snap });
    assert.match(soloRoot.innerHTML, /id="slot-select-1"/);
    assert.match(soloRoot.innerHTML, /id="slot-select-2"/);
    assert.doesNotMatch(soloRoot.innerHTML, /player-picker-area|fallback-p/);
    assert.equal(soloRoot._nodes.get('#slot-name-1').textContent, 'Harlen M.');
    assert.equal(soloRoot._nodes.get('#slot-label-1').textContent, 'Jogador 1 • 🏆 Vencedor');
    assert.equal(soloRoot._nodes.get('#slot-name-2').textContent, 'Escolher...');
    assert.equal(soloRoot._nodes.get('#slot-btn-2')._classes.has('is-picking'), true);
    assert.equal(soloRoot._nodes.get('#save-match-btn').disabled, true);

    // Selecting directly on slot 2 picks challenger; swapping onto slot 1's player swaps slots
    soloRoot._nodes.get('#slot-select-2').value = '2';
    soloRoot._nodes.get('#slot-select-2').trigger('change');
    assert.equal(soloRoot._nodes.get('#slot-name-2').textContent, 'Gabriel S.');
    soloRoot._nodes.get('#slot-select-2').value = '3';
    soloRoot._nodes.get('#slot-select-2').trigger('change');
    assert.equal(soloRoot._nodes.get('#slot-name-1').textContent, 'Gabriel S.');
    assert.equal(soloRoot._nodes.get('#slot-name-2').textContent, 'Harlen M.');

    const duoRoot = makeTrackedModalRoot();
    openDoublesMatchModal({ modalRoot: duoRoot, state: snap });
    assert.match(duoRoot.innerHTML, /id="dslot-select-0"/);
    assert.match(duoRoot.innerHTML, /id="dslot-select-3"/);
    assert.doesNotMatch(duoRoot.innerHTML, /doubles-picker-area|dfallback-/);
    assert.equal(duoRoot._nodes.get('#dslot-name-0').textContent, 'Harlen M.');
    assert.equal(duoRoot._nodes.get('#dslot-name-1').textContent, 'Leonardo M.');
    assert.equal(
      duoRoot._nodes.get('.doubles-team-box.is-t1 .doubles-team-box-title').textContent,
      'Dupla A • 🏆 Vencedora',
    );
    assert.equal(duoRoot._nodes.get('#dslot-name-2').textContent, 'Escolher...');
    assert.equal(duoRoot._nodes.get('#dslot-name-3').textContent, 'Escolher...');
    assert.equal(duoRoot._nodes.get('#save-doubles-btn').disabled, true);

    duoRoot._nodes.get('#dslot-select-2').value = '1';
    duoRoot._nodes.get('#dslot-select-2').trigger('change');
    assert.equal(duoRoot._nodes.get('#dslot-name-2').textContent, 'Aneska K.');

    const chRoot = makeTrackedModalRoot();
    openChallengeModal({ modalRoot: chRoot, state: snap });
    assert.match(chRoot.innerHTML, /id="ch-select-1"/);
    assert.match(chRoot.innerHTML, /id="ch-select-2"/);
    assert.doesNotMatch(chRoot.innerHTML, /ch-picker-area/);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('mobile/webview resilience: realtimeSync and browserStore survive SecurityError on BroadcastChannel, WebSocket, EventSource, and localStorage', async () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevBC = globalThis.BroadcastChannel;
  const prevWS = globalThis.WebSocket;
  const prevES = globalThis.EventSource;

  globalThis.window = {
    location: { protocol: 'https:', hostname: 'pingpong.vercel.app' },
    localStorage: {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.BroadcastChannel = class {
    constructor() {
      throw new Error('SecurityError: BroadcastChannel blocked');
    }
  };
  globalThis.WebSocket = class {
    constructor() {
      throw new Error('SecurityError: WebSocket blocked');
    }
  };
  globalThis.EventSource = class {
    constructor() {
      throw new Error('SecurityError: EventSource blocked');
    }
  };

  try {
    const { createRealtimeSync } = await import('../public/js/realtimeSync.js');
    const { createBrowserStore } = await import('../public/js/browserRepo.js');
    const { compareNamesPt } = await import('../public/js/domain.js');

    const sync = createRealtimeSync({
      getRevision: () => 'rev-1',
      getStorageMode: () => 'supabase',
      onRemoteState: () => {},
      onStatusChange: () => {},
    });
    sync.start({ mode: 'supabase', url: 'https://x.supabase.co', publishableKey: 'sb_publishable_x' });
    sync.start({ mode: 'sse', eventsUrl: '/api/events', pollMs: 5000 });
    sync.markLocalMutation('rev-2');
    sync.destroy();

    const browserRepo = createBrowserStore();
    const state = await browserRepo.getState();
    assert.equal(state.players.length, 7);
    assert.equal(compareNamesPt('Ana', 'Bruno') < 0, true);
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevBC === undefined) delete globalThis.BroadcastChannel;
    else globalThis.BroadcastChannel = prevBC;
    if (prevWS === undefined) delete globalThis.WebSocket;
    else globalThis.WebSocket = prevWS;
    if (prevES === undefined) delete globalThis.EventSource;
    else globalThis.EventSource = prevES;
  }
});

test('solo and doubles modals support live + / - real-time score stepper, reset, and swap', async () => {
  const players = [
    { id: 1, name: 'Aneska Karina', color: '#c2185b', active: true },
    { id: 2, name: 'Gabriel Sancinetti', color: '#0f4c81', active: true },
    { id: 3, name: 'Harlen Mendes', color: '#e65100', active: true },
    { id: 4, name: 'Leonardo Magalhães', color: '#00796b', active: true },
  ];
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

  function makeInteractiveModalRoot() {
    const nodes = new Map();
    const getNode = (sel) => {
      if (!nodes.has(sel)) {
        const classes = new Set();
        const listeners = new Map();
        const node = {
          textContent: '',
          innerHTML: '',
          value: '',
          disabled: false,
          hidden: false,
          style: {},
          className: '',
          dataset: {},
          classList: {
            toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : force ? classes.add(c) : classes.delete(c)),
            contains: (c) => classes.has(c),
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
          },
          _classes: classes,
          addEventListener: (ev, fn) => {
            if (!listeners.has(ev)) listeners.set(ev, []);
            listeners.get(ev).push(fn);
          },
          trigger: (ev) => (listeners.get(ev) || []).forEach((fn) => fn({ target: node, preventDefault() {} })),
          querySelectorAll: () => [],
          querySelector: (s) => getNode(s),
        };
        nodes.set(sel, node);
      }
      return nodes.get(sel);
    };
    return {
      id: 'modal-root',
      innerHTML: '',
      hidden: true,
      style: {},
      addEventListener: () => {},
      removeEventListener: () => {},
      querySelector: (sel) => getNode(sel),
      querySelectorAll: (sel) =>
        sel === '[data-dslot]'
          ? [0, 1, 2, 3].map((idx) => {
              const btn = getNode(`[data-dslot="${idx}"]`);
              btn.dataset = { dslot: String(idx) };
              return btn;
            })
          : [],
      _nodes: nodes,
    };
  }

  try {
    const { openMatchModal } = await import('../public/js/components/modals.js');
    const { openDoublesMatchModal } = await import('../public/js/components/doublesModals.js');
    const snap = buildChampionshipSnapshot({
      settings: DEFAULT_SETTINGS,
      players,
      matches: [],
      doublesMatches: [],
    });

    const soloRoot = makeInteractiveModalRoot();
    openMatchModal({ modalRoot: soloRoot, state: snap });
    assert.match(soloRoot.innerHTML, /id="score-plus-1"/);
    assert.match(soloRoot.innerHTML, /id="score-minus-1"/);
    assert.match(soloRoot.innerHTML, /id="score-reset-btn"/);
    assert.equal(soloRoot._nodes.get('#score-minus-1').disabled, true);
    assert.equal(soloRoot._nodes.get('#score-minus-2').disabled, true);
    assert.equal(soloRoot._nodes.get('#score-reset-btn').hidden, true);

    for (let i = 0; i < 7; i += 1) soloRoot._nodes.get('#score-plus-1').trigger('click');
    assert.equal(soloRoot._nodes.get('#score-input-1').value, '7');
    assert.equal(soloRoot._nodes.get('#score-input-2').value, '0');
    assert.equal(soloRoot._nodes.get('#score-minus-1').disabled, false);
    assert.equal(soloRoot._nodes.get('#score-minus-2').disabled, true);
    assert.equal(soloRoot._nodes.get('#score-reset-btn').hidden, false);
    assert.equal(soloRoot._nodes.get('#save-match-btn').disabled, false);

    soloRoot._nodes.get('#score-minus-1').trigger('click');
    assert.equal(soloRoot._nodes.get('#score-input-1').value, '6');
    assert.equal(soloRoot._nodes.get('#save-match-btn').disabled, true);

    soloRoot._nodes.get('#swap-players-btn').trigger('click');
    assert.equal(soloRoot._nodes.get('#score-input-1').value, '0');
    assert.equal(soloRoot._nodes.get('#score-input-2').value, '6');

    soloRoot._nodes.get('#score-reset-btn').trigger('click');
    assert.equal(soloRoot._nodes.get('#score-input-1').value, '');
    assert.equal(soloRoot._nodes.get('#score-input-2').value, '');
    assert.equal(soloRoot._nodes.get('#score-reset-btn').hidden, true);

    const duoRoot = makeInteractiveModalRoot();
    openDoublesMatchModal({ modalRoot: duoRoot, state: snap });
    assert.match(duoRoot.innerHTML, /id="dscore-plus-1"/);
    assert.match(duoRoot.innerHTML, /id="dscore-minus-2"/);
    assert.match(duoRoot.innerHTML, /id="dscore-reset-btn"/);
    for (let i = 0; i < 7; i += 1) duoRoot._nodes.get('#dscore-plus-2').trigger('click');
    assert.equal(duoRoot._nodes.get('#dscore-input-1').value, '0');
    assert.equal(duoRoot._nodes.get('#dscore-input-2').value, '7');
    assert.equal(duoRoot._nodes.get('#save-doubles-btn').disabled, false);

    duoRoot._nodes.get('#dscore-minus-2').trigger('click');
    assert.equal(duoRoot._nodes.get('#dscore-input-2').value, '6');
    assert.equal(duoRoot._nodes.get('#save-doubles-btn').disabled, true);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('setFormLoading locks inputs with loading shimmer/spinner and cleanly restores prior states on failure', async () => {
  const { setFormLoading } = await import('../public/js/components/modalHost.js');

  const makeMockEl = (tag, { disabled = false, innerHTML = '' } = {}) => {
    const classes = new Set();
    const attrs = new Map();
    const rawDataset = {};
    const el = {
      tag,
      disabled,
      innerHTML,
      textContent: innerHTML,
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        has: (name) => classes.has(name),
      },
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k) ?? null,
      _classes: classes,
    };
    Object.defineProperty(el, 'dataset', {
      get() {
        return rawDataset;
      },
    });
    return el;
  };

  const inputEl = makeMockEl('input');
  const selectEl = makeMockEl('select');
  const preDisabledBtn = makeMockEl('button', { disabled: true, innerHTML: 'Blocked' });
  const saveBtn = makeMockEl('button', { disabled: false, innerHTML: 'Salvar Placar' });

  const formClasses = new Set();
  const formAttrs = new Map();
  const formEl = {
    classList: {
      add: (...names) => names.forEach((n) => formClasses.add(n)),
      remove: (...names) => names.forEach((n) => formClasses.delete(n)),
      has: (n) => formClasses.has(n),
    },
    setAttribute: (k, v) => formAttrs.set(k, v),
    removeAttribute: (k) => formAttrs.delete(k),
    getAttribute: (k) => formAttrs.get(k) ?? null,
    querySelectorAll: (sel) => {
      if (sel.includes('button')) return [inputEl, selectEl, preDisabledBtn, saveBtn];
      return [inputEl, selectEl];
    },
  };

  setFormLoading(formEl, true, { button: saveBtn, loadingText: 'Salvando…' });
  assert.equal(formEl.classList.has('is-loading'), true);
  assert.equal(formEl.getAttribute('aria-busy'), 'true');
  assert.equal(inputEl.disabled, true);
  assert.equal(selectEl.disabled, true);
  assert.equal(inputEl.classList.has('is-input-loading'), true);
  assert.equal(selectEl.classList.has('is-input-loading'), true);
  assert.equal(saveBtn.disabled, true);
  assert.equal(saveBtn.classList.has('is-btn-loading'), true);
  assert.match(saveBtn.innerHTML, /btn-spinner/);
  assert.match(saveBtn.innerHTML, /Salvando…/);

  setFormLoading(formEl, false, { button: saveBtn });
  assert.equal(formEl.classList.has('is-loading'), false);
  assert.equal(formEl.getAttribute('aria-busy'), null);
  assert.equal(inputEl.disabled, false);
  assert.equal(selectEl.disabled, false);
  assert.equal(preDisabledBtn.disabled, true);
  assert.equal(inputEl.classList.has('is-input-loading'), false);
  assert.equal(saveBtn.disabled, false);
  assert.equal(saveBtn.classList.has('is-btn-loading'), false);
  assert.equal(saveBtn.innerHTML, 'Salvar Placar');
});
