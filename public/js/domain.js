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

export const DEFAULT_SETTINGS = Object.freeze({
  pointsToWin: 7,
  pointsPerWin: 3,
  winByTwo: false,
  championshipName: 'Campeonato de Ping Pong',
});

export function normalizeName(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ');
}

export function toNameKey(name) {
  return normalizeName(name).toLocaleLowerCase('pt-BR');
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
    return { valid: false, message: 'Pontos por vitória na tabela deve ser um inteiro entre 1 e 10.' };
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
        message: `Na regra atual, o vencedor fecha exatamente em ${target} pontos (ex.: ${target} × ${Math.min(minScore, target - 1)}).`,
      };
    }
  } else {
    if (minScore < target - 1 && maxScore !== target) {
      return {
        valid: false,
        code: 'INVALID_TARGET_SCORE',
        message: `Quando o adversário faz menos de ${target - 1} pontos, o vencedor fecha em ${target}.`,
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

  const winnerId = s1 > s2 ? p1 : p2;
  const loserId = s1 > s2 ? p2 : p1;

  return { valid: true, winnerId, loserId, score1: s1, score2: s2 };
}

/**
 * Compute championship standings sorted by:
 * 1. Championship points (3 per win)
 * 2. Wins
 * 3. Head-to-head mini-league among tied players
 * 4. Overall point difference (PF - PS)
 * 5. Overall points scored (PF)
 * 6. Alphabetical order (pt-BR)
 */
export function computeStandings(players, matches, settings = DEFAULT_SETTINGS) {
  const pointsPerWin = Number(settings.pointsPerWin ?? DEFAULT_SETTINGS.pointsPerWin);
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
    });
  }

  const chronological = [...matches].sort((a, b) => {
    const timeDiff = new Date(a.playedAt).getTime() - new Date(b.playedAt).getTime();
    return timeDiff !== 0 ? timeDiff : a.id - b.id;
  });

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

    if (match.score1 > match.score2) {
      p1.wins += 1;
      p1.championshipPoints += pointsPerWin;
      p1.recentForm.push('V');
      p2.losses += 1;
      p2.recentForm.push('D');
    } else {
      p2.wins += 1;
      p2.championshipPoints += pointsPerWin;
      p2.recentForm.push('V');
      p1.losses += 1;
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
      return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
    });

    ordered.push(...group);
  }

  return ordered.map((row, index) => ({
    rank: index + 1,
    ...row,
  }));
}

export function computeHeadToHead(playerAId, playerBId, matches) {
  const relevant = matches
    .filter(
      (m) =>
        (m.player1Id === playerAId && m.player2Id === playerBId) ||
        (m.player1Id === playerBId && m.player2Id === playerAId),
    )
    .sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime() || b.id - a.id);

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
export function computeStateRevision({ settings = DEFAULT_SETTINGS, players = [], matches = [] }) {
  const playerDigest = [...players]
    .sort((a, b) => a.id - b.id)
    .map(
      (p) =>
        `${p.id}:${p.name}:${p.nickname || ''}:${p.color}:${p.active ? 1 : 0}:${hashString(p.photoUrl || '')}`,
    )
    .join('|');

  const matchDigest = [...matches]
    .sort((a, b) => a.id - b.id)
    .map(
      (m) =>
        `${m.id}:${m.player1Id}-${m.player2Id}:${m.score1}x${m.score2}:${m.playedAt}:${m.notes || ''}:${m.addedByName || ''}`,
    )
    .join('|');

  const settingsDigest = `${settings.pointsToWin}:${settings.pointsPerWin}:${settings.winByTwo ? 1 : 0}:${settings.championshipName || ''}`;
  return `snap:${hashString(`${settingsDigest}||${playerDigest}||${matchDigest}`)}`;
}

/**
 * Assemble complete championship state snapshot from raw settings, players, and matches.
 */
export function buildChampionshipSnapshot({
  settings,
  players,
  matches,
  storageMode = 'sqlite',
  revision = null,
}) {
  const playerMap = new Map(players.map((p) => [p.id, p]));

  const enrichedMatches = [...matches]
    .sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime() || b.id - a.id)
    .map((m) => {
      const p1 = playerMap.get(m.player1Id);
      const p2 = playerMap.get(m.player2Id);
      return {
        ...m,
        player1Name: p1?.name ?? 'Jogador removido',
        player1Color: p1?.color ?? '#64748b',
        player1PhotoUrl: p1?.photoUrl ?? '',
        player2Name: p2?.name ?? 'Jogador removido',
        player2Color: p2?.color ?? '#64748b',
        player2PhotoUrl: p2?.photoUrl ?? '',
        winnerId: m.score1 > m.score2 ? m.player1Id : m.player2Id,
        addedByUserId: m.addedByUserId ?? null,
        addedByName: m.addedByName || '',
      };
    });

  const standings = computeStandings(players, matches, settings);
  const standingsById = new Map(standings.map((row) => [row.playerId, row]));

  const enrichedPlayers = players.map((p) => {
    const stats = standingsById.get(p.id);
    return {
      ...p,
      photoUrl: p.photoUrl || '',
      played: stats?.played ?? 0,
      wins: stats?.wins ?? 0,
      losses: stats?.losses ?? 0,
      winRate: stats?.winRate ?? 0,
      championshipPoints: stats?.championshipPoints ?? 0,
      pointDiff: stats?.pointDiff ?? 0,
      rank: stats?.rank ?? null,
    };
  });

  return {
    storageMode,
    revision: revision || computeStateRevision({ settings, players, matches }),
    settings,
    players: enrichedPlayers,
    matches: enrichedMatches,
    standings,
  };
}
