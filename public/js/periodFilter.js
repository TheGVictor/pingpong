import {
  buildChampionshipSnapshot,
  computeDoublesStandings,
  computeDoublesTeams,
  computeStandings,
} from './domain.js';

const MONTH_NAMES_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

const MONTH_FULL_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatShortDate(date) {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}`;
}

/**
 * Compute [startMs, endMs) local-time bounds and human-readable labels for a period filter.
 * offset <= 0: 0 = current day/week/month, -1 = previous, etc.
 */
export function getPeriodBounds(period = 'global', offset = 0, now = new Date()) {
  const safeOffset = Math.min(0, Math.trunc(Number(offset) || 0));

  if (period === 'day') {
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + safeOffset,
      0,
      0,
      0,
      0,
    );
    const end = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + 1,
      0,
      0,
      0,
      0,
    );
    const short = formatShortDate(start);
    let label = short;
    if (safeOffset === 0) label = `Hoje (${short})`;
    else if (safeOffset === -1) label = `Ontem (${short})`;
    return {
      period: 'day',
      offset: safeOffset,
      startMs: start.getTime(),
      endMs: end.getTime(),
      label,
      shortLabel: safeOffset === 0 ? 'Hoje' : safeOffset === -1 ? 'Ontem' : short,
      canGoNext: safeOffset < 0,
    };
  }

  if (period === 'week') {
    const dayOfWeek = now.getDay(); // 0=Sun..6=Sat
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + diffToMonday + safeOffset * 7,
      0,
      0,
      0,
      0,
    );
    const end = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + 7,
      0,
      0,
      0,
      0,
    );
    const lastDay = new Date(end.getTime() - 1);
    const rangeStr = `${formatShortDate(start)}–${formatShortDate(lastDay)}`;
    let label = `Sem. ${rangeStr}`;
    if (safeOffset === 0) label = `Esta semana (${rangeStr})`;
    else if (safeOffset === -1) label = `Semana passada (${rangeStr})`;
    return {
      period: 'week',
      offset: safeOffset,
      startMs: start.getTime(),
      endMs: end.getTime(),
      label,
      shortLabel: safeOffset === 0 ? 'Esta sem.' : rangeStr,
      canGoNext: safeOffset < 0,
    };
  }

  if (period === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth() + safeOffset, 1, 0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1, 0, 0, 0, 0);
    const monthFull = `${MONTH_FULL_PT[start.getMonth()]}/${start.getFullYear()}`;
    const monthShort = `${MONTH_NAMES_PT[start.getMonth()]}/${String(start.getFullYear()).slice(-2)}`;
    return {
      period: 'month',
      offset: safeOffset,
      startMs: start.getTime(),
      endMs: end.getTime(),
      label: safeOffset === 0 ? `Este mês (${monthFull})` : monthFull,
      shortLabel: monthShort,
      canGoNext: safeOffset < 0,
    };
  }

  return {
    period: 'global',
    offset: 0,
    startMs: null,
    endMs: null,
    label: 'Global',
    shortLabel: 'Global',
    canGoNext: false,
  };
}

function isMatchInBounds(match, bounds) {
  if (bounds.period === 'global') return true;
  const ts = new Date(match.playedAt).getTime();
  if (Number.isNaN(ts)) return false;
  return ts >= bounds.startMs && ts < bounds.endMs;
}

/**
 * Derive a filtered view state (matches, doublesMatches, standings, doublesStandings, doublesTeams)
 * without mutating the underlying full appState.
 */
export function buildFilteredViewState(appState, { period = 'global', offset = 0 } = {}, now = new Date()) {
  const bounds = getPeriodBounds(period, offset, now);
  if (!appState || bounds.period === 'global') {
    return { viewState: appState, bounds };
  }

  const players = appState.players || [];
  const settings = appState.settings;
  const filteredMatches = (appState.matches || []).filter((m) => isMatchInBounds(m, bounds));
  const filteredDoubles = (appState.doublesMatches || []).filter((m) =>
    isMatchInBounds(m, bounds),
  );

  const standings = computeStandings(players, filteredMatches, settings);
  const standingsById = new Map(standings.map((row) => [row.playerId, row]));

  const doublesStandings = computeDoublesStandings(players, filteredDoubles, settings);
  const doublesTeams = computeDoublesTeams(
    players,
    filteredDoubles,
    doublesStandings,
    settings,
    appState.teamNames || {},
  );

  const enrichedPlayers = players.map((p) => {
    const stats = standingsById.get(p.id);
    return {
      ...p,
      played: stats?.played ?? 0,
      wins: stats?.wins ?? 0,
      losses: stats?.losses ?? 0,
      winRate: stats?.winRate ?? 0,
      championshipPoints: stats?.championshipPoints ?? 0,
      pointDiff: stats?.pointDiff ?? 0,
      rank: stats?.rank ?? null,
    };
  });

  const viewState = {
    ...appState,
    players: enrichedPlayers,
    matches: filteredMatches,
    standings,
    doublesMatches: filteredDoubles,
    doublesStandings,
    doublesTeams,
  };

  return { viewState, bounds };
}
