/**
 * Shared pure domain rules, constants, and standings computation
 * used across Node server, Vercel serverless functions, and browser storage mode.
 */

export const INITIAL_PLAYERS = [
  { name: 'Gabriel Sancinetti', color: '#0f4c81' },
  { name: 'Harlen Mendes', color: '#e65100' },
  { name: 'Leonardo Magalhães', color: '#00796b' },
  { name: 'Iuri Hidalgo', color: '#6a1b9a' },
  { name: 'Aneska Karina', color: '#c2185b' },
  { name: 'Bruno Grun', color: '#2e7d32' },
  { name: 'João Victor', color: '#d84315' },
];

export const AVATAR_COLORS = [
  '#0f4c81',
  '#e65100',
  '#00796b',
  '#6a1b9a',
  '#c2185b',
  '#2e7d32',
  '#d84315',
  '#1565c0',
  '#37474f',
  '#ad1457',
];

export const DEFAULT_REOPEN_AT_ISO = '2027-01-04T03:00:00.000Z';

export const DEFAULT_SEASON_CONFIG = Object.freeze({
  currentEdition: 1,
  currentEditionLabel: '1ª Edição',
  isFrozen: false,
  freezeStartedAt: null,
  reopensAt: null,
  rolloverCompletedAt: null,
  startedAt: null,
});

export function normalizeSeasonConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SEASON_CONFIG };
  }
  const currentEdition = Math.max(1, Math.trunc(Number(raw.currentEdition) || 1));
  const currentEditionLabel =
    String(raw.currentEditionLabel || `${currentEdition}ª Edição`)
      .trim()
      .slice(0, 60) || `${currentEdition}ª Edição`;
  return {
    currentEdition,
    currentEditionLabel,
    isFrozen: Boolean(raw.isFrozen),
    freezeStartedAt: raw.freezeStartedAt ? String(raw.freezeStartedAt) : null,
    reopensAt: raw.reopensAt ? String(raw.reopensAt) : null,
    rolloverCompletedAt: raw.rolloverCompletedAt ? String(raw.rolloverCompletedAt) : null,
    startedAt: raw.startedAt ? String(raw.startedAt) : null,
  };
}

export function isSeasonFrozenNow(season, nowMs = Date.now()) {
  const cfg = normalizeSeasonConfig(season);
  if (!cfg.isFrozen) return false;
  if (!cfg.reopensAt) return true;
  const reopenTs = Date.parse(cfg.reopensAt);
  if (Number.isNaN(reopenTs)) return true;
  return nowMs < reopenTs;
}

export function shouldAutoRolloverSeason(season, nowMs = Date.now()) {
  const cfg = normalizeSeasonConfig(season);
  if (!cfg.isFrozen || cfg.rolloverCompletedAt || !cfg.reopensAt) return false;
  const reopenTs = Date.parse(cfg.reopensAt);
  if (Number.isNaN(reopenTs)) return false;
  return nowMs >= reopenTs;
}

export function extractTopPlayers(standings = [], players = [], { includePhoto = false } = {}) {
  const playedRows = (Array.isArray(standings) ? standings : []).filter((s) => s.played > 0);
  const source = playedRows.length > 0 ? playedRows : standings;
  const playerMap = new Map((players || []).map((p) => [p.id, p]));
  return (source || []).slice(0, 3).map((row, idx) => {
    const p = playerMap.get(row.playerId);
    return {
      rank: row.rank ?? idx + 1,
      playerId: row.playerId,
      name: row.name || p?.name || 'Jogador',
      color: row.color || p?.color || '#0f4c81',
      ...(includePhoto ? { photoUrl: row.photoUrl || p?.photoUrl || '' } : {}),
      championshipPoints: row.championshipPoints ?? 0,
      wins: row.wins ?? 0,
      losses: row.losses ?? 0,
      played: row.played ?? 0,
      winRate: row.winRate ?? 0,
      pointDiff: row.pointDiff ?? 0,
    };
  });
}

export function buildEditionSummary(editionArchive) {
  if (!editionArchive || typeof editionArchive !== 'object') return null;
  const id = Number(editionArchive.id ?? editionArchive.editionNumber) || 1;
  return {
    id,
    editionNumber: Number(editionArchive.editionNumber ?? id) || 1,
    label: String(editionArchive.label || `${id}ª Edição`),
    periodLabel: String(editionArchive.periodLabel || ''),
    startedAt: editionArchive.startedAt || null,
    endedAt: editionArchive.endedAt || null,
    totalPlayers:
      Number(editionArchive.totalPlayers) ||
      (Array.isArray(editionArchive.players)
        ? editionArchive.players.filter((p) => (p.played ?? 0) > 0).length
        : 0),
    totalMatches:
      Number(editionArchive.totalMatches) ||
      (Array.isArray(editionArchive.matches) ? editionArchive.matches.length : 0),
    totalDoublesMatches:
      Number(editionArchive.totalDoublesMatches) ||
      (Array.isArray(editionArchive.doublesMatches) ? editionArchive.doublesMatches.length : 0),
    top3: Array.isArray(editionArchive.top3) ? editionArchive.top3.slice(0, 3) : [],
    topDoublesTeams: Array.isArray(editionArchive.topDoublesTeams)
      ? editionArchive.topDoublesTeams.slice(0, 3)
      : Array.isArray(editionArchive.doublesTeams)
        ? editionArchive.doublesTeams.slice(0, 3).map((t) => ({
            teamKey: t.teamKey,
            customName: t.customName || '',
            player1Name: t.player1Name,
            player2Name: t.player2Name,
            wins: t.wins,
            losses: t.losses,
            played: t.played,
            winRate: t.winRate,
            championshipPoints: t.championshipPoints,
          }))
        : [],
  };
}

export function buildEditionArchiveSnapshot({
  editionNumber = 1,
  label = '1ª Edição',
  periodLabel = '',
  startedAt = null,
  endedAt = null,
  settings = DEFAULT_SETTINGS,
  players = [],
  matches = [],
  doublesMatches = [],
  challenges = [],
  teamNames = {},
}) {
  const snap = buildChampionshipSnapshot({
    settings,
    players,
    matches,
    doublesMatches,
    challenges,
    teamNames,
    photoHistory: {},
    storageMode: 'archive',
  });
  const compactPlayers = snap.players.map((p) => ({
    id: p.id,
    name: p.name,
    nickname: p.nickname || '',
    color: p.color,
    photoUrl: p.photoUrl || '',
    active: p.active !== false,
    createdAt: p.createdAt || '',
    played: p.played ?? 0,
    wins: p.wins ?? 0,
    losses: p.losses ?? 0,
    winRate: p.winRate ?? 0,
    championshipPoints: p.championshipPoints ?? 0,
    pointDiff: p.pointDiff ?? 0,
    rank: p.rank ?? null,
  }));
  const top3 = extractTopPlayers(snap.standings, compactPlayers, { includePhoto: true });
  const topDoublesTeams = snap.doublesTeams.slice(0, 3).map((t) => ({
    teamKey: t.teamKey,
    customName: t.customName || '',
    player1Id: t.player1Id,
    player2Id: t.player2Id,
    player1Name: t.player1Name,
    player2Name: t.player2Name,
    wins: t.wins,
    losses: t.losses,
    played: t.played,
    winRate: t.winRate,
    championshipPoints: t.championshipPoints,
  }));
  const timestamps = [...snap.matches, ...snap.doublesMatches]
    .map((m) => Date.parse(m.playedAt))
    .filter((ts) => !Number.isNaN(ts));
  const computedStart =
    startedAt || (timestamps.length > 0 ? new Date(Math.min(...timestamps)).toISOString() : null);
  const computedEnd =
    endedAt || (timestamps.length > 0 ? new Date(Math.max(...timestamps)).toISOString() : null);

  return {
    id: editionNumber,
    editionNumber,
    label,
    periodLabel,
    startedAt: computedStart,
    endedAt: computedEnd || new Date().toISOString(),
    settings: snap.settings,
    players: compactPlayers,
    matches: snap.matches,
    standings: snap.standings,
    doublesMatches: snap.doublesMatches,
    doublesStandings: snap.doublesStandings,
    doublesTeams: snap.doublesTeams,
    teamNames: snap.teamNames,
    challenges: snap.challenges,
    top3,
    topDoublesTeams,
    totalPlayers: compactPlayers.filter((p) => p.played > 0).length,
    totalMatches: snap.matches.length,
    totalDoublesMatches: snap.doublesMatches.length,
  };
}

export function upsertEditionSummary(list = [], archive) {
  const summary = buildEditionSummary(archive);
  if (!summary) return Array.isArray(list) ? list : [];
  const next = (Array.isArray(list) ? list : []).filter(
    (item) => Number(item?.id ?? item?.editionNumber) !== Number(summary.id),
  );
  next.push(summary);
  next.sort((a, b) => Number(b.editionNumber ?? b.id) - Number(a.editionNumber ?? a.id));
  return next;
}

export const DEFAULT_SETTINGS = Object.freeze({
  pointsToWin: 7,
  pointsPerWin: 3,
  pointsPerParticipation: 1,
  overtimeLossBonus: 1,
  winByTwo: false,
  championshipName: 'WTT - Senac World',
});

export const CHALLENGE_WIN_POINTS = 5;
export const CHALLENGE_LOSS_POINTS = -1;

export const CHALLENGE_ADMIN_EMAILS = Object.freeze([
  'harlenmendes@gmail.com',
  'gabrielsancinetti@gmail.com',
]);

export function isChallengeAdminEmail(email) {
  return CHALLENGE_ADMIN_EMAILS.includes(String(email ?? '').trim().toLowerCase());
}

/**
 * Compute per-match scoring breakdown: every participant earns base play points,
 * deuce/overtime losers earn a tight-match bonus, and winners earn the win bonus.
 */
export function getMatchPointBreakdown(settings = DEFAULT_SETTINGS) {
  const winBonus = Number(settings?.pointsPerWin ?? DEFAULT_SETTINGS.pointsPerWin);
  const participationPoints = Number(
    settings?.pointsPerParticipation ?? DEFAULT_SETTINGS.pointsPerParticipation,
  );
  const overtimeLossBonus = Number(
    settings?.overtimeLossBonus ?? DEFAULT_SETTINGS.overtimeLossBonus,
  );
  return {
    participationPoints,
    winBonus,
    overtimeLossBonus,
    winPoints: participationPoints + winBonus,
    lossPoints: participationPoints,
    overtimeLossPoints: participationPoints + overtimeLossBonus,
    challengeWinPoints: CHALLENGE_WIN_POINTS,
    challengeLossPoints: CHALLENGE_LOSS_POINTS,
  };
}

/**
 * Return true only when a match actually climbed into deuce/overtime
 * (e.g. 6x6+ on a 7-point match, or 10x10+ on an 11-point match; 11x7 is a regular 11-pt set).
 */
export function isDeuceMatch(score1, score2, settings = DEFAULT_SETTINGS) {
  const target = Number(settings?.pointsToWin ?? DEFAULT_SETTINGS.pointsToWin);
  const winByTwo = Boolean(settings?.winByTwo);
  const s1 = Number(score1);
  const s2 = Number(score2);
  const max = Math.max(s1, s2);
  const min = Math.min(s1, s2);

  if (target < 11 && max === 11) {
    if (min >= 10) return true;
    return winByTwo && max - min === 2 && min >= target - 1;
  }

  return min >= target - 1;
}

/**
 * Compute exact championship points awarded to winner and loser of a single match.
 */
export function getMatchScoreAward(
  score1,
  score2,
  settings = DEFAULT_SETTINGS,
  options = {},
) {
  if (options?.isChallenge) {
    return {
      isDeuce: false,
      isChallenge: true,
      winnerPoints: CHALLENGE_WIN_POINTS,
      loserPoints: CHALLENGE_LOSS_POINTS,
    };
  }
  const { winPoints, lossPoints, overtimeLossPoints } = getMatchPointBreakdown(settings);
  const isDeuce = isDeuceMatch(score1, score2, settings);
  return {
    isDeuce,
    winnerPoints: winPoints,
    loserPoints: isDeuce ? overtimeLossPoints : lossPoints,
  };
}

function toValidTimestamp(iso) {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function pickMostRecentMatch(list = []) {
  if (!Array.isArray(list) || list.length === 0) return null;
  let best = list[0];
  for (let i = 1; i < list.length; i += 1) {
    const cur = list[i];
    const cDiff =
      toValidTimestamp(cur.createdAt || cur.playedAt) -
      toValidTimestamp(best.createdAt || best.playedAt);
    if (cDiff > 0) {
      best = cur;
      continue;
    }
    if (cDiff === 0) {
      const pDiff = toValidTimestamp(cur.playedAt) - toValidTimestamp(best.playedAt);
      if (pDiff > 0 || (pDiff === 0 && Number(cur.id) > Number(best.id))) {
        best = cur;
      }
    }
  }
  return best;
}

/**
 * Return the winner's player ID from the most recently saved solo match if still active.
 */
export function getLatestSoloWinnerId(matches = [], players = []) {
  const latest = pickMostRecentMatch(matches);
  if (!latest || latest.score1 === latest.score2) return null;
  const winnerId = latest.score1 > latest.score2 ? latest.player1Id : latest.player2Id;
  if (!Array.isArray(players) || players.length === 0) return winnerId;
  return players.some((p) => p.id === winnerId && p.active !== false) ? winnerId : null;
}

/**
 * Return the winning [player1Id, player2Id] pair from the most recently saved doubles match if both remain active.
 */
export function getLatestDoublesWinnerIds(doublesMatches = [], players = []) {
  const latest = pickMostRecentMatch(doublesMatches);
  if (!latest || latest.score1 === latest.score2) return null;
  const pair =
    latest.score1 > latest.score2
      ? [latest.team1Player1Id, latest.team1Player2Id]
      : [latest.team2Player1Id, latest.team2Player2Id];
  if (!pair[0] || !pair[1] || pair[0] === pair[1]) return null;
  if (!Array.isArray(players) || players.length === 0) return pair;
  const isActive = (id) => players.some((p) => p.id === id && p.active !== false);
  return isActive(pair[0]) && isActive(pair[1]) ? pair : null;
}

const PT_BR_COLLATOR = (() => {
  try {
    return new Intl.Collator('pt-BR', { sensitivity: 'base' });
  } catch {
    return null;
  }
})();

export function compareNamesPt(a, b) {
  const strA = String(a ?? '');
  const strB = String(b ?? '');
  if (PT_BR_COLLATOR) return PT_BR_COLLATOR.compare(strA, strB);
  try {
    return strA.localeCompare(strB, 'pt-BR', { sensitivity: 'base' });
  } catch {
    return strA.localeCompare(strB);
  }
}

export function sortByTimestampAndId(
  items,
  getField = (item) => item.playedAt,
  descending = false,
) {
  if (!Array.isArray(items) || items.length <= 1) return Array.isArray(items) ? [...items] : [];
  const wrapped = items.map((item) => ({
    item,
    ts: toValidTimestamp(getField(item)),
    id: Number(item?.id) || 0,
  }));
  wrapped.sort((a, b) => {
    const diff = descending ? b.ts - a.ts : a.ts - b.ts;
    return diff !== 0 ? diff : descending ? b.id - a.id : a.id - b.id;
  });
  return wrapped.map((w) => w.item);
}

export function normalizeName(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ');
}

export function toNameKey(name) {
  const normalized = normalizeName(name);
  try {
    return normalized.toLocaleLowerCase('pt-BR');
  } catch {
    return normalized.toLowerCase();
  }
}

export function sanitizePhotoUrl(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { valid: true, photoUrl: '' };
  if (value.length <= 2048 && /^https?:\/\//i.test(value) && !/[\s"'<>\\]/.test(value)) {
    try {
      const parsed = new URL(value);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
        return { valid: true, photoUrl: value };
      }
    } catch {
      // Invalid URL syntax; fall through to validation error.
    }
  }
  if (
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value) &&
    value.length <= 250000
  ) {
    return { valid: true, photoUrl: value };
  }
  return {
    valid: false,
    message: 'Foto inválida. Use uma imagem PNG/JPG/WebP ou URL http(s).',
  };
}

/**
 * Validate championship settings patch values.
 * @param {object} input
 */
export function validateSettings(input) {
  const next = { ...DEFAULT_SETTINGS, ...input };

  const pointsToWin = Number(next.pointsToWin);
  if (!Number.isInteger(pointsToWin) || pointsToWin < 3 || pointsToWin > 21) {
    return { valid: false, message: 'Pontos para vencer a partida deve ser um inteiro entre 3 e 21.' };
  }

  const pointsPerWin = Number(next.pointsPerWin);
  if (!Number.isInteger(pointsPerWin) || pointsPerWin < 1 || pointsPerWin > 10) {
    return { valid: false, message: 'Bônus por vitória na tabela deve ser um inteiro entre 1 e 10.' };
  }

  const pointsPerParticipation = Number(next.pointsPerParticipation);
  if (
    !Number.isInteger(pointsPerParticipation) ||
    pointsPerParticipation < 0 ||
    pointsPerParticipation > 5
  ) {
    return {
      valid: false,
      message: 'Pontos por jogar (participação) deve ser um inteiro entre 0 e 5.',
    };
  }

  const overtimeLossBonus = Number(next.overtimeLossBonus);
  if (!Number.isInteger(overtimeLossBonus) || overtimeLossBonus < 0 || overtimeLossBonus > 3) {
    return {
      valid: false,
      message: 'Bônus por derrota no empate (6×6+) deve ser um inteiro entre 0 e 3.',
    };
  }
  if (overtimeLossBonus >= pointsPerWin) {
    return {
      valid: false,
      message: 'Bônus por derrota no empate deve ser menor que o bônus por vitória.',
    };
  }

  const championshipName = String(next.championshipName ?? '').trim();
  if (!championshipName || championshipName.length > 60) {
    return { valid: false, message: 'Nome do campeonato deve ter entre 1 e 60 caracteres.' };
  }

  return {
    valid: true,
    settings: {
      pointsToWin,
      pointsPerWin,
      pointsPerParticipation,
      overtimeLossBonus,
      winByTwo: Boolean(next.winByTwo),
      championshipName,
    },
  };
}

/**
 * Validate a match result against the current championship rules.
 */
export function validateMatchInput({ player1Id, player2Id, score1, score2, settings = DEFAULT_SETTINGS }) {
  const p1 = Number(player1Id);
  const p2 = Number(player2Id);
  const s1 = Number(score1);
  const s2 = Number(score2);
  const target = Number(settings.pointsToWin ?? DEFAULT_SETTINGS.pointsToWin);
  const winByTwo = Boolean(settings.winByTwo);

  if (!Number.isInteger(p1) || p1 <= 0 || !Number.isInteger(p2) || p2 <= 0) {
    return { valid: false, code: 'INVALID_PLAYERS', message: 'Selecione dois jogadores válidos.' };
  }
  if (p1 === p2) {
    return { valid: false, code: 'SAME_PLAYER', message: 'Um jogador não pode enfrentar a si mesmo.' };
  }
  if (!Number.isInteger(s1) || s1 < 0 || !Number.isInteger(s2) || s2 < 0) {
    return { valid: false, code: 'INVALID_SCORE', message: 'Os placares devem ser números inteiros não negativos.' };
  }
  if (s1 === s2) {
    return { valid: false, code: 'TIE_NOT_ALLOWED', message: 'Partidas de ping pong não podem terminar empatadas.' };
  }

  const maxScore = Math.max(s1, s2);
  const minScore = Math.min(s1, s2);

  if (maxScore < target) {
    return {
      valid: false,
      code: 'TARGET_NOT_REACHED',
      message: `Falta${target - maxScore === 1 ? '' : 'm'} ${target - maxScore} ponto(s) para fechar em ${target}.`,
    };
  }

  const isAltElevenTarget = target < 11 && maxScore === 11 && minScore < 11;

  if (!isAltElevenTarget) {
    if (!winByTwo) {
      if (maxScore > target && minScore >= target - 1 && maxScore - minScore === 2) {
        return {
          valid: false,
          code: 'RULE_MISMATCH_WIN_BY_TWO',
          message: `Regra atual fecha em ${target} direto. Ative "Vai a 2" para registrar ${s1} × ${s2}.`,
        };
      }
      if (maxScore !== target) {
        return {
          valid: false,
          code: 'INVALID_TARGET_SCORE',
          message: `Na regra atual, o vencedor fecha em ${target}${target < 11 ? ' (ou até 11)' : ''} pontos (ex.: ${target} × ${Math.min(minScore, target - 1)}).`,
        };
      }
    } else {
      if (minScore < target - 1 && maxScore !== target) {
        return {
          valid: false,
          code: 'INVALID_TARGET_SCORE',
          message: `Quando o adversário faz menos de ${target - 1} pontos, o vencedor fecha em ${target}${target < 11 ? ' (ou até 11)' : ''}.`,
        };
      }
      if (minScore >= target - 1) {
        if (maxScore === target && minScore === target - 1) {
          return {
            valid: false,
            code: 'RULE_MISMATCH_DIRECT_SEVEN',
            message: `Com "Vai a 2" ativo, ${target} × ${target - 1} não encerra. Desative "Vai a 2" para aceitar ${s1} × ${s2}.`,
          };
        }
        if (maxScore - minScore !== 2) {
          return {
            valid: false,
            code: 'WIN_BY_TWO_REQUIRED',
            message: `Empate em ${target - 1} × ${target - 1}: é preciso abrir 2 pontos de vantagem.`,
          };
        }
      }
    }
  }

  const winnerId = s1 > s2 ? p1 : p2;
  const loserId = s1 > s2 ? p2 : p1;

  return { valid: true, winnerId, loserId, score1: s1, score2: s2 };
}

export function normalizeTeamPair(playerAId, playerBId) {
  const a = Number(playerAId);
  const b = Number(playerBId);
  return a <= b ? [a, b] : [b, a];
}

export function getTeamKey(playerAId, playerBId) {
  const [low, high] = normalizeTeamPair(playerAId, playerBId);
  return `${low}:${high}`;
}

export function sanitizeTeamName(raw) {
  return normalizeName(raw).slice(0, 40);
}

export function validateDoublesMatchInput({
  team1Player1Id,
  team1Player2Id,
  team2Player1Id,
  team2Player2Id,
  score1,
  score2,
  settings = DEFAULT_SETTINGS,
}) {
  const ids = [team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id].map(Number);
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    return {
      valid: false,
      code: 'INVALID_PLAYERS',
      message: 'Selecione 4 jogadores válidos para a partida de duplas.',
    };
  }
  if (new Set(ids).size !== 4) {
    return {
      valid: false,
      code: 'DUPLICATE_PLAYER',
      message: 'Os 4 jogadores da partida de duplas devem ser diferentes entre si.',
    };
  }

  const scoreCheck = validateMatchInput({
    player1Id: 1,
    player2Id: 2,
    score1,
    score2,
    settings,
  });
  if (!scoreCheck.valid) {
    return scoreCheck;
  }

  return {
    valid: true,
    team1: [ids[0], ids[1]],
    team2: [ids[2], ids[3]],
    winningTeam: scoreCheck.score1 > scoreCheck.score2 ? 1 : 2,
    score1: scoreCheck.score1,
    score2: scoreCheck.score2,
  };
}

export function validateChallengeInput({ challengerId, challengedId, message = '' }) {
  const c1 = Number(challengerId);
  const c2 = Number(challengedId);
  if (!Number.isInteger(c1) || c1 <= 0 || !Number.isInteger(c2) || c2 <= 0) {
    return { valid: false, message: 'Selecione desafiante e desafiado válidos.' };
  }
  if (c1 === c2) {
    return { valid: false, message: 'Um jogador não pode desafiar a si mesmo.' };
  }
  const cleanMessage = String(message ?? '').trim().slice(0, 120);
  return { valid: true, challengerId: c1, challengedId: c2, message: cleanMessage };
}

export function isMatchLinkedToChallenge(match, challenge) {
  if (!match || !challenge) return false;
  return (
    (Number(match.player1Id) === Number(challenge.challengerId) &&
      Number(match.player2Id) === Number(challenge.challengedId)) ||
    (Number(match.player1Id) === Number(challenge.challengedId) &&
      Number(match.player2Id) === Number(challenge.challengerId))
  );
}

export function buildChallengeMatchMap(challenges = []) {
  const map = new Map();
  for (const c of Array.isArray(challenges) ? challenges : []) {
    if (c?.status === 'completed' && c?.acceptanceStatus === 'accepted' && c?.matchId) {
      map.set(Number(c.matchId), c);
    }
  }
  return map;
}

/**
 * Compute championship standings sorted by:
 * 1. Championship points
 * 2. Wins
 * 3. Head-to-head mini-league among tied players
 * 4. Overall point difference (PF - PS)
 * 5. Overall points scored (PF)
 * 6. Alphabetical order (pt-BR)
 */
export function computeStandings(
  players,
  matches,
  settings = DEFAULT_SETTINGS,
  options = {},
) {
  const statsById = new Map();
  const challengeMatchMap = buildChallengeMatchMap(options?.challenges);

  for (const player of players) {
    statsById.set(player.id, {
      playerId: player.id,
      name: player.name,
      nickname: player.nickname || '',
      color: player.color,
      photoUrl: player.photoUrl || '',
      active: Boolean(player.active),
      played: 0,
      wins: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      championshipPoints: 0,
      winRate: 0,
      recentForm: [],
      streak: 0,
      streakType: null,
    });
  }

  const chronological = sortByTimestampAndId(matches, (m) => m.playedAt, false);

  for (const match of chronological) {
    const p1 = statsById.get(match.player1Id);
    const p2 = statsById.get(match.player2Id);
    if (!p1 || !p2) continue;

    p1.played += 1;
    p2.played += 1;
    p1.pointsFor += match.score1;
    p1.pointsAgainst += match.score2;
    p2.pointsFor += match.score2;
    p2.pointsAgainst += match.score1;

    const linkedChallenge = challengeMatchMap.get(Number(match.id));
    const isChallenge =
      Boolean(match.isChallenge) || isMatchLinkedToChallenge(match, linkedChallenge);
    const { winnerPoints, loserPoints } = getMatchScoreAward(match.score1, match.score2, settings, {
      isChallenge,
    });

    if (match.score1 > match.score2) {
      p1.wins += 1;
      p1.championshipPoints += winnerPoints;
      p1.recentForm.push('V');
      p2.losses += 1;
      p2.championshipPoints += loserPoints;
      p2.recentForm.push('D');
    } else {
      p2.wins += 1;
      p2.championshipPoints += winnerPoints;
      p2.recentForm.push('V');
      p1.losses += 1;
      p1.championshipPoints += loserPoints;
      p1.recentForm.push('D');
    }
  }

  const rows = [];
  for (const row of statsById.values()) {
    if (!row.active && row.played === 0) continue;
    row.pointDiff = row.pointsFor - row.pointsAgainst;
    row.winRate = row.played > 0 ? Math.round((row.wins / row.played) * 100) : 0;

    if (row.recentForm.length > 0) {
      const last = row.recentForm[row.recentForm.length - 1];
      let count = 0;
      for (let i = row.recentForm.length - 1; i >= 0; i -= 1) {
        if (row.recentForm[i] === last) count += 1;
        else break;
      }
      row.streakType = last;
      row.streak = count;
    }

    row.recentForm = row.recentForm.slice(-5);
    rows.push(row);
  }

  const buckets = new Map();
  for (const row of rows) {
    const key = `${row.championshipPoints}:${row.wins}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row);
  }

  const sortedBuckets = [...buckets.values()].sort((groupA, groupB) => {
    const a = groupA[0];
    const b = groupB[0];
    if (b.championshipPoints !== a.championshipPoints) {
      return b.championshipPoints - a.championshipPoints;
    }
    return b.wins - a.wins;
  });

  const ordered = [];
  for (const group of sortedBuckets) {
    if (group.length === 1) {
      ordered.push(group[0]);
      continue;
    }

    const groupIds = new Set(group.map((g) => g.playerId));
    const h2hWins = new Map([...groupIds].map((id) => [id, 0]));
    const h2hDiff = new Map([...groupIds].map((id) => [id, 0]));

    for (const match of chronological) {
      if (!groupIds.has(match.player1Id) || !groupIds.has(match.player2Id)) continue;
      h2hDiff.set(match.player1Id, h2hDiff.get(match.player1Id) + (match.score1 - match.score2));
      h2hDiff.set(match.player2Id, h2hDiff.get(match.player2Id) + (match.score2 - match.score1));
      if (match.score1 > match.score2) {
        h2hWins.set(match.player1Id, h2hWins.get(match.player1Id) + 1);
      } else {
        h2hWins.set(match.player2Id, h2hWins.get(match.player2Id) + 1);
      }
    }

    group.sort((a, b) => {
      const winDiff = h2hWins.get(b.playerId) - h2hWins.get(a.playerId);
      if (winDiff !== 0) return winDiff;

      const miniDiff = h2hDiff.get(b.playerId) - h2hDiff.get(a.playerId);
      if (miniDiff !== 0) return miniDiff;

      if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
      if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
      return compareNamesPt(a.name, b.name);
    });

    ordered.push(...group);
  }

  return ordered.map((row, index) => ({
    rank: index + 1,
    ...row,
  }));
}

export function computeDoublesStandings(players, doublesMatches, settings = DEFAULT_SETTINGS) {
  const statsById = new Map();

  for (const player of players) {
    statsById.set(player.id, {
      playerId: player.id,
      name: player.name,
      nickname: player.nickname || '',
      color: player.color,
      photoUrl: player.photoUrl || '',
      active: Boolean(player.active),
      played: 0,
      wins: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      championshipPoints: 0,
      winRate: 0,
      recentForm: [],
      streak: 0,
      streakType: null,
      partners: new Map(),
    });
  }

  const chronological = sortByTimestampAndId(doublesMatches, (m) => m.playedAt, false);

  const recordPartner = (playerStat, partnerId, won, pf, pa) => {
    if (!playerStat.partners.has(partnerId)) {
      playerStat.partners.set(partnerId, { partnerId, played: 0, wins: 0, losses: 0, pointDiff: 0 });
    }
    const p = playerStat.partners.get(partnerId);
    p.played += 1;
    if (won) p.wins += 1;
    else p.losses += 1;
    p.pointDiff += pf - pa;
  };

  for (const match of chronological) {
    const t1p1 = statsById.get(match.team1Player1Id);
    const t1p2 = statsById.get(match.team1Player2Id);
    const t2p1 = statsById.get(match.team2Player1Id);
    const t2p2 = statsById.get(match.team2Player2Id);
    if (!t1p1 || !t1p2 || !t2p1 || !t2p2) continue;

    const t1Won = match.score1 > match.score2;
    const { winnerPoints, loserPoints } = getMatchScoreAward(match.score1, match.score2, settings);

    for (const [stat, partnerId] of [
      [t1p1, t1p2.playerId],
      [t1p2, t1p1.playerId],
    ]) {
      stat.played += 1;
      stat.pointsFor += match.score1;
      stat.pointsAgainst += match.score2;
      if (t1Won) {
        stat.wins += 1;
        stat.championshipPoints += winnerPoints;
        stat.recentForm.push('V');
      } else {
        stat.losses += 1;
        stat.championshipPoints += loserPoints;
        stat.recentForm.push('D');
      }
      recordPartner(stat, partnerId, t1Won, match.score1, match.score2);
    }

    for (const [stat, partnerId] of [
      [t2p1, t2p2.playerId],
      [t2p2, t2p1.playerId],
    ]) {
      stat.played += 1;
      stat.pointsFor += match.score2;
      stat.pointsAgainst += match.score1;
      if (!t1Won) {
        stat.wins += 1;
        stat.championshipPoints += winnerPoints;
        stat.recentForm.push('V');
      } else {
        stat.losses += 1;
        stat.championshipPoints += loserPoints;
        stat.recentForm.push('D');
      }
      recordPartner(stat, partnerId, !t1Won, match.score2, match.score1);
    }
  }

  const rows = [];
  for (const row of statsById.values()) {
    if (!row.active && row.played === 0) continue;
    row.pointDiff = row.pointsFor - row.pointsAgainst;
    row.winRate = row.played > 0 ? Math.round((row.wins / row.played) * 100) : 0;

    if (row.recentForm.length > 0) {
      const last = row.recentForm[row.recentForm.length - 1];
      let count = 0;
      for (let i = row.recentForm.length - 1; i >= 0; i -= 1) {
        if (row.recentForm[i] === last) count += 1;
        else break;
      }
      row.streakType = last;
      row.streak = count;
    }

    const partnerList = [...row.partners.values()].sort(
      (a, b) =>
        b.wins / b.played - a.wins / a.played ||
        b.wins - a.wins ||
        b.pointDiff - a.pointDiff,
    );
    const bestPartner = partnerList[0] || null;

    rows.push({
      playerId: row.playerId,
      name: row.name,
      nickname: row.nickname,
      color: row.color,
      photoUrl: row.photoUrl,
      active: row.active,
      played: row.played,
      wins: row.wins,
      losses: row.losses,
      pointsFor: row.pointsFor,
      pointsAgainst: row.pointsAgainst,
      pointDiff: row.pointDiff,
      championshipPoints: row.championshipPoints,
      winRate: row.winRate,
      recentForm: row.recentForm.slice(-5),
      streak: row.streak,
      streakType: row.streakType,
      partnerCount: partnerList.length,
      bestPartnerId: bestPartner ? bestPartner.partnerId : null,
    });
  }

  rows.sort((a, b) => {
    if (b.championshipPoints !== a.championshipPoints) {
      return b.championshipPoints - a.championshipPoints;
    }
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
    if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    return compareNamesPt(a.name, b.name);
  });

  return rows.map((row, index) => ({
    rank: index + 1,
    ...row,
  }));
}

export function classifyTeamChemistry({ played, winRate, avgPartnerWinRate }) {
  const delta = Math.round(winRate - avgPartnerWinRate);
  if (played < 2) {
    return {
      delta,
      code: 'testing',
      label: 'Em teste',
      emoji: '🧪',
      tone: 'neutral',
      description: 'Joguem pelo menos 2 partidas juntos para medir a química.',
    };
  }
  if (delta >= 15 || (winRate >= 75 && played >= 3 && delta >= 0)) {
    return {
      delta,
      code: 'fire',
      label: 'Sintonia Fina',
      emoji: '🔥',
      tone: 'high',
      description: `Rendendo ${delta >= 0 ? `+${delta}%` : `${delta}%`} em relação à média individual nas duplas.`,
    };
  }
  if (delta >= 5) {
    return {
      delta,
      code: 'good',
      label: 'Se Completam',
      emoji: '⚡',
      tone: 'good',
      description: `Dupla entrosada (+${delta}% acima da média individual).`,
    };
  }
  if (delta <= -15 || (winRate <= 25 && played >= 3 && delta <= 0)) {
    return {
      delta,
      code: 'clash',
      label: 'Água e Óleo',
      emoji: '💥',
      tone: 'low',
      description: `${delta}% abaixo da média individual — melhor testar outras parcerias!`,
    };
  }
  if (delta <= -5) {
    return {
      delta,
      code: 'warn',
      label: 'Descompasso',
      emoji: '😬',
      tone: 'warn',
      description: `Rendimento ${delta}% abaixo da média individual nas duplas.`,
    };
  }
  return {
    delta,
    code: 'balanced',
    label: 'Equilibrada',
    emoji: '🤝',
    tone: 'neutral',
    description: 'Rendimento dentro da média individual dos dois jogadores.',
  };
}

export function computeDoublesTeams(
  players,
  doublesMatches,
  doublesStandings = null,
  settings = DEFAULT_SETTINGS,
  teamNames = {},
) {
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const standings = doublesStandings || computeDoublesStandings(players, doublesMatches, settings);
  const standingById = new Map(standings.map((s) => [s.playerId, s]));

  const teamsMap = new Map();
  const chronological = sortByTimestampAndId(doublesMatches, (m) => m.playedAt, false);

  const ensureTeam = (idA, idB) => {
    const [p1Id, p2Id] = normalizeTeamPair(idA, idB);
    const key = `${p1Id}:${p2Id}`;
    if (!teamsMap.has(key)) {
      const p1 = playerMap.get(p1Id);
      const p2 = playerMap.get(p2Id);
      teamsMap.set(key, {
        teamKey: key,
        customName: sanitizeTeamName(teamNames?.[key] || ''),
        player1Id: p1Id,
        player2Id: p2Id,
        player1Name: p1?.name ?? 'Jogador removido',
        player2Name: p2?.name ?? 'Jogador removido',
        player1Color: p1?.color ?? '#64748b',
        player2Color: p2?.color ?? '#64748b',
        player1PhotoUrl: p1?.photoUrl ?? '',
        player2PhotoUrl: p2?.photoUrl ?? '',
        played: 0,
        wins: 0,
        losses: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        pointDiff: 0,
        championshipPoints: 0,
        winRate: 0,
        recentForm: [],
        streak: 0,
        streakType: null,
        lastPlayedAt: null,
      });
    }
    return teamsMap.get(key);
  };

  for (const m of chronological) {
    const t1 = ensureTeam(m.team1Player1Id, m.team1Player2Id);
    const t2 = ensureTeam(m.team2Player1Id, m.team2Player2Id);
    const t1Won = m.score1 > m.score2;
    const { winnerPoints, loserPoints } = getMatchScoreAward(m.score1, m.score2, settings);

    t1.played += 1;
    t2.played += 1;
    t1.pointsFor += m.score1;
    t1.pointsAgainst += m.score2;
    t2.pointsFor += m.score2;
    t2.pointsAgainst += m.score1;
    t1.lastPlayedAt = m.playedAt;
    t2.lastPlayedAt = m.playedAt;

    if (t1Won) {
      t1.wins += 1;
      t1.championshipPoints += winnerPoints;
      t1.recentForm.push('V');
      t2.losses += 1;
      t2.championshipPoints += loserPoints;
      t2.recentForm.push('D');
    } else {
      t2.wins += 1;
      t2.championshipPoints += winnerPoints;
      t2.recentForm.push('V');
      t1.losses += 1;
      t1.championshipPoints += loserPoints;
      t1.recentForm.push('D');
    }
  }

  const teams = [];
  for (const team of teamsMap.values()) {
    team.pointDiff = team.pointsFor - team.pointsAgainst;
    team.winRate = team.played > 0 ? Math.round((team.wins / team.played) * 100) : 0;

    if (team.recentForm.length > 0) {
      const last = team.recentForm[team.recentForm.length - 1];
      let count = 0;
      for (let i = team.recentForm.length - 1; i >= 0; i -= 1) {
        if (team.recentForm[i] === last) count += 1;
        else break;
      }
      team.streakType = last;
      team.streak = count;
    }
    team.recentForm = team.recentForm.slice(-5);

    const p1Rate = standingById.get(team.player1Id)?.winRate ?? team.winRate;
    const p2Rate = standingById.get(team.player2Id)?.winRate ?? team.winRate;
    const avgPartnerWinRate = Math.round((p1Rate + p2Rate) / 2);
    team.avgPartnerWinRate = avgPartnerWinRate;
    team.chemistry = classifyTeamChemistry({
      played: team.played,
      winRate: team.winRate,
      avgPartnerWinRate,
    });

    teams.push(team);
  }

  teams.sort((a, b) => {
    if (b.championshipPoints !== a.championshipPoints) {
      return b.championshipPoints - a.championshipPoints;
    }
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
    if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    return b.played - a.played;
  });

  return teams;
}

export function computeDoublesTeamRivalries(teamKey, doublesMatches = [], doublesTeams = []) {
  const teamsByKey = new Map(doublesTeams.map((t) => [t.teamKey, t]));
  const oppMap = new Map();

  const sorted = sortByTimestampAndId(doublesMatches, (m) => m.playedAt, true);

  for (const m of sorted) {
    const k1 = m.team1Key || getTeamKey(m.team1Player1Id, m.team1Player2Id);
    const k2 = m.team2Key || getTeamKey(m.team2Player1Id, m.team2Player2Id);
    if (k1 !== teamKey && k2 !== teamKey) continue;

    const isTeam1 = k1 === teamKey;
    const oppKey = isTeam1 ? k2 : k1;
    const myScore = isTeam1 ? m.score1 : m.score2;
    const oppScore = isTeam1 ? m.score2 : m.score1;
    const won = myScore > oppScore;

    if (!oppMap.has(oppKey)) {
      const oppTeam = teamsByKey.get(oppKey) || null;
      oppMap.set(oppKey, {
        opponentTeamKey: oppKey,
        opponentTeam: oppTeam,
        wins: 0,
        losses: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        pointDiff: 0,
        totalMatches: 0,
        lastPlayedAt: m.playedAt,
        matches: [],
      });
    }

    const entry = oppMap.get(oppKey);
    entry.totalMatches += 1;
    if (won) entry.wins += 1;
    else entry.losses += 1;
    entry.pointsFor += myScore;
    entry.pointsAgainst += oppScore;
    entry.pointDiff = entry.pointsFor - entry.pointsAgainst;
    entry.matches.push({
      ...m,
      myScore,
      oppScore,
      won,
    });
  }

  return [...oppMap.values()].sort(
    (a, b) =>
      b.totalMatches - a.totalMatches ||
      Math.abs(b.wins - b.losses) - Math.abs(a.wins - a.losses) ||
      toValidTimestamp(b.lastPlayedAt) - toValidTimestamp(a.lastPlayedAt),
  );
}

export function computeHeadToHead(playerAId, playerBId, matches) {
  const relevant = sortByTimestampAndId(
    matches.filter(
      (m) =>
        (m.player1Id === playerAId && m.player2Id === playerBId) ||
        (m.player1Id === playerBId && m.player2Id === playerAId),
    ),
    (m) => m.playedAt,
    true,
  );

  let winsA = 0;
  let winsB = 0;
  let pointsA = 0;
  let pointsB = 0;

  for (const m of relevant) {
    const scoreA = m.player1Id === playerAId ? m.score1 : m.score2;
    const scoreB = m.player1Id === playerAId ? m.score2 : m.score1;
    pointsA += scoreA;
    pointsB += scoreB;
    if (scoreA > scoreB) winsA += 1;
    else winsB += 1;
  }

  return {
    playerAId,
    playerBId,
    totalMatches: relevant.length,
    winsA,
    winsB,
    pointsA,
    pointsB,
    matches: relevant,
  };
}

/**
 * Compute detailed head-to-head and overall comparative metrics between two players.
 */
export function computeHeadToHeadComparison(playerAId, playerBId, { standings = [], matches = [] } = {}) {
  const h2h = computeHeadToHead(playerAId, playerBId, matches);
  const standingsById = new Map(standings.map((row) => [row.playerId, row]));
  const totalMatches = h2h.totalMatches;

  let bestWinA = null;
  let bestWinB = null;
  let streakWinnerId = null;
  let streakCount = 0;
  let streakClosed = false;

  for (const m of h2h.matches) {
    const sA = m.player1Id === playerAId ? m.score1 : m.score2;
    const sB = m.player1Id === playerAId ? m.score2 : m.score1;
    const margin = Math.abs(sA - sB);
    if (sA > sB) {
      if (!bestWinA || margin > bestWinA.margin || (margin === bestWinA.margin && sA > bestWinA.scoreFor)) {
        bestWinA = { scoreFor: sA, scoreAgainst: sB, margin };
      }
    } else if (!bestWinB || margin > bestWinB.margin || (margin === bestWinB.margin && sB > bestWinB.scoreFor)) {
      bestWinB = { scoreFor: sB, scoreAgainst: sA, margin };
    }

    if (!streakClosed) {
      const winnerId = sA > sB ? playerAId : playerBId;
      if (streakWinnerId === null) {
        streakWinnerId = winnerId;
        streakCount = 1;
      } else if (winnerId === streakWinnerId) {
        streakCount += 1;
      } else {
        streakClosed = true;
      }
    }
  }

  const buildSideSummary = (id, wins, losses, ptsFor, ptsAgainst, bestWin) => {
    const st = standingsById.get(id);
    return {
      playerId: id,
      h2hWins: wins,
      h2hLosses: losses,
      h2hWinRate: totalMatches > 0 ? Math.round((wins / totalMatches) * 100) : 0,
      h2hPointsFor: ptsFor,
      h2hPointsAgainst: ptsAgainst,
      h2hPointDiff: ptsFor - ptsAgainst,
      h2hAvgPoints: totalMatches > 0 ? Number((ptsFor / totalMatches).toFixed(1)) : 0,
      h2hBestWin: bestWin,
      rank: st?.rank ?? null,
      championshipPoints: st?.championshipPoints ?? 0,
      overallPlayed: st?.played ?? 0,
      overallWins: st?.wins ?? 0,
      overallLosses: st?.losses ?? 0,
      overallWinRate: st?.winRate ?? 0,
      overallPointsFor: st?.pointsFor ?? 0,
      overallPointsAgainst: st?.pointsAgainst ?? 0,
      overallPointDiff: st?.pointDiff ?? 0,
    };
  };

  return {
    totalMatches,
    matches: h2h.matches,
    streakWinnerId,
    streakCount: Math.abs(streakCount),
    playerA: buildSideSummary(playerAId, h2h.winsA, h2h.winsB, h2h.pointsA, h2h.pointsB, bestWinA),
    playerB: buildSideSummary(playerBId, h2h.winsB, h2h.winsA, h2h.pointsB, h2h.pointsA, bestWinB),
  };
}

function hashString(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Deterministic lightweight state fingerprint for client change detection.
 */
export function computeStateRevision({
  settings = DEFAULT_SETTINGS,
  players = [],
  matches = [],
  doublesMatches = [],
  challenges = [],
  teamNames = {},
  season = null,
  editions = [],
}) {
  const playerDigest = [...players]
    .sort((a, b) => a.id - b.id)
    .map(
      (p) =>
        `${p.id}:${p.name}:${p.nickname || ''}:${p.color}:${p.active ? 1 : 0}:${hashString(p.photoUrl || '')}:${(p.photoHistory || []).length}`,
    )
    .join('|');

  const matchDigest = [...matches]
    .sort((a, b) => a.id - b.id)
    .map(
      (m) =>
        `${m.id}:${m.player1Id}-${m.player2Id}:${m.score1}x${m.score2}:${m.playedAt}:${m.notes || ''}:${m.addedByName || ''}`,
    )
    .join('|');

  const doublesDigest = [...doublesMatches]
    .sort((a, b) => a.id - b.id)
    .map(
      (m) =>
        `${m.id}:${m.team1Player1Id}+${m.team1Player2Id}-${m.team2Player1Id}+${m.team2Player2Id}:${m.score1}x${m.score2}:${m.playedAt}:${m.notes || ''}`,
    )
    .join('|');

  const challengesDigest = [...challenges]
    .sort((a, b) => a.id - b.id)
    .map((c) => {
      const betsEntries = Object.entries(c.bets || {})
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${k}:${v?.playerId || ''}`)
        .join(',');
      return `${c.id}:${c.challengerId}-${c.challengedId}:${c.status}:${c.acceptanceStatus || 'pending'}:${c.matchId || ''}:${c.message || ''}:${betsEntries}`;
    })
    .join('|');

  const teamNamesDigest = Object.entries(teamNames || {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('|');

  const seasonCfg = normalizeSeasonConfig(season);
  const seasonDigest = `${seasonCfg.currentEdition}:${seasonCfg.currentEditionLabel}:${isSeasonFrozenNow(seasonCfg) ? 1 : 0}:${seasonCfg.reopensAt || ''}:${(editions || []).map((e) => e?.id || e?.editionNumber || '').join(',')}`;
  const settingsDigest = `${settings.pointsToWin}:${settings.pointsPerWin}:${settings.pointsPerParticipation ?? DEFAULT_SETTINGS.pointsPerParticipation}:${settings.overtimeLossBonus ?? DEFAULT_SETTINGS.overtimeLossBonus}:${settings.winByTwo ? 1 : 0}:${settings.championshipName || ''}`;
  return `snap:${hashString(`${settingsDigest}||${seasonDigest}||${playerDigest}||${matchDigest}||${doublesDigest}||${challengesDigest}||${teamNamesDigest}`)}`;
}

/**
 * Assemble complete championship state snapshot from raw settings, players, and matches.
 */
export function buildChampionshipSnapshot({
  settings,
  players,
  matches,
  doublesMatches = [],
  challenges = [],
  teamNames = {},
  photoHistory = {},
  season = null,
  editions = [],
  storageMode = 'sqlite',
  revision = null,
}) {
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const challengeMatchMap = buildChallengeMatchMap(challenges);

  const enrichedMatches = sortByTimestampAndId(matches, (m) => m.playedAt, true)
    .map((m) => {
      const p1 = playerMap.get(m.player1Id);
      const p2 = playerMap.get(m.player2Id);
      const linkedChallenge = challengeMatchMap.get(Number(m.id));
      const isChallenge = isMatchLinkedToChallenge(m, linkedChallenge);
      return {
        ...m,
        player1Name: p1?.name ?? 'Jogador removido',
        player1Color: p1?.color ?? '#64748b',
        player1PhotoUrl: p1?.photoUrl ?? '',
        player2Name: p2?.name ?? 'Jogador removido',
        player2Color: p2?.color ?? '#64748b',
        player2PhotoUrl: p2?.photoUrl ?? '',
        winnerId: m.score1 > m.score2 ? m.player1Id : m.player2Id,
        isChallenge,
        challengeId: isChallenge ? linkedChallenge.id : null,
        addedByUserId: m.addedByUserId ?? null,
        addedByName: m.addedByName || '',
      };
    });

  const enrichedDoublesMatches = sortByTimestampAndId(doublesMatches, (m) => m.playedAt, true)
    .map((m) => {
      const t1p1 = playerMap.get(m.team1Player1Id);
      const t1p2 = playerMap.get(m.team1Player2Id);
      const t2p1 = playerMap.get(m.team2Player1Id);
      const t2p2 = playerMap.get(m.team2Player2Id);
      const t1Key = getTeamKey(m.team1Player1Id, m.team1Player2Id);
      const t2Key = getTeamKey(m.team2Player1Id, m.team2Player2Id);
      return {
        ...m,
        team1Key: t1Key,
        team2Key: t2Key,
        team1CustomName: sanitizeTeamName(teamNames?.[t1Key] || ''),
        team2CustomName: sanitizeTeamName(teamNames?.[t2Key] || ''),
        team1Player1Name: t1p1?.name ?? 'Jogador removido',
        team1Player2Name: t1p2?.name ?? 'Jogador removido',
        team2Player1Name: t2p1?.name ?? 'Jogador removido',
        team2Player2Name: t2p2?.name ?? 'Jogador removido',
        winningTeam: m.score1 > m.score2 ? 1 : 2,
        addedByUserId: m.addedByUserId ?? null,
        addedByName: m.addedByName || '',
      };
    });

  const enrichedChallenges = sortByTimestampAndId(challenges, (c) => c.createdAt, true)
    .map((c) => {
      const challenger = playerMap.get(c.challengerId);
      const challenged = playerMap.get(c.challengedId);
      const rawBets = c.bets && typeof c.bets === 'object' ? c.bets : {};
      const voters1 = [];
      const voters2 = [];
      const betsByUser = {};
      for (const [voterKey, entry] of Object.entries(rawBets)) {
        const pid = Number(entry?.playerId);
        if (pid === c.challengerId) {
          voters1.push(entry?.voterName || 'Alguém');
          betsByUser[voterKey] = pid;
        } else if (pid === c.challengedId) {
          voters2.push(entry?.voterName || 'Alguém');
          betsByUser[voterKey] = pid;
        }
      }
      return {
        ...c,
        acceptanceStatus: c.acceptanceStatus || 'pending',
        acceptedAt: c.acceptedAt || null,
        respondedByUserId: c.respondedByUserId ?? null,
        respondedByName: c.respondedByName || '',
        challengerName: challenger?.name ?? 'Jogador removido',
        challengerColor: challenger?.color ?? '#64748b',
        challengerPhotoUrl: challenger?.photoUrl ?? '',
        challengedName: challenged?.name ?? 'Jogador removido',
        challengedColor: challenged?.color ?? '#64748b',
        challengedPhotoUrl: challenged?.photoUrl ?? '',
        betsCount1: voters1.length,
        betsCount2: voters2.length,
        voters1,
        voters2,
        betsByUser,
      };
    });

  const standings = computeStandings(players, matches, settings, { challenges });
  const standingsById = new Map(standings.map((row) => [row.playerId, row]));

  const doublesStandings = computeDoublesStandings(players, doublesMatches, settings);
  const doublesTeams = computeDoublesTeams(
    players,
    doublesMatches,
    doublesStandings,
    settings,
    teamNames,
  );

  const enrichedPlayers = players.map((p) => {
    const stats = standingsById.get(p.id);
    const rawHistory = Array.isArray(photoHistory?.[String(p.id)])
      ? photoHistory[String(p.id)]
      : Array.isArray(p.photoHistory)
        ? p.photoHistory
        : [];
    const normalizedHistory = [...rawHistory];
    if (p.photoUrl && !normalizedHistory.some((h) => h.photoUrl === p.photoUrl)) {
      normalizedHistory.unshift({
        id: `legacy_${p.id}`,
        photoUrl: p.photoUrl,
        addedByUserId: null,
        addedByName: '',
        createdAt: p.createdAt || '',
      });
    }
    return {
      ...p,
      photoUrl: p.photoUrl || '',
      photoHistory: normalizedHistory,
      played: stats?.played ?? 0,
      wins: stats?.wins ?? 0,
      losses: stats?.losses ?? 0,
      winRate: stats?.winRate ?? 0,
      championshipPoints: stats?.championshipPoints ?? 0,
      pointDiff: stats?.pointDiff ?? 0,
      rank: stats?.rank ?? null,
    };
  });

  const normalizedSeason = normalizeSeasonConfig(season);
  const seasonPayload = {
    ...normalizedSeason,
    isFrozen: isSeasonFrozenNow(normalizedSeason),
    top3: extractTopPlayers(standings, enrichedPlayers, { includePhoto: false }),
  };
  const editionsSummary = (Array.isArray(editions) ? editions : [])
    .map(buildEditionSummary)
    .filter(Boolean);

  return {
    storageMode,
    revision:
      revision ||
      computeStateRevision({
        settings,
        players,
        matches,
        doublesMatches,
        challenges,
        teamNames,
        season: seasonPayload,
        editions: editionsSummary,
      }),
    settings,
    season: seasonPayload,
    editions: editionsSummary,
    players: enrichedPlayers,
    matches: enrichedMatches,
    standings,
    doublesMatches: enrichedDoublesMatches,
    doublesStandings,
    doublesTeams,
    teamNames,
    challenges: enrichedChallenges,
  };
}

export function playerNamesShareIdentity(nameA, nameB) {
  const keyA = toNameKey(nameA);
  const keyB = toNameKey(nameB);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  const partsA = keyA.split(' ');
  const partsB = keyB.split(' ');
  if (partsA.length === 1 && partsA[0].length >= 3) {
    return partsB[0] === partsA[0] || partsB[partsB.length - 1] === partsA[0];
  }
  if (partsB.length === 1 && partsB[0].length >= 3) {
    return partsA[0] === partsB[0] || partsA[partsA.length - 1] === partsB[0];
  }
  return false;
}

export function findMatchingPlayerForName(name, players = [], claimedPlayerIds = []) {
  const clean = toNameKey(name);
  if (!clean) return null;

  const claimedSet =
    claimedPlayerIds instanceof Set
      ? claimedPlayerIds
      : new Set((Array.isArray(claimedPlayerIds) ? claimedPlayerIds : []).map(Number));
  const unclaimed = players.filter((p) => !claimedSet.has(Number(p.id)));
  if (unclaimed.length === 0) return null;

  const exact = unclaimed.find((p) => toNameKey(p.name) === clean);
  if (exact) return exact;

  const nickExact = unclaimed.find((p) => p.nickname && toNameKey(p.nickname) === clean);
  if (nickExact) return nickExact;

  const inputParts = clean.split(' ');
  if (inputParts.length !== 1) return null;

  const inputFirst = inputParts[0];
  if (!inputFirst || inputFirst.length < 3) return null;

  const firstMatches = unclaimed.filter((p) => toNameKey(p.name).split(' ')[0] === inputFirst);
  return firstMatches.length === 1 ? firstMatches[0] : null;
}
