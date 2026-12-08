import assert from 'node:assert/strict';
import test from 'node:test';
import { generateChampionshipFacts, generateDoublesFacts } from '../public/js/facts.js';
import {
  buildFilteredViewState,
  getPeriodBounds,
  sortPlayersByMode,
} from '../public/js/periodFilter.js';

test('getPeriodBounds computes local day, week, month and global bounds with clamping', () => {
  const ref = new Date(2026, 11, 7, 15, 30, 0); // 07/12/2026 (Monday)

  const g = getPeriodBounds('global', 0, ref);
  assert.equal(g.period, 'global');
  assert.equal(g.canGoNext, false);

  const today = getPeriodBounds('day', 0, ref);
  assert.equal(today.label, 'Hoje (07/12)');
  assert.equal(today.canGoNext, false);

  const yesterday = getPeriodBounds('day', -1, ref);
  assert.equal(yesterday.label, 'Ontem (06/12)');
  assert.equal(yesterday.canGoNext, true);

  const futureDay = getPeriodBounds('day', 5, ref);
  assert.equal(futureDay.offset, 0);

  const thisWeek = getPeriodBounds('week', 0, ref);
  assert.equal(thisWeek.label, 'Esta semana (07/12–13/12)');
  assert.equal(thisWeek.canGoNext, false);

  const thisMonth = getPeriodBounds('month', 0, ref);
  assert.equal(thisMonth.label, 'Este mês (Dezembro/2026)');
  const prevMonth = getPeriodBounds('month', -1, ref);
  assert.equal(prevMonth.label, 'Novembro/2026');
  assert.equal(prevMonth.canGoNext, true);
});

test('buildFilteredViewState filters X1 & doubles matches and recalculates standings and facts', () => {
  const ref = new Date(2026, 11, 7, 15, 0, 0);
  const state = {
    settings: { pointsToWin: 7, pointsPerWin: 3, pointsPerParticipation: 1, winByTwo: false, championshipName: 'WTT - Senac World' },
    players: [
      { id: 1, name: 'Ana', color: '#111111', active: true },
      { id: 2, name: 'Bia', color: '#222222', active: true },
      { id: 3, name: 'Caio', color: '#333333', active: true },
      { id: 4, name: 'Davi', color: '#444444', active: true },
    ],
    matches: [
      { id: 1, player1Id: 1, player2Id: 2, score1: 7, score2: 3, playedAt: new Date(2026, 11, 7, 10, 0, 0).toISOString() },
      { id: 2, player1Id: 2, player2Id: 1, score1: 7, score2: 4, playedAt: new Date(2026, 10, 20, 14, 0, 0).toISOString() },
    ],
    doublesMatches: [
      { id: 1, team1Player1Id: 1, team1Player2Id: 2, team2Player1Id: 3, team2Player2Id: 4, score1: 7, score2: 2, playedAt: new Date(2026, 11, 7, 11, 0, 0).toISOString() },
      { id: 2, team1Player1Id: 3, team1Player2Id: 4, team2Player1Id: 1, team2Player2Id: 2, score1: 7, score2: 5, playedAt: new Date(2026, 10, 15, 11, 0, 0).toISOString() },
    ],
    teamNames: {},
    challenges: [],
  };

  const { viewState: dayState, bounds: dayBounds } = buildFilteredViewState(state, { period: 'day', offset: 0 }, ref);
  assert.equal(dayState.matches.length, 1);
  assert.equal(dayState.doublesMatches.length, 1);
  const anaDay = dayState.standings.find((s) => s.playerId === 1);
  assert.equal(anaDay.wins, 1);
  assert.equal(anaDay.losses, 0);

  const dayFacts = generateChampionshipFacts(dayState, dayBounds);
  assert.ok(dayFacts.some((f) => f.category === 'RESUMO DO DIA' && f.text.includes('Hoje (07/12)')));

  const dayDoublesFacts = generateDoublesFacts(dayState, dayBounds);
  assert.ok(dayDoublesFacts.some((f) => f.category === 'DUPLAS NO DIA'));

  const { viewState: emptyDay, bounds: emptyBounds } = buildFilteredViewState(state, { period: 'day', offset: -2 }, ref);
  assert.equal(emptyDay.matches.length, 0);
  const emptyFacts = generateChampionshipFacts(emptyDay, emptyBounds);
  assert.equal(emptyFacts[0].category, 'SEM JOGOS NO DIA');
});

test('sortPlayersByMode orders players by winRate, losses, pointsFor, persistent, pointDiff, and streak', () => {
  const players = [
    { id: 1, name: 'Ana', active: true },
    { id: 2, name: 'Bia', active: true },
    { id: 3, name: 'Caio', active: true },
  ];
  const standings = new Map([
    [1, { playerId: 1, rank: 1, played: 4, wins: 4, losses: 0, winRate: 100, pointsFor: 28, pointDiff: 18, streak: 4, streakType: 'V' }],
    [2, { playerId: 2, rank: 2, played: 10, wins: 2, losses: 8, winRate: 20, pointsFor: 45, pointDiff: -12, streak: 2, streakType: 'D' }],
    [3, { playerId: 3, rank: 3, played: 5, wins: 2, losses: 3, winRate: 40, pointsFor: 25, pointDiff: -6, streak: 1, streakType: 'V' }],
  ]);

  assert.equal(sortPlayersByMode(players, standings, 'points')[0].id, 1);
  assert.equal(sortPlayersByMode(players, standings, 'winRate')[0].id, 1);
  assert.equal(sortPlayersByMode(players, standings, 'losses')[0].id, 2);
  assert.equal(sortPlayersByMode(players, standings, 'pointsFor')[0].id, 2);
  assert.equal(sortPlayersByMode(players, standings, 'persistent')[0].id, 2);
  assert.equal(sortPlayersByMode(players, standings, 'pointDiff')[0].id, 1);
  assert.equal(sortPlayersByMode(players, standings, 'streak')[0].id, 1);
});

test('buildFilteredViewState memoizes repeated calls for the same state and bounds', () => {
  const ref = new Date(2026, 11, 7, 15, 0, 0);
  const state = {
    settings: { pointsToWin: 7, pointsPerWin: 3, pointsPerParticipation: 1, winByTwo: false },
    players: [
      { id: 1, name: 'Ana', nickname: '', color: '#f00', photoUrl: '', active: true },
      { id: 2, name: 'Bia', nickname: '', color: '#0f0', photoUrl: '', active: true },
    ],
    matches: [{ id: 1, player1Id: 1, player2Id: 2, score1: 7, score2: 3, playedAt: '2026-12-07T16:00:00.000Z' }],
    doublesMatches: [],
    challenges: [],
  };

  const first = buildFilteredViewState(state, { period: 'day', offset: 0 }, ref);
  const second = buildFilteredViewState(state, { period: 'day', offset: 0 }, ref);
  assert.equal(first.viewState, second.viewState);

  const otherDay = buildFilteredViewState(state, { period: 'day', offset: -1 }, ref);
  assert.notEqual(otherDay.viewState, first.viewState);

  const nextState = { ...state };
  const third = buildFilteredViewState(nextState, { period: 'day', offset: 0 }, ref);
  assert.notEqual(third.viewState, first.viewState);
});
