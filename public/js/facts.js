import { DEFAULT_SETTINGS } from './domain.js';
import { getShortName } from './format.js';

function formatFactDate(isoString) {
  if (!isoString) return 'hoje';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'hoje';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
  }).format(date);
}

function buildFriendlyNamesMap(players = []) {
  const firstCounts = new Map();
  for (const player of players) {
    const first = String(player.name || '').trim().split(/\s+/)[0]?.toLocaleLowerCase('pt-BR');
    if (first) {
      firstCounts.set(first, (firstCounts.get(first) || 0) + 1);
    }
  }

  const map = new Map();
  for (const player of players) {
    const nickname = String(player.nickname || '').trim();
    const parts = String(player.name || '').trim().split(/\s+/).filter(Boolean);
    const first = parts[0] || 'Jogador';
    const firstKey = first.toLocaleLowerCase('pt-BR');
    const friendly = nickname || ((firstCounts.get(firstKey) || 0) === 1 ? first : getShortName(player.name));
    map.set(player.id, friendly);
  }
  return map;
}

function resolveMatchParticipants(match, playersById, friendlyNames) {
  const p1Won = match.score1 > match.score2;
  const winnerId = p1Won ? match.player1Id : match.player2Id;
  const loserId = p1Won ? match.player2Id : match.player1Id;
  const wScore = p1Won ? match.score1 : match.score2;
  const lScore = p1Won ? match.score2 : match.score1;

  const fallbackWName = p1Won ? match.player1Name : match.player2Name;
  const fallbackLName = p1Won ? match.player2Name : match.player1Name;

  const winner =
    friendlyNames.get(winnerId) ||
    getShortName(playersById.get(winnerId)?.name || fallbackWName || 'Vencedor');
  const loser =
    friendlyNames.get(loserId) ||
    getShortName(playersById.get(loserId)?.name || fallbackLName || 'Perdedor');

  return {
    winnerId,
    loserId,
    winner,
    loser,
    wScore,
    lScore,
    date: formatFactDate(match.playedAt),
    margin: wScore - lScore,
    totalScore: wScore + lScore,
  };
}

function pickVariant(variants, seed) {
  return variants[Math.abs(Number(seed) || 0) % variants.length];
}

function interleaveByCategory(facts) {
  const ordered = [];
  const remaining = [...facts];
  let lastCategory = '';

  while (remaining.length > 0) {
    let idx = remaining.findIndex((item) => item.category !== lastCategory);
    if (idx === -1) idx = 0;
    const [picked] = remaining.splice(idx, 1);
    ordered.push(picked);
    lastCategory = picked.category;
  }

  return ordered;
}

/**
 * Build dynamic humorous facts and broadcast headlines from championship data.
 */
export function generateChampionshipFacts(state) {
  const settings = state?.settings || DEFAULT_SETTINGS;
  const players = Array.isArray(state?.players) ? state.players : [];
  const matches = Array.isArray(state?.matches) ? state.matches : [];
  const standings = Array.isArray(state?.standings) ? state.standings : [];

  const activePlayers = players.filter((p) => p.active);
  const playersById = new Map(players.map((p) => [p.id, p]));
  const friendlyNames = buildFriendlyNamesMap(players);
  const openChallenges = (Array.isArray(state?.challenges) ? state.challenges : []).filter(
    (c) => c.status === 'open',
  );

  const challengeFacts = openChallenges.slice(0, 3).map((ch, idx) => {
    const c1 = friendlyNames.get(ch.challengerId) || getShortName(ch.challengerName);
    const c2 = friendlyNames.get(ch.challengedId) || getShortName(ch.challengedName);
    return {
      id: `challenge-open-${ch.id}`,
      category: 'DESAFIO LANÇADO',
      emoji: '⚔️',
      tone: 'rivalry',
      headline: `${c1} × ${c2}`,
      text: ch.message
        ? `${c1} desafiou ${c2}: "${ch.message}"`
        : `${c1} desafiou ${c2} para um X1! Todo mundo de olho.`,
      focusPlayerId: ch.challengedId,
      priority: 105 - idx,
    };
  });

  if (matches.length === 0) {
    const target = settings.pointsToWin || 7;
    return [
      ...challengeFacts,
      {
        id: 'starter-ready',
        category: 'MESA PRONTA',
        emoji: '🏓',
        tone: 'news',
        headline: 'Mesa liberada!',
        text: `${activePlayers.length} jogadores inscritos e 0 desculpas registradas até agora.`,
        focusPlayerId: activePlayers[0]?.id ?? null,
        priority: 100,
      },
      {
        id: 'starter-shutout',
        category: 'ALERTA PNEU',
        emoji: '🥚',
        tone: 'roast',
        headline: `Cuidado com o ${target}×0`,
        text: `Quem perder de ${target}×0 vai direto para o telão de fatos do campeonato!`,
        focusPlayerId: null,
        priority: 90,
      },
      {
        id: 'starter-marathon',
        category: 'CLÁSSICOS',
        emoji: '🔥',
        tone: 'epic',
        headline: 'Vai a 2 na mesa?',
        text: 'Placares gigantes tipo 15×13 ficam eternizados aqui nos flash cards.',
        focusPlayerId: null,
        priority: 85,
      },
      {
        id: 'starter-live',
        category: 'AO VIVO',
        emoji: '📡',
        tone: 'stats',
        headline: 'Tempo real ligado',
        text: 'Registrou o placar no seu celular, aparece na hora para todo mundo.',
        focusPlayerId: null,
        priority: 80,
      },
    ];
  }

  const facts = [...challengeFacts];
  const chronological = [...matches].sort(
    (a, b) => new Date(a.playedAt).getTime() - new Date(b.playedAt).getTime() || a.id - b.id,
  );
  const recentFirst = [...chronological].reverse();
  const resolvedList = recentFirst.map((m) => ({
    match: m,
    ...resolveMatchParticipants(m, playersById, friendlyNames),
  }));

  // 1. Shutouts ("Pneu" - loser scored 0)
  const shutouts = resolvedList.filter((item) => item.lScore === 0);
  const shutoutCountsByPlayer = new Map();
  for (const s of shutouts) {
    shutoutCountsByPlayer.set(s.loserId, (shutoutCountsByPlayer.get(s.loserId) || 0) + 1);
  }

  shutouts.slice(0, 4).forEach((s, index) => {
    const line = pickVariant(
      [
        `No dia ${s.date}, ${s.loser} perdeu de ${s.wScore}×0 para ${s.winner}. Nem sujou a raquete!`,
        `Em ${s.date}, ${s.winner} aplicou ${s.wScore}×0 em ${s.loser} — foi passeio na mesa!`,
        `Pneu oficial! No dia ${s.date}, ${s.loser} tomou ${s.wScore}×0 de ${s.winner} e ficou procurando a bolinha.`,
        `Sem piedade: em ${s.date}, ${s.winner} fechou ${s.wScore}×0 pra cima de ${s.loser}.`,
      ],
      s.match.id + index,
    );
    facts.push({
      id: `shutout-${s.match.id}`,
      category: 'PNEU!',
      emoji: '🥚',
      tone: 'roast',
      headline: `${s.wScore}×0 sem dó`,
      text: line,
      focusPlayerId: s.loserId,
      priority: 100 - index * 2,
    });
  });

  for (const [playerId, count] of shutoutCountsByPlayer.entries()) {
    if (count >= 2) {
      const name = friendlyNames.get(playerId) || playersById.get(playerId)?.name || 'Jogador';
      facts.push({
        id: `shutout-collector-${playerId}`,
        category: 'FROTA DE PNEUS',
        emoji: '🛞',
        tone: 'roast',
        headline: `${count}× zerado`,
        text: `Alô borracharia! ${name} já levou ${count} pneus (jogos zerados) no campeonato.`,
        focusPlayerId: playerId,
        priority: 92,
      });
    }
  }

  // 2. Highest-scoring / Longest marathon match ("A maior partida foi de ...")
  const [biggestMatch] = [...resolvedList].sort(
    (a, b) =>
      b.totalScore - a.totalScore ||
      b.wScore - a.wScore ||
      new Date(b.match.playedAt).getTime() - new Date(a.match.playedAt).getTime(),
  );
  if (biggestMatch) {
    const isOvertime = biggestMatch.wScore > settings.pointsToWin;
    const text = isOvertime
      ? `A maior partida foi de ${biggestMatch.wScore}×${biggestMatch.lScore}! ${biggestMatch.winner} bateu ${biggestMatch.loser} em ${biggestMatch.date} (${biggestMatch.totalScore} pontos!).`
      : `Jogo mais disputado até agora: ${biggestMatch.wScore}×${biggestMatch.lScore} de ${biggestMatch.winner} sobre ${biggestMatch.loser} em ${biggestMatch.date}.`;

    facts.push({
      id: `biggest-${biggestMatch.match.id}`,
      category: isOvertime ? 'MARATONA ÉPICA' : 'MAIOR PARTIDA',
      emoji: '🔥',
      tone: 'epic',
      headline: `${biggestMatch.wScore}×${biggestMatch.lScore} histórico`,
      text,
      focusPlayerId: biggestMatch.winnerId,
      priority: 97,
    });
  }

  // 3. Thrillers decided by 1 point or tight overtime
  const minimalLossCounts = new Map();
  const thrillers = [];
  for (const item of resolvedList) {
    const isMinimal =
      item.margin === 1 || (item.wScore > settings.pointsToWin && item.margin === 2);
    if (isMinimal) {
      minimalLossCounts.set(item.loserId, (minimalLossCounts.get(item.loserId) || 0) + 1);
      if (item.match.id !== biggestMatch?.match.id) {
        thrillers.push(item);
      }
    }
  }

  thrillers.slice(0, 2).forEach((item, index) => {
    facts.push({
      id: `thriller-${item.match.id}`,
      category: 'NA BACIA DAS ALMAS',
      emoji: '😱',
      tone: 'epic',
      headline: 'Por um triz!',
      text: `Em ${item.date}, ${item.loser} perdeu de ${item.lScore}×${item.wScore} para ${item.winner}. Haja coração!`,
      focusPlayerId: item.loserId,
      priority: 86 - index,
    });
  });

  for (const [playerId, count] of minimalLossCounts.entries()) {
    if (count >= 2) {
      const name = friendlyNames.get(playerId) || 'Jogador';
      facts.push({
        id: `almost-${playerId}`,
        category: 'REI DO QUASE',
        emoji: '🤏',
        tone: 'roast',
        headline: `${count}× por um triz`,
        text: `${name} já perdeu ${count} jogos pela diferença mínima. Falta só o último ponto!`,
        focusPlayerId: playerId,
        priority: 83,
      });
    }
  }

  // 4. Head-to-head rivalries ("Freguesia" & Classics)
  const pairStats = new Map();
  for (const item of resolvedList) {
    const lowId = Math.min(item.winnerId, item.loserId);
    const highId = Math.max(item.winnerId, item.loserId);
    const key = `${lowId}:${highId}`;
    if (!pairStats.has(key)) {
      pairStats.set(key, { lowId, highId, lowWins: 0, highWins: 0, total: 0 });
    }
    const stat = pairStats.get(key);
    stat.total += 1;
    if (item.winnerId === lowId) stat.lowWins += 1;
    else stat.highWins += 1;
  }

  const dominantPairs = [...pairStats.values()]
    .filter((p) => p.total >= 2 && Math.abs(p.lowWins - p.highWins) >= 2)
    .sort((a, b) => Math.abs(b.lowWins - b.highWins) - Math.abs(a.lowWins - a.highWins));

  if (dominantPairs[0]) {
    const pair = dominantPairs[0];
    const domId = pair.lowWins > pair.highWins ? pair.lowId : pair.highId;
    const subId = domId === pair.lowId ? pair.highId : pair.lowId;
    const domWins = Math.max(pair.lowWins, pair.highWins);
    const subWins = Math.min(pair.lowWins, pair.highWins);
    const domName = friendlyNames.get(domId) || 'Jogador';
    const subName = friendlyNames.get(subId) || 'Adversário';

    facts.push({
      id: `rivalry-dom-${domId}-${subId}`,
      category: subWins === 0 ? 'FREGUESIA' : 'CARRASCO',
      emoji: '🎯',
      tone: 'rivalry',
      headline: `${domWins}×${subWins} no duelo`,
      text:
        subWins === 0
          ? `Freguesia detectada: ${domName} venceu ${subName} em todos os ${domWins} jogos até aqui!`
          : `Carrasco em ação: ${domName} lidera o confronto contra ${subName} por ${domWins}×${subWins}.`,
      focusPlayerId: subWins === 0 ? subId : domId,
      priority: 91,
    });
  }

  const [classicPair] = [...pairStats.values()]
    .filter((p) => p.total >= 3 && Math.abs(p.lowWins - p.highWins) <= 1)
    .sort((a, b) => b.total - a.total);
  if (classicPair) {
    const n1 = friendlyNames.get(classicPair.lowId) || 'Jogador 1';
    const n2 = friendlyNames.get(classicPair.highId) || 'Jogador 2';
    facts.push({
      id: `rivalry-classic-${classicPair.lowId}-${classicPair.highId}`,
      category: 'RIVALIDADE',
      emoji: '⚔️',
      tone: 'rivalry',
      headline: `${classicPair.total} jogos juntos`,
      text: `Clássico equilibrado! ${n1} (${classicPair.lowWins}V) e ${n2} (${classicPair.highWins}V) vivem empatados na mesa.`,
      focusPlayerId: classicPair.lowId,
      priority: 82,
    });
  }

  // 5. Streaks, Leaders & Championship Curiosities
  const withGames = standings.filter((s) => s.played > 0);
  if (withGames.length > 0 && matches.length >= 2) {
    const leader = withGames[0];
    const leaderName = friendlyNames.get(leader.playerId) || leader.name;
    facts.push({
      id: `leader-${leader.playerId}`,
      category: 'REI DA MESA',
      emoji: '👑',
      tone: 'streak',
      headline: `${leader.championshipPoints} pts`,
      text: `${leaderName} lidera o campeonato com ${leader.championshipPoints} pts (${leader.wins}V - ${leader.losses}D, ${leader.winRate}%).`,
      focusPlayerId: leader.playerId,
      priority: 88,
    });
  }

  const hotStreaks = withGames
    .filter((s) => s.streakType === 'V' && s.streak >= 2)
    .sort((a, b) => b.streak - a.streak);
  if (hotStreaks[0]) {
    const s = hotStreaks[0];
    const name = friendlyNames.get(s.playerId) || s.name;
    facts.push({
      id: `hot-streak-${s.playerId}`,
      category: 'ON FIRE',
      emoji: '🚀',
      tone: 'streak',
      headline: `${s.streak} seguidas`,
      text: `Ninguém segura! ${name} embalou ${s.streak} vitórias seguidas na mesa.`,
      focusPlayerId: s.playerId,
      priority: 89,
    });
  }

  const coldStreaks = withGames
    .filter((s) => s.streakType === 'D' && s.streak >= 2)
    .sort((a, b) => b.streak - a.streak);
  if (coldStreaks[0]) {
    const s = coldStreaks[0];
    const name = friendlyNames.get(s.playerId) || s.name;
    facts.push({
      id: `cold-streak-${s.playerId}`,
      category: 'SECANDO O GOL',
      emoji: '🥶',
      tone: 'roast',
      headline: `${s.streak} derrotas seguidas`,
      text: `Fase braba: ${name} acumula ${s.streak} derrotas seguidas. Hora da revanche!`,
      focusPlayerId: s.playerId,
      priority: 81,
    });
  }

  const unbeatable = withGames
    .filter((s) => s.played >= 2 && s.losses === 0 && s.playerId !== hotStreaks[0]?.playerId)
    .sort((a, b) => b.played - a.played);
  if (unbeatable[0]) {
    const s = unbeatable[0];
    const name = friendlyNames.get(s.playerId) || s.name;
    facts.push({
      id: `unbeatable-${s.playerId}`,
      category: 'INVICTO',
      emoji: '🛡️',
      tone: 'streak',
      headline: '100% na mesa',
      text: `Invencível até aqui: ${name} venceu todas as ${s.played} partidas que jogou!`,
      focusPlayerId: s.playerId,
      priority: 87,
    });
  }

  const [mostActive] = [...withGames].sort((a, b) => b.played - a.played);
  if (mostActive && mostActive.played >= 3) {
    const name = friendlyNames.get(mostActive.playerId) || mostActive.name;
    facts.push({
      id: `most-active-${mostActive.playerId}`,
      category: 'VICIADO NA MESA',
      emoji: '🏓',
      tone: 'stats',
      headline: `${mostActive.played} partidas`,
      text: `Não larga a raquete! ${name} é quem mais entrou em quadra até agora (${mostActive.played} jogos).`,
      focusPlayerId: mostActive.playerId,
      priority: 76,
    });
  }

  const [topScorer] = [...withGames].sort((a, b) => b.pointsFor - a.pointsFor);
  if (topScorer && topScorer.pointsFor >= 14 && topScorer.playerId !== mostActive?.playerId) {
    const name = friendlyNames.get(topScorer.playerId) || topScorer.name;
    facts.push({
      id: `top-scorer-${topScorer.playerId}`,
      category: 'MÃO PESADA',
      emoji: '💥',
      tone: 'stats',
      headline: `${topScorer.pointsFor} pontos`,
      text: `Ataque afiado: ${name} já somou ${topScorer.pointsFor} pontos marcados no torneio.`,
      focusPlayerId: topScorer.playerId,
      priority: 75,
    });
  }

  // 6. Latest match & overall numbers
  const latest = resolvedList[0];
  if (latest) {
    facts.push({
      id: `latest-${latest.match.id}`,
      category: 'ÚLTIMO JOGO',
      emoji: '⚡',
      tone: 'news',
      headline: `${latest.wScore}×${latest.lScore} em ${latest.date}`,
      text: `Acabou de rolar (${latest.date}): ${latest.winner} venceu ${latest.loser} por ${latest.wScore}×${latest.lScore}.`,
      focusPlayerId: latest.winnerId,
      priority: 95,
    });
  }

  const totalPoints = resolvedList.reduce((acc, item) => acc + item.totalScore, 0);
  if (matches.length >= 2) {
    facts.push({
      id: `summary-${matches.length}`,
      category: 'NÚMEROS DA MESA',
      emoji: '📊',
      tone: 'stats',
      headline: `${matches.length} jogos • ${totalPoints} pts`,
      text: `Já rolaram ${matches.length} partidas, ${totalPoints} pontos somados e ${shutouts.length} pneu(s) na história.`,
      focusPlayerId: null,
      priority: 72,
    });
  }

  const ranked = facts.sort((a, b) => b.priority - a.priority);
  return interleaveByCategory(ranked);
}

/**
 * Build dynamic humorous facts and broadcast headlines for Doubles mode.
 */
export function generateDoublesFacts(state) {
  const settings = state?.settings || DEFAULT_SETTINGS;
  const players = Array.isArray(state?.players) ? state.players : [];
  const doublesMatches = Array.isArray(state?.doublesMatches) ? state.doublesMatches : [];
  const doublesTeams = Array.isArray(state?.doublesTeams) ? state.doublesTeams : [];
  const doublesStandings = Array.isArray(state?.doublesStandings) ? state.doublesStandings : [];

  const friendlyNames = buildFriendlyNamesMap(players);
  const teamNamesMap = state?.teamNames || {};
  const teamLabel = (id1, id2) => {
    const low = Math.min(Number(id1), Number(id2));
    const high = Math.max(Number(id1), Number(id2));
    const custom = teamNamesMap[`${low}:${high}`];
    if (custom) return custom;
    return `${friendlyNames.get(id1) || 'Jogador 1'} & ${friendlyNames.get(id2) || 'Jogador 2'}`;
  };

  if (doublesMatches.length === 0) {
    return [
      {
        id: 'doubles-starter-ready',
        category: 'MODO DUPLA',
        emoji: '👥',
        tone: 'news',
        headline: 'Duplas na hora!',
        text: 'Chegou na mesa? Monte as duplas por ordem de chegada e acompanhe a química.',
        focusPlayerId: null,
        priority: 100,
      },
      {
        id: 'doubles-starter-chem',
        category: 'QUÍMICA',
        emoji: '🔥',
        tone: 'epic',
        headline: 'Sintonia ou Água e Óleo?',
        text: 'O app compara o desempenho da dupla com a média individual de cada jogador.',
        focusPlayerId: null,
        priority: 90,
      },
    ];
  }

  const facts = [];
  const sortedRecent = [...doublesMatches].sort(
    (a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime() || b.id - a.id,
  );

  // 1. Pneus em duplas
  const shutouts = sortedRecent.filter((m) => Math.min(m.score1, m.score2) === 0);
  shutouts.slice(0, 3).forEach((m, idx) => {
    const t1Won = m.score1 > m.score2;
    const winLabel = t1Won
      ? teamLabel(m.team1Player1Id, m.team1Player2Id)
      : teamLabel(m.team2Player1Id, m.team2Player2Id);
    const loseLabel = t1Won
      ? teamLabel(m.team2Player1Id, m.team2Player2Id)
      : teamLabel(m.team1Player1Id, m.team1Player2Id);
    const wScore = Math.max(m.score1, m.score2);
    facts.push({
      id: `d-shutout-${m.id}`,
      category: 'PNEU EM DUPLA!',
      emoji: '🥚',
      tone: 'roast',
      headline: `${wScore}×0 na dupla`,
      text: `Em ${formatFactDate(m.playedAt)}, ${winLabel} aplicaram ${wScore}×0 em ${loseLabel}!`,
      focusTeamKey: t1Won ? m.team2Key : m.team1Key,
      priority: 100 - idx * 2,
    });
  });

  // 2. Química da dupla (melhor e pior)
  const testedTeams = doublesTeams.filter((t) => t.played >= 2);
  const [bestChem] = [...testedTeams].sort(
    (a, b) => (b.chemistry?.delta ?? 0) - (a.chemistry?.delta ?? 0) || b.winRate - a.winRate,
  );
  if (bestChem && (bestChem.chemistry?.delta ?? 0) >= 5) {
    facts.push({
      id: `d-chem-best-${bestChem.teamKey}`,
      category: 'SINTONIA FINA',
      emoji: '🔥',
      tone: 'streak',
      headline: `${bestChem.winRate}% juntos`,
      text: `Química absurda! ${teamLabel(bestChem.player1Id, bestChem.player2Id)} rendem +${bestChem.chemistry.delta}% acima da média individual.`,
      focusTeamKey: bestChem.teamKey,
      priority: 96,
    });
  }

  const [worstChem] = [...testedTeams].sort(
    (a, b) => (a.chemistry?.delta ?? 0) - (b.chemistry?.delta ?? 0) || a.winRate - b.winRate,
  );
  if (worstChem && (worstChem.chemistry?.delta ?? 0) <= -5 && worstChem.teamKey !== bestChem?.teamKey) {
    facts.push({
      id: `d-chem-worst-${worstChem.teamKey}`,
      category: 'ÁGUA E ÓLEO',
      emoji: '🧪',
      tone: 'roast',
      headline: `${worstChem.chemistry.delta}% de química`,
      text: `Fogo amigo? ${teamLabel(worstChem.player1Id, worstChem.player2Id)} têm ${worstChem.winRate}% juntos (${worstChem.chemistry.delta}% da média).`,
      focusTeamKey: worstChem.teamKey,
      priority: 91,
    });
  }

  // 3. Freguesia entre duplas
  const pairMap = new Map();
  for (const m of sortedRecent) {
    const k1 = m.team1Key;
    const k2 = m.team2Key;
    if (!k1 || !k2) continue;
    const [low, high] = k1 <= k2 ? [k1, k2] : [k2, k1];
    const key = `${low}|${high}`;
    if (!pairMap.has(key)) {
      pairMap.set(key, { low, high, lowWins: 0, highWins: 0, total: 0 });
    }
    const st = pairMap.get(key);
    st.total += 1;
    const winKey = m.score1 > m.score2 ? k1 : k2;
    if (winKey === low) st.lowWins += 1;
    else st.highWins += 1;
  }

  const [topRivalry] = [...pairMap.values()]
    .filter((r) => r.total >= 2)
    .sort((a, b) => Math.abs(b.lowWins - b.highWins) - Math.abs(a.lowWins - a.highWins) || b.total - a.total);
  if (topRivalry) {
    const domKey = topRivalry.lowWins >= topRivalry.highWins ? topRivalry.low : topRivalry.high;
    const subKey = domKey === topRivalry.low ? topRivalry.high : topRivalry.low;
    const domW = Math.max(topRivalry.lowWins, topRivalry.highWins);
    const subW = Math.min(topRivalry.lowWins, topRivalry.highWins);
    const domTeam = doublesTeams.find((t) => t.teamKey === domKey);
    const subTeam = doublesTeams.find((t) => t.teamKey === subKey);
    if (domTeam && subTeam) {
      facts.push({
        id: `d-rivalry-${domKey}-${subKey}`,
        category: domW - subW >= 2 ? 'FREGUESIA EM DUPLA' : 'CLÁSSICO DE DUPLAS',
        emoji: '⚔️',
        tone: 'rivalry',
        headline: `${domW}×${subW} no confronto`,
        text: `${teamLabel(domTeam.player1Id, domTeam.player2Id)} lideram por ${domW}×${subW} contra ${teamLabel(subTeam.player1Id, subTeam.player2Id)}.`,
        focusTeamKey: domKey,
        priority: 94,
      });
    }
  }

  // 4. Líder individual nas duplas
  const leader = doublesStandings.find((s) => s.played > 0);
  if (leader) {
    const name = friendlyNames.get(leader.playerId) || leader.name;
    facts.push({
      id: `d-leader-${leader.playerId}`,
      category: 'REI DAS DUPLAS',
      emoji: '👑',
      tone: 'streak',
      headline: `${leader.championshipPoints} pts`,
      text: `${name} lidera o ranking individual de duplas com ${leader.championshipPoints} pts (${leader.wins}V - ${leader.losses}D, ${leader.winRate}%).`,
      focusPlayerId: leader.playerId,
      priority: 89,
    });
  }

  // 5. Último jogo
  const latest = sortedRecent[0];
  if (latest) {
    const t1Won = latest.score1 > latest.score2;
    const winLabel = t1Won
      ? teamLabel(latest.team1Player1Id, latest.team1Player2Id)
      : teamLabel(latest.team2Player1Id, latest.team2Player2Id);
    const loseLabel = t1Won
      ? teamLabel(latest.team2Player1Id, latest.team2Player2Id)
      : teamLabel(latest.team1Player1Id, latest.team1Player2Id);
    const wScore = Math.max(latest.score1, latest.score2);
    const lScore = Math.min(latest.score1, latest.score2);
    facts.push({
      id: `d-latest-${latest.id}`,
      category: 'ÚLTIMA DE DUPLAS',
      emoji: '⚡',
      tone: 'news',
      headline: `${wScore}×${lScore}`,
      text: `${winLabel} venceram ${loseLabel} por ${wScore}×${lScore} em ${formatFactDate(latest.playedAt)}.`,
      focusTeamKey: t1Won ? latest.team1Key : latest.team2Key,
      priority: 95,
    });
  }

  return interleaveByCategory(facts.sort((a, b) => b.priority - a.priority));
}

/**
 * Compact headline list formatted for the continuous horizontal marquee ticker.
 */
export function buildMarqueeHeadlines(facts = []) {
  return facts.slice(0, 8).map((fact) => ({
    id: fact.id,
    emoji: fact.emoji,
    text: fact.text,
    focusPlayerId: fact.focusPlayerId,
    focusTeamKey: fact.focusTeamKey,
  }));
}
