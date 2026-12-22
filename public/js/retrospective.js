import {
  getMatchPointBreakdown,
  getTeamKey,
  sortByTimestampAndId,
} from './domain.js';

const WEEKDAY_NAMES_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

const WEEKDAY_FROM_INTL = {
  domingo: 0,
  'segunda-feira': 1,
  'terça-feira': 2,
  'quarta-feira': 3,
  'quinta-feira': 4,
  'sexta-feira': 5,
  sábado: 6,
};

let brDateFormatter = null;
try {
  brDateFormatter = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    hour12: false,
    weekday: 'long',
  });
} catch {
  brDateFormatter = null;
}

/**
 * Extract local Brasília hour (0-23) and weekday index (0=Sun..6=Sat) cleanly across browser & Node.
 */
function extractHourAndWeekday(iso) {
  const ts = Date.parse(iso || '');
  if (Number.isNaN(ts)) return null;
  const date = new Date(ts);
  if (brDateFormatter && typeof brDateFormatter.formatToParts === 'function') {
    try {
      const parts = brDateFormatter.formatToParts(date);
      const hourPart = parts.find((p) => p.type === 'hour')?.value;
      const weekdayPart = (parts.find((p) => p.type === 'weekday')?.value || '').toLowerCase();
      let hour = Number(hourPart);
      if (hour === 24) hour = 0;
      const weekdayIdx = WEEKDAY_FROM_INTL[weekdayPart];
      if (Number.isInteger(hour) && hour >= 0 && hour <= 23 && weekdayIdx !== undefined) {
        return { hour, weekdayIdx };
      }
    } catch {
      // Fallback below
    }
  }
  return { hour: date.getHours(), weekdayIdx: date.getDay() };
}

function getPeriodOfDayLabel(hour) {
  if (hour >= 6 && hour < 12) return 'Manhã (06h–12h)';
  if (hour >= 12 && hour < 15) return 'Almoço (12h–15h)';
  if (hour >= 15 && hour < 18) return 'Tarde (15h–18h)';
  return 'Noite (18h+)';
}

export function formatHourRange(hour) {
  if (hour === null || hour === undefined) return '—';
  const h = Number(hour);
  return `${String(h).padStart(2, '0')}h–${String((h + 1) % 24).padStart(2, '0')}h`;
}

function pickPersona({
  rank,
  played,
  wins,
  losses,
  bestWinStreak,
  closeGames,
  closeWins,
  shutoutsGiven,
  doublesPlayed,
  doublesWinRate,
}) {
  const total = played + doublesPlayed;
  if (rank === 1 && played > 0) {
    return {
      emoji: '👑',
      title: 'Rei da Mesa',
      subtitle: 'Fechou a edição no lugar mais alto do pódio com autoridade.',
    };
  }
  if (rank && rank <= 3 && played > 0) {
    return {
      emoji: '🏅',
      title: 'Pódio de Elite',
      subtitle: 'Terminou entre os 3 melhores da temporada no ranking geral.',
    };
  }
  if (closeGames >= 4 && closeWins >= Math.ceil(closeGames / 2)) {
    return {
      emoji: '🫀',
      title: 'Coração de Aço',
      subtitle: 'Cresce na hora do empate (6×6+) e adora jogo dramático.',
    };
  }
  if (shutoutsGiven >= 3) {
    return {
      emoji: '🥖',
      title: 'Padeiro da Arena',
      subtitle: `Aplicou ${shutoutsGiven} "pneus" (placares zerando o rival) nesta edição.`,
    };
  }
  if (bestWinStreak >= 5) {
    return {
      emoji: '🚀',
      title: 'Trem Bala',
      subtitle: `Emendou ${bestWinStreak} vitórias seguidas sem freio na mesa.`,
    };
  }
  if (doublesPlayed >= played && doublesPlayed >= 4 && doublesWinRate >= 55) {
    return {
      emoji: '🤝',
      title: 'Mestre das Duplas',
      subtitle: 'Com o parceiro certo ao lado, dominou o campeonato em dupla.',
    };
  }
  if (total >= 30) {
    return {
      emoji: '🔥',
      title: 'Sócio da Mesa',
      subtitle: 'Praticamente bateu ponto na mesa todos os dias da temporada.',
    };
  }
  if (losses > wins && total >= 6) {
    return {
      emoji: '🥊',
      title: 'Guerreiro Incansável',
      subtitle: 'Nunca recusou revanche e deixou tudo na mesa até o fim.',
    };
  }
  if (total > 0) {
    return {
      emoji: '🏓',
      title: 'Raquete Fiel',
      subtitle: 'Marcou presença na 1ª edição e chega aquecido para a próxima!',
    };
  }
  return {
    emoji: '👀',
    title: 'Espectador VIP',
    subtitle: 'Poupou o braço nesta edição — a estreia em 04/01 promete!',
  };
}

/**
 * Compute detailed personalized Wrapped ("Retrospectiva") stats for one player inside an edition/state.
 */
export function buildPlayerRetrospective(state, playerId) {
  const players = state?.players || [];
  const matches = state?.matches || [];
  const doublesMatches = state?.doublesMatches || [];
  const standings = state?.standings || [];
  const doublesStandings = state?.doublesStandings || [];
  const doublesTeams = state?.doublesTeams || [];
  const settings = state?.settings || {};

  const player = players.find((p) => Number(p.id) === Number(playerId));
  if (!player) return null;

  const playersById = new Map(players.map((p) => [p.id, p]));
  const standing = standings.find((s) => s.playerId === player.id) || null;
  const doublesStanding = doublesStandings.find((s) => s.playerId === player.id) || null;

  const targetScore = Number(settings?.pointsToWin ?? 7);
  const deuceThreshold = targetScore - 1;

  // X1 Rivalries & extremes
  const chronoMatches = sortByTimestampAndId(
    matches.filter((m) => m.player1Id === player.id || m.player2Id === player.id),
    (m) => m.playedAt,
    false,
  );

  const oppStats = new Map();
  let bestWinStreak = 0;
  let worstLossStreak = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let shutoutsGiven = 0;
  let shutoutsSuffered = 0;
  let closeGames = 0;
  let closeWins = 0;
  let closeLosses = 0;
  let biggestWin = null;
  let toughestLoss = null;
  let challengeWins = 0;
  let challengeLosses = 0;

  // Time tracking across X1 + Doubles
  const hourMap = new Map();
  const weekdayMap = new Map();
  const periodDayMap = new Map();

  const recordTiming = (playedAt, won) => {
    const timing = extractHourAndWeekday(playedAt);
    if (!timing) return;
    const hBucket = hourMap.get(timing.hour) || { hour: timing.hour, games: 0, wins: 0, losses: 0 };
    hBucket.games += 1;
    if (won) hBucket.wins += 1;
    else hBucket.losses += 1;
    hourMap.set(timing.hour, hBucket);

    const wBucket = weekdayMap.get(timing.weekdayIdx) || {
      weekdayIdx: timing.weekdayIdx,
      label: WEEKDAY_NAMES_PT[timing.weekdayIdx],
      games: 0,
      wins: 0,
      losses: 0,
    };
    wBucket.games += 1;
    if (won) wBucket.wins += 1;
    else wBucket.losses += 1;
    weekdayMap.set(timing.weekdayIdx, wBucket);

    const pdLabel = getPeriodOfDayLabel(timing.hour);
    const pdBucket = periodDayMap.get(pdLabel) || { label: pdLabel, games: 0, wins: 0 };
    pdBucket.games += 1;
    if (won) pdBucket.wins += 1;
    periodDayMap.set(pdLabel, pdBucket);
  };

  for (const m of chronoMatches) {
    const isP1 = m.player1Id === player.id;
    const oppId = isP1 ? m.player2Id : m.player1Id;
    const opp = playersById.get(oppId) || {
      id: oppId,
      name: isP1 ? m.player2Name || 'Adversário' : m.player1Name || 'Adversário',
      color: '#64748b',
      photoUrl: '',
    };
    const myScore = isP1 ? m.score1 : m.score2;
    const oppScore = isP1 ? m.score2 : m.score1;
    const won = myScore > oppScore;
    const margin = myScore - oppScore;
    const minScore = Math.min(myScore, oppScore);
    const isClose = minScore >= deuceThreshold;

    recordTiming(m.playedAt, won);

    if (m.isChallenge) {
      if (won) challengeWins += 1;
      else challengeLosses += 1;
    }

    if (isClose) {
      closeGames += 1;
      if (won) closeWins += 1;
      else closeLosses += 1;
    }

    if (won) {
      curWinStreak += 1;
      curLossStreak = 0;
      if (curWinStreak > bestWinStreak) bestWinStreak = curWinStreak;
      if (oppScore === 0) shutoutsGiven += 1;
      if (
        !biggestWin ||
        margin > biggestWin.margin ||
        (margin === biggestWin.margin && myScore > biggestWin.myScore)
      ) {
        biggestWin = {
          opponent: opp,
          myScore,
          oppScore,
          margin,
          playedAt: m.playedAt,
        };
      }
    } else {
      curLossStreak += 1;
      curWinStreak = 0;
      if (curLossStreak > worstLossStreak) worstLossStreak = curLossStreak;
      if (myScore === 0) shutoutsSuffered += 1;
      const lossMargin = Math.abs(margin);
      if (
        !toughestLoss ||
        lossMargin > toughestLoss.margin ||
        (lossMargin === toughestLoss.margin && myScore < toughestLoss.myScore)
      ) {
        toughestLoss = {
          opponent: opp,
          myScore,
          oppScore,
          margin: lossMargin,
          playedAt: m.playedAt,
        };
      }
    }

    const prev = oppStats.get(oppId) || {
      opponentId: oppId,
      opponent: opp,
      games: 0,
      wins: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
    };
    prev.games += 1;
    if (won) prev.wins += 1;
    else prev.losses += 1;
    prev.pointsFor += myScore;
    prev.pointsAgainst += oppScore;
    oppStats.set(oppId, prev);
  }

  // Record doubles match timing as well
  const myDoublesMatches = doublesMatches.filter(
    (m) =>
      m.team1Player1Id === player.id ||
      m.team1Player2Id === player.id ||
      m.team2Player1Id === player.id ||
      m.team2Player2Id === player.id,
  );
  for (const m of myDoublesMatches) {
    const inTeam1 = m.team1Player1Id === player.id || m.team1Player2Id === player.id;
    const won = inTeam1 ? m.score1 > m.score2 : m.score2 > m.score1;
    recordTiming(m.playedAt, won);
  }

  const opponentsList = [...oppStats.values()].map((o) => ({
    ...o,
    pointDiff: o.pointsFor - o.pointsAgainst,
    winRate: o.games > 0 ? Math.round((o.wins / o.games) * 100) : 0,
  }));

  const mostPlayedOpponent =
    [...opponentsList].sort(
      (a, b) => b.games - a.games || Math.abs(b.pointDiff) - Math.abs(a.pointDiff),
    )[0] || null;

  const nemesis =
    opponentsList
      .filter((o) => o.losses > 0)
      .sort(
        (a, b) =>
          b.losses - a.losses ||
          b.losses - b.wins - (a.losses - a.wins) ||
          a.pointDiff - b.pointDiff,
      )[0] || null;

  const favoriteVictim =
    opponentsList
      .filter((o) => o.wins > 0)
      .sort(
        (a, b) =>
          b.wins - a.wins ||
          b.wins - b.losses - (a.wins - a.losses) ||
          b.pointDiff - a.pointDiff,
      )[0] || null;

  // Doubles partnerships
  const myTeams = doublesTeams
    .filter((t) => t.player1Id === player.id || t.player2Id === player.id)
    .map((t) => {
      const partnerId = t.player1Id === player.id ? t.player2Id : t.player1Id;
      const partner = playersById.get(partnerId) || {
        id: partnerId,
        name: t.player1Id === player.id ? t.player2Name : t.player1Name,
        color: '#64748b',
        photoUrl: '',
      };
      return { ...t, partner };
    });

  const bestTeam =
    [...myTeams].sort((a, b) => {
      const aQualified = a.played >= 2 ? 1 : 0;
      const bQualified = b.played >= 2 ? 1 : 0;
      if (bQualified !== aQualified) return bQualified - aQualified;
      return (
        b.winRate - a.winRate ||
        b.championshipPoints - a.championshipPoints ||
        b.wins - a.wins ||
        b.pointDiff - a.pointDiff
      );
    })[0] || null;

  const mostPlayedTeam =
    [...myTeams].sort(
      (a, b) => b.played - a.played || b.wins - a.wins || b.championshipPoints - a.championshipPoints,
    )[0] || null;

  // Time analysis
  const hours = [...hourMap.values()].map((h) => ({
    ...h,
    winRate: h.games > 0 ? Math.round((h.wins / h.games) * 100) : 0,
  }));
  const busiestHour =
    [...hours].sort((a, b) => b.games - a.games || b.winRate - a.winRate)[0] || null;

  const minHourSample = hours.some((h) => h.games >= 3) ? 3 : 1;
  const bestWinRateHour =
    hours
      .filter((h) => h.games >= minHourSample)
      .sort((a, b) => b.winRate - a.winRate || b.wins - a.wins || b.games - a.games)[0] ||
    busiestHour;

  const weekdays = [...weekdayMap.values()].map((w) => ({
    ...w,
    winRate: w.games > 0 ? Math.round((w.wins / w.games) * 100) : 0,
  }));
  const busiestWeekday =
    [...weekdays].sort((a, b) => b.games - a.games || b.wins - a.wins)[0] || null;
  const favoritePeriodOfDay =
    [...periodDayMap.values()].sort((a, b) => b.games - a.games || b.wins - a.wins)[0] || null;

  const singlesPlayed = standing?.played ?? chronoMatches.length;
  const doublesPlayed = doublesStanding?.played ?? myDoublesMatches.length;

  const persona = pickPersona({
    rank: standing?.rank ?? null,
    played: singlesPlayed,
    wins: standing?.wins ?? 0,
    losses: standing?.losses ?? 0,
    bestWinStreak,
    closeGames,
    closeWins,
    shutoutsGiven,
    doublesPlayed,
    doublesWinRate: doublesStanding?.winRate ?? 0,
  });

  return {
    player,
    persona,
    summary: {
      rank: standing?.rank ?? null,
      championshipPoints: standing?.championshipPoints ?? 0,
      played: singlesPlayed,
      wins: standing?.wins ?? 0,
      losses: standing?.losses ?? 0,
      winRate: standing?.winRate ?? 0,
      pointsFor: standing?.pointsFor ?? 0,
      pointsAgainst: standing?.pointsAgainst ?? 0,
      pointDiff: standing?.pointDiff ?? 0,
      doublesPlayed,
      doublesWins: doublesStanding?.wins ?? 0,
      doublesLosses: doublesStanding?.losses ?? 0,
      doublesRank: doublesStanding?.rank ?? null,
      totalMatchesAllModes: singlesPlayed + doublesPlayed,
      totalRallyPointsScored:
        (standing?.pointsFor ?? 0) +
        myDoublesMatches.reduce(
          (sum, m) =>
            sum + (m.team1Player1Id === player.id || m.team1Player2Id === player.id ? m.score1 : m.score2),
          0,
        ),
    },
    rivalries: {
      uniqueOpponents: opponentsList.length,
      mostPlayedOpponent,
      nemesis,
      favoriteVictim,
    },
    doubles: {
      distinctPartners: myTeams.length,
      bestTeam,
      mostPlayedTeam,
    },
    timing: {
      hours: hours.sort((a, b) => a.hour - b.hour),
      busiestHour,
      bestWinRateHour,
      busiestWeekday,
      favoritePeriodOfDay,
    },
    highlights: {
      bestWinStreak,
      worstLossStreak,
      shutoutsGiven,
      shutoutsSuffered,
      closeGames,
      closeWins,
      closeLosses,
      biggestWin,
      toughestLoss,
      challengeWins,
      challengeLosses,
    },
  };
}

/**
 * Compute collective superlatives / awards across the whole edition ("Destaques da Edição").
 */
export function buildEditionSuperlatives(state) {
  const players = state?.players || [];
  const matches = state?.matches || [];
  const doublesMatches = state?.doublesMatches || [];
  const standings = state?.standings || [];
  const doublesTeams = state?.doublesTeams || [];
  const playersById = new Map(players.map((p) => [p.id, p]));

  const champion = standings.find((s) => s.played > 0) || null;
  const bestDoubles = doublesTeams[0] || null;

  // Combined games count
  const totalByPlayer = new Map();
  for (const s of standings) {
    totalByPlayer.set(s.playerId, (totalByPlayer.get(s.playerId) || 0) + (s.played || 0));
  }
  for (const dm of doublesMatches) {
    for (const pid of [
      dm.team1Player1Id,
      dm.team1Player2Id,
      dm.team2Player1Id,
      dm.team2Player2Id,
    ]) {
      totalByPlayer.set(pid, (totalByPlayer.get(pid) || 0) + 1);
    }
  }
  let ironman = null;
  for (const [pid, count] of totalByPlayer.entries()) {
    const p = playersById.get(pid);
    if (p && (!ironman || count > ironman.totalGames)) {
      ironman = { player: p, totalGames: count };
    }
  }

  // Pairwise X1 classic rivalry & shutouts & longest match & global peak hour
  const pairCounts = new Map();
  const shutoutsByWinner = new Map();
  const streaksByPlayer = new Map();
  const globalHours = new Map();
  const globalWeekdays = new Map();
  let marathonMatch = null;

  const chronoX1 = sortByTimestampAndId(matches, (m) => m.playedAt, false);
  for (const m of chronoX1) {
    const pairKey = getTeamKey(m.player1Id, m.player2Id);
    const entry = pairCounts.get(pairKey) || {
      p1: playersById.get(m.player1Id),
      p2: playersById.get(m.player2Id),
      wins1: 0,
      wins2: 0,
      games: 0,
      lowId: Math.min(m.player1Id, m.player2Id),
    };
    entry.games += 1;
    const lowWon =
      (m.score1 > m.score2 && m.player1Id === entry.lowId) ||
      (m.score2 > m.score1 && m.player2Id === entry.lowId);
    if (lowWon) entry.wins1 += 1;
    else entry.wins2 += 1;
    pairCounts.set(pairKey, entry);

    const winnerId = m.score1 > m.score2 ? m.player1Id : m.player2Id;
    const loserId = m.score1 > m.score2 ? m.player2Id : m.player1Id;
    const winScore = Math.max(m.score1, m.score2);
    const loseScore = Math.min(m.score1, m.score2);

    if (loseScore === 0) {
      shutoutsByWinner.set(winnerId, (shutoutsByWinner.get(winnerId) || 0) + 1);
    }

    const ws = streaksByPlayer.get(winnerId) || { cur: 0, best: 0 };
    ws.cur += 1;
    if (ws.cur > ws.best) ws.best = ws.cur;
    streaksByPlayer.set(winnerId, ws);

    const ls = streaksByPlayer.get(loserId) || { cur: 0, best: 0 };
    ls.cur = 0;
    streaksByPlayer.set(loserId, ls);

    const totalPts = m.score1 + m.score2;
    if (
      !marathonMatch ||
      totalPts > marathonMatch.totalPoints ||
      (totalPts === marathonMatch.totalPoints && winScore > marathonMatch.winScore)
    ) {
      marathonMatch = {
        match: m,
        totalPoints: totalPts,
        winScore,
      };
    }

    const timing = extractHourAndWeekday(m.playedAt);
    if (timing) {
      globalHours.set(timing.hour, (globalHours.get(timing.hour) || 0) + 1);
      globalWeekdays.set(timing.weekdayIdx, (globalWeekdays.get(timing.weekdayIdx) || 0) + 1);
    }
  }

  for (const dm of doublesMatches) {
    const timing = extractHourAndWeekday(dm.playedAt);
    if (timing) {
      globalHours.set(timing.hour, (globalHours.get(timing.hour) || 0) + 1);
      globalWeekdays.set(timing.weekdayIdx, (globalWeekdays.get(timing.weekdayIdx) || 0) + 1);
    }
  }

  const topRivalry =
    [...pairCounts.values()]
      .filter((e) => e.p1 && e.p2)
      .sort((a, b) => b.games - a.games)[0] || null;

  let bestStreakAward = null;
  for (const [pid, st] of streaksByPlayer.entries()) {
    const p = playersById.get(pid);
    if (p && st.best >= 2 && (!bestStreakAward || st.best > bestStreakAward.streak)) {
      bestStreakAward = { player: p, streak: st.best };
    }
  }

  let shutoutKing = null;
  for (const [pid, count] of shutoutsByWinner.entries()) {
    const p = playersById.get(pid);
    if (p && (!shutoutKing || count > shutoutKing.count)) {
      shutoutKing = { player: p, count };
    }
  }

  let peakHour = null;
  for (const [h, count] of globalHours.entries()) {
    if (!peakHour || count > peakHour.count) peakHour = { hour: h, count };
  }
  let peakWeekday = null;
  for (const [w, count] of globalWeekdays.entries()) {
    if (!peakWeekday || count > peakWeekday.count) {
      peakWeekday = { weekdayIdx: w, label: WEEKDAY_NAMES_PT[w], count };
    }
  }

  return {
    champion: champion
      ? {
          player: playersById.get(champion.playerId) || champion,
          championshipPoints: champion.championshipPoints,
          wins: champion.wins,
          losses: champion.losses,
          winRate: champion.winRate,
        }
      : null,
    bestDoubles,
    ironman,
    topRivalry,
    bestStreakAward,
    shutoutKing,
    marathonMatch,
    peakHour,
    peakWeekday,
    totalMatchesX1: matches.length,
    totalMatchesDoubles: doublesMatches.length,
    activePlayersCount: standings.filter((s) => s.played > 0).length,
  };
}
