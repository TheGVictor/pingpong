import {
  DEFAULT_SETTINGS,
  getMatchPointBreakdown,
  isDeuceMatch,
  sortByTimestampAndId,
} from './domain.js';
import { getShortName } from './format.js';

const SHORT_DATE_FORMATTER = (() => {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return null;
  }
})();

function formatFactDate(isoString) {
  if (!isoString) return 'hoje';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'hoje';
  if (SHORT_DATE_FORMATTER) return SHORT_DATE_FORMATTER.format(date);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;
}

export const RESENHA_PACK = Object.freeze([
  {
    key: 'quina-imaginaria',
    category: 'VAR DA MESA',
    emoji: '🧐',
    tone: 'roast',
    headline: 'Polêmica na quina',
    focusRole: 'playerA',
    buildText: ({ playerA }) =>
      `VAR da mesa analisa lance duvidoso: ${playerA} jura que aquela bola pegou na casquinha.`,
  },
  {
    key: 'saque-escondido',
    category: 'RÁDIO CORREDOR',
    emoji: '🤫',
    tone: 'news',
    headline: 'Treino secreto',
    focusRole: 'playerB',
    buildText: ({ playerB }) =>
      `Rádio corredor informa: viram ${playerB} treinando saque escondido antes do almoço.`,
  },
  {
    key: 'ar-condicionado',
    category: 'DESCULPA OFICIAL',
    emoji: '🌬️',
    tone: 'roast',
    headline: 'Culpa do vento',
    buildText: () =>
      'Boletim meteorológico da sala: já tem jogador culpando a corrente do ar-condicionado pela derrota.',
  },
  {
    key: 'mesa-torta',
    category: 'CIÊNCIA DUVIDOSA',
    emoji: '📐',
    tone: 'roast',
    headline: '87% das derrotas',
    buildText: () =>
      'Estatística sem comprovação: 87% dos erros de recepção terminam com "essa mesa tá empenada".',
  },
  {
    key: 'raquete-sem-efeito',
    category: 'BASTIDORES',
    emoji: '🏓',
    tone: 'roast',
    headline: 'Culpa da borracha',
    focusRole: 'playerA',
    buildText: ({ playerA }) =>
      `Desculpa nº 4 do manual: "Hoje minha raquete não tá pegando efeito", suspeita ${playerA}.`,
  },
  {
    key: 'cafe-esfriou',
    category: 'CLIMA DE WTT',
    emoji: '☕',
    tone: 'epic',
    headline: 'Rali de respeito',
    buildText: () =>
      'Clima de campeonato mundial: até o café esfria na caneca quando sai rali de 15 trocas seguidas.',
  },
  {
    key: 'agua-e-humildade',
    category: 'LEI DA MESA',
    emoji: '🥚',
    tone: 'roast',
    headline: 'Código de honra',
    buildText: ({ target }) =>
      `Regra não oficial da mesa: perdeu de ${target}×0, a próxima partida é jogada só na humildade.`,
  },
  {
    key: 'fita-branca-invicta',
    category: 'PLANTÃO',
    emoji: '🕸️',
    tone: 'stats',
    headline: 'Líder absoluta',
    buildText: () =>
      'Atualização do placar: a fita branca da rede segue invicta barrando os cortados mais ousados do dia.',
  },
  {
    key: 'faz-tempo-nao-jogo',
    category: 'BLEFE CLÁSSICO',
    emoji: '🎭',
    tone: 'roast',
    headline: 'Cuidado com o blefe',
    buildText: () =>
      'Teoria comprovada: quem chega dizendo "faz meses que não jogo" é quem mais dá trabalho.',
  },
  {
    key: 'modo-serio',
    category: 'RESENHA DA MESA',
    emoji: '🕶️',
    tone: 'streak',
    headline: 'Foco total',
    focusRole: 'leader',
    buildText: ({ leader }) =>
      `${leader} entrou no modo concentração máxima — quando respira fundo no saque, vem pancada.`,
  },
  {
    key: 'honra-no-6x6',
    category: 'JOGO DURO',
    emoji: '🔥',
    tone: 'epic',
    headline: 'Vale +2 pontos!',
    buildText: ({ deuceScore, deuceLossPoints }) =>
      `Lembrete justo: levou o set pro ${deuceScore}×${deuceScore}+ (tipo 15×13)? Mesmo perdendo, sai com +${deuceLossPoints} pontos!`,
  },
  {
    key: 'campeao-de-3-jogos',
    category: 'DICA DE OURO',
    emoji: '📈',
    tone: 'news',
    headline: 'Tem que ir pra mesa',
    buildText: () =>
      'Aviso aos defensores do 100% em 3 jogos: quem joga mais também pontua e passa na classificação!',
  },
  {
    key: 'bolinha-amassada',
    category: 'PATRIMÔNIO',
    emoji: '🟡',
    tone: 'roast',
    headline: 'Relíquia da firma',
    buildText: () =>
      'Patrimônio histórico da sala: aquela bolinha meio oval que ninguém tem coragem de aposentar no meio do set.',
  },
  {
    key: 'cardio-do-dia',
    category: 'SAÚDE NA MESA',
    emoji: '🫀',
    tone: 'stats',
    headline: 'Academia tá em dia',
    buildText: () =>
      'Recomendação médica duvidosa: passar de 12×12 numa partida apertada já conta como o cardio do dia.',
  },
  {
    key: 'curtinha-maldosa',
    category: 'ANÁLISE TÁTICA',
    emoji: '🥷',
    tone: 'rivalry',
    headline: 'Golpe frio',
    buildText: () =>
      'Análise técnica: empurrar o adversário lá no fundo e soltar curtinha na rede segue sendo covardia legalizada.',
  },
  {
    key: 'so-para-aquecer',
    category: 'CRÔNICA DA MESA',
    emoji: '🔥',
    tone: 'roast',
    headline: 'Clássico instantâneo',
    buildText: () =>
      'Frase mais ouvida da semana: "Essa não valeu, foi só pra aquecer o braço!" (dita após perder de 7×2).',
  },
  {
    key: 'encarada-na-fila',
    category: 'RESENHA',
    emoji: '👀',
    tone: 'rivalry',
    headline: 'Clima esquentou',
    focusRole: 'playerA',
    buildText: ({ playerA, playerB }) =>
      `Bastidores: ${playerA} e ${playerB} trocaram aquele olhar na fila da mesa. Vem revanche!`,
  },
  {
    key: 'conferindo-celular',
    category: 'FLAGRA',
    emoji: '📱',
    tone: 'news',
    headline: 'De olho no ranking',
    focusRole: 'mostActive',
    buildText: ({ mostActive }) =>
      `Flagra do dia: ${mostActive} atualizando a tabela no celular cinco segundos depois de fechar o placar.`,
  },
  {
    key: 'radar-de-velocidade',
    category: 'RITMO FORTE',
    emoji: '🚀',
    tone: 'streak',
    headline: 'Ritmo acelerado',
    focusRole: 'leader',
    buildText: ({ leader }) =>
      `Se ${leader} continuar somando pontos nesse ritmo, vão precisar instalar radar de velocidade na mesa.`,
  },
  {
    key: 'replays-mentais',
    category: 'ANÁLISE',
    emoji: '🧠',
    tone: 'stats',
    headline: 'Estudo tático',
    focusRole: 'playerB',
    buildText: ({ playerB }) =>
      `Segundo fontes próximas, a galera já está estudando o backhand de ${playerB} nos replays mentais.`,
  },
  {
    key: 'dupla-ora',
    category: 'MODO DUPLAS',
    emoji: '🙏',
    tone: 'roast',
    headline: 'Psicologia de dupla',
    buildText: () =>
      'Verdade universal das duplas: um parceiro tenta salvar toda bola impossível e o outro só reza.',
  },
  {
    key: 'silencio-6x6',
    category: 'ALTA TENSÃO',
    emoji: '😬',
    tone: 'epic',
    headline: 'Haja coração',
    buildText: ({ deuceScore }) =>
      `Quem diz que é só brincadeira nunca ouviu o silêncio tenso da sala quando o jogo chega em ${deuceScore}×${deuceScore}.`,
  },
  {
    key: 'saque-facil-errado',
    category: 'PÓS-JOGO',
    emoji: '🤦',
    tone: 'roast',
    headline: 'Lamento clássico',
    buildText: () =>
      'Discurso pós-jogo mais tradicional: "Se eu não tivesse errado aquele saque fácil na rede, o set era meu!"',
  },
  {
    key: 'coach-da-plateia',
    category: 'PALPITEIRO',
    emoji: '📢',
    tone: 'roast',
    headline: 'Técnico de fora',
    buildText: () =>
      'Momento coach da arquibancada: "Solta o braço e confia!" — dois segundos depois a bola vai na parede.',
  },
  {
    key: 'recado-lanterna',
    category: 'REVANCHE',
    emoji: '💪',
    tone: 'news',
    headline: 'Jogo a jogo',
    buildText: ({ lossPoints }) =>
      `Recado para quem tá embaixo: cada jogo já garante +${lossPoints} pt — nunca desista do set!`,
  },
  {
    key: 'pose-de-lider',
    category: 'BASTIDORES',
    emoji: '📸',
    tone: 'streak',
    headline: 'Foto no pódio',
    focusRole: 'leader',
    buildText: ({ leader }) =>
      `Ninguém confirma oficialmente, mas ${leader} já teria escolhido a foto especial para o card do 1º lugar.`,
  },
  {
    key: 'cafe-do-desafio',
    category: 'DESAFIOS X1',
    emoji: '⚔️',
    tone: 'rivalry',
    headline: 'Chamou tem que ir',
    buildText: () =>
      'Regra de etiqueta da sala: aceitou o desafio aberto e sumiu da mesa? Já entra na dívida do café!',
  },
  {
    key: 'respeito-15x13',
    category: 'CLÁSSICO',
    emoji: '🏆',
    tone: 'epic',
    headline: 'Jogo memorável',
    buildText: () =>
      'Estatuto não escrito da firma: partida que passa de 14×14 merece aplauso até de quem perdeu.',
  },
  {
    key: 'fogo-amigo-duplas',
    category: 'MODO DUPLAS',
    emoji: '💥',
    tone: 'roast',
    headline: 'Sintonia ou caos',
    buildText: () =>
      'No modo duplas, esbarrar na raquete do próprio parceiro na hora do smash rende meme na mesa na hora.',
  },
  {
    key: 'plateia-pressiona',
    category: 'PRESSÃO',
    emoji: '👀',
    tone: 'news',
    headline: 'Olho vivo',
    buildText: () =>
      'Curiosidade científica: a chance de errar um saque simples dobra assim que três pessoas param para assistir.',
  },
  {
    key: 'honra-na-sala',
    category: 'RESENHA',
    emoji: '🎯',
    tone: 'news',
    headline: 'Vale tudo',
    buildText: () =>
      'O verdadeiro troféu do intervalo não é só o ranking — é voltar pra cadeira contando vantagem até às 18h.',
  },
  {
    key: 'ponto-bonito',
    category: 'ESPETÁCULO',
    emoji: '✨',
    tone: 'epic',
    headline: 'Jogada de placa',
    buildText: ({ winPoints }) =>
      `Um winner no cantinho vale +${winPoints} pts na tabela — mas o olhar de espanto do adversário não tem preço!`,
  },
  {
    key: 'raquete-emprestada',
    category: 'DESCULPA PREMIUM',
    emoji: '🪵',
    tone: 'roast',
    headline: 'Culpa da madeira',
    focusRole: 'playerA',
    buildText: ({ playerA }) =>
      `Manual de sobrevivência na sala: ${playerA} já testa duas raquetes antes de entrar pra evitar "borracha morta".`,
  },
  {
    key: 'so-mais-uma-saideira',
    category: 'HORA EXTRA',
    emoji: '⏳',
    tone: 'news',
    headline: 'A saideira eterna',
    buildText: () =>
      'Maior mentira contada na frente da mesa: "Juro que essa é a última e eu volto pro computador!"',
  },
  {
    key: 'narrao-de-olimpiada',
    category: 'TRANSMISSÃO AO VIVO',
    emoji: '🎙️',
    tone: 'news',
    headline: 'Voz da galeria',
    buildText: () =>
      'Tem colega que não entra pra jogar, mas narra cada ponto disputado como se fosse final olímpica na TV.',
  },
  {
    key: 'bola-na-casquinha-morta',
    category: 'SORTE DE CAMPEÃO',
    emoji: '🍀',
    tone: 'epic',
    headline: 'Calculadíssima!',
    focusRole: 'leader',
    buildText: () =>
      'A bola bateu na fita, chorou em cima da rede e caiu mortinha do outro lado: "Treino todo dia pra isso", jura o vencedor.',
  },
  {
    key: 'modo-muralha',
    category: 'DEFESA IMPENETRÁVEL',
    emoji: '🧱',
    tone: 'streak',
    headline: 'Paredão ligado',
    focusRole: 'playerB',
    buildText: ({ playerB }) =>
      `Aviso de perigo: quando ${playerB} dá dois passos pra trás e ativa o modo muralha, até cortada forte volta mansinha.`,
  },
  {
    key: 'smash-na-parede',
    category: 'ARTILHARIA',
    emoji: '☄️',
    tone: 'roast',
    headline: 'Mirando no satélite',
    buildText: () =>
      'Momento de silêncio pela bolinha que recebeu um smash com 120% de força e quase atravessou o vidro da sala.',
  },
  {
    key: 'hoje-to-cansado',
    category: 'BLEFE AVANÇADO',
    emoji: '🥱',
    tone: 'roast',
    headline: 'Cansado até ganhar',
    buildText: ({ target }) =>
      `Cuidado máximo com quem entra na fila dizendo "hoje tô sem braço nenhum" — geralmente fecha ${target}×1 rindo.`,
  },
  {
    key: 'relogio-do-almoco',
    category: 'CORRIDA CONTRA O TEMPO',
    emoji: '🍱',
    tone: 'epic',
    headline: 'Set infinito',
    buildText: () =>
      'Nada une mais uma equipe do que todo mundo olhando o relógio do almoço enquanto o placar trava em 13×13.',
  },
  {
    key: 'revanche-imediata',
    category: 'CLIMA QUENTE',
    emoji: '🔁',
    tone: 'rivalry',
    headline: 'Não aceitou perder',
    focusRole: 'playerA',
    buildText: ({ playerA, playerB }) =>
      `${playerA} mal soltou a raquete e já pediu "melhor de três" contra ${playerB} antes mesmo de secar o suor.`,
  },
  {
    key: 'deixa-que-eu-vou',
    category: 'SINCRONIA ZERO',
    emoji: '🫣',
    tone: 'roast',
    headline: 'Diálogo de duplas',
    buildText: () =>
      'Clássico absoluto das duplas: um grita "É minha!", o outro responde "Deixa!", e a bola passa intacta no meio dos dois.',
  },
  {
    key: 'luz-no-olho',
    category: 'ENGENHARIA DE DESCULPA',
    emoji: '💡',
    tone: 'roast',
    headline: 'Ofuscado',
    buildText: () =>
      'Novo recorde na tabela de justificativas: culpar a lâmpada do teto e a cor da camisa do adversário na mesma jogada.',
  },
  {
    key: 'saque-efeito-fantasma',
    category: 'EFEITO',
    emoji: '🌀',
    tone: 'streak',
    headline: 'Curva impossível',
    focusRole: 'leader',
    buildText: ({ leader }) =>
      `A física ainda tenta explicar o efeito lateral que ${leader} coloca no saque — a bola quica pra esquerda e foge pra direita.`,
  },
  {
    key: 'comemoracao-antes-da-hora',
    category: 'ZICA CONFIRMADA',
    emoji: '🙈',
    tone: 'roast',
    headline: 'Secou cedo demais',
    buildText: ({ deuceScore }) =>
      `Lição diária da mesa: nunca comemore com ${deuceScore}×3 achando que o set acabou — o vira-vira tá sempre espreitando.`,
  },
  {
    key: 'ranking-no-grupo',
    category: 'RESENHA DIGITAL',
    emoji: '💬',
    tone: 'news',
    headline: 'Print guardado',
    focusRole: 'mostActive',
    buildText: ({ mostActive }) =>
      `Plantão da firma: ${mostActive} já tirou print da tabela hoje só para jogar na cara do grupo mais tarde.`,
  },
  {
    key: 'tenis-liso',
    category: 'EQUIPAMENTO',
    emoji: '👟',
    tone: 'roast',
    headline: 'Sem aderência',
    buildText: () =>
      'Previsão do dia: quando o placar aperta, todo mundo olha pra sola do tênis reclamando que o piso está escorregadio.',
  },
  {
    key: 'fila-da-mesa',
    category: 'CONCORRÊNCIA',
    emoji: '🛎️',
    tone: 'news',
    headline: 'Mesa disputada',
    buildText: () =>
      'Quem ganha fica na mesa! A fila tá grande hoje e ninguém quer ceder a raquete antes de pelo menos dois sets seguidos.',
  },
  {
    key: 'lob-humilhante',
    category: 'HUMILHAÇÃO SUTIL',
    emoji: '🎈',
    tone: 'rivalry',
    headline: 'Balãozinho mortal',
    buildText: () =>
      'Poucas coisas mexem tanto com o psicológico quanto dar três cortadas seguidas e o adversário devolver rindo de balãozinho.',
  },
  {
    key: 'aquele-saque-rapido',
    category: 'ALÔ JUIZ',
    emoji: '⚡',
    tone: 'rivalry',
    headline: 'Nem olhei!',
    buildText: () =>
      'Polêmica eterna do saque relâmpago: "Você sacou enquanto eu ainda estava amarrando o tênis, esse ponto não vale!"',
  },
  {
    key: 'ritual-da-toalha',
    category: 'ESTILO PRO',
    emoji: '🥋',
    tone: 'streak',
    headline: 'Catimba profissional',
    focusRole: 'playerB',
    buildText: ({ playerB }) =>
      `Catimba nível circuito mundial: ${playerB} dá aquela respirada lenta no 5×5 só para esfriar a mão quente do rival.`,
  },
  {
    key: 'troca-de-lado-tatica',
    category: 'SUPERSTIÇÃO',
    emoji: '🔀',
    tone: 'news',
    headline: 'Lado abençoado',
    buildText: () =>
      'Superstição confirmada na sala: perdeu duas seguidas? Tem que inverter de lado da mesa na hora pra mudar a maré.',
  },
  {
    key: 'bola-debaixo-do-armario',
    category: 'EXPEDIÇÃO',
    emoji: '🔦',
    tone: 'roast',
    headline: 'Missão resgate',
    buildText: () =>
      'Intervalo técnico obrigatório: três pessoas abaixadas com lanterna tentando resgatar a última bolinha boa debaixo do armário.',
  },
]);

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

function buildResenhaFacts({
  settings,
  players = [],
  standings = [],
  friendlyNames,
  seed = 0,
  prefix = 'resenha',
}) {
  const { winPoints, lossPoints, overtimeLossPoints } = getMatchPointBreakdown(settings);
  const target = Number(settings?.pointsToWin ?? 7);
  const deuceScore = target - 1;

  const active = players.filter((p) => p.active);
  const nameOf = (id, fallback) =>
    (id && (friendlyNames.get(id) || getShortName(players.find((p) => p.id === id)?.name))) ||
    fallback;

  const leaderRow = standings.find((s) => s.played > 0) || standings[0];
  const mostActiveRow = [...standings].sort((a, b) => b.played - a.played)[0];
  const pool = active.length > 0 ? active : players;
  const idxA = pool.length > 0 ? Math.abs(seed) % pool.length : 0;
  const idxB = pool.length > 1 ? (idxA + 1) % pool.length : 0;
  const pA = pool[idxA];
  const pB = pool[idxB];

  const ctx = {
    target,
    deuceScore,
    winPoints,
    lossPoints,
    deuceLossPoints: overtimeLossPoints,
    playerA: nameOf(pA?.id, 'A galera'),
    playerB: nameOf(pB?.id, 'um desafiante'),
    leader: nameOf(leaderRow?.playerId, nameOf(pA?.id, 'o líder')),
    mostActive: nameOf(mostActiveRow?.playerId, nameOf(pB?.id, 'um viciado na mesa')),
  };

  const count = RESENHA_PACK.length;
  const start = count > 0 ? Math.abs(seed) % count : 0;
  const rotated = [...RESENHA_PACK.slice(start), ...RESENHA_PACK.slice(0, start)];

  const roleFocus = (role) => {
    if (role === 'leader') return leaderRow?.playerId ?? pA?.id ?? null;
    if (role === 'mostActive') return mostActiveRow?.playerId ?? pB?.id ?? null;
    if (role === 'playerA') return pA?.id ?? null;
    if (role === 'playerB') return pB?.id ?? null;
    return null;
  };

  return rotated.map((entry, idx) => ({
    id: `${prefix}-${entry.key}`,
    category: entry.category,
    emoji: entry.emoji,
    tone: entry.tone,
    headline: entry.headline,
    text: entry.buildText(ctx),
    focusPlayerId: roleFocus(entry.focusRole),
    priority: 69 - idx * 0.5,
    isResenha: true,
  }));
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
export function generateChampionshipFacts(state, periodBounds = null) {
  const settings = state?.settings || DEFAULT_SETTINGS;
  const players = Array.isArray(state?.players) ? state.players : [];
  const matches = Array.isArray(state?.matches) ? state.matches : [];
  const standings = Array.isArray(state?.standings) ? state.standings : [];
  const isFiltered = Boolean(periodBounds && periodBounds.period !== 'global');
  const periodLabel = periodBounds?.label || '';

  const activePlayers = players.filter((p) => p.active);
  const playersById = new Map(players.map((p) => [p.id, p]));
  const friendlyNames = buildFriendlyNamesMap(players);
  const allChallenges = Array.isArray(state?.challenges) ? state.challenges : [];
  const openChallenges = allChallenges.filter((c) => c.status === 'open');
  const declinedChallenges = allChallenges.filter((c) => c.status === 'declined');

  const challengeFacts = openChallenges.slice(0, 3).map((ch, idx) => {
    const c1 = friendlyNames.get(ch.challengerId) || getShortName(ch.challengerName);
    const c2 = friendlyNames.get(ch.challengedId) || getShortName(ch.challengedName);
    const isAccepted = ch.acceptanceStatus === 'accepted';
    return {
      id: `challenge-open-${ch.id}-${isAccepted ? 'acc' : 'pend'}`,
      category: isAccepted ? 'DESAFIO ACEITO' : 'DESAFIO LANÇADO',
      emoji: isAccepted ? '🔥' : '⚔️',
      tone: 'rivalry',
      headline: isAccepted ? `${c1} × ${c2} (+5 / -1 pt)` : `${c1} × ${c2}`,
      text: isAccepted
        ? ch.message
          ? `Confronto confirmado! ${c1} × ${c2} valendo +5 pts / -1 pt: "${ch.message}"`
          : `Confronto confirmado! ${c1} × ${c2} vai valer +5 pts na vitória e -1 pt na derrota.`
        : ch.message
          ? `${c1} desafiou ${c2} (aguardando aceitar): "${ch.message}"`
          : `${c1} desafiou ${c2} para um X1 valendo +5 / -1 pt! Será que ${c2} aceita?`,
      focusPlayerId: ch.challengedId,
      priority: (isAccepted ? 108 : 105) - idx,
    };
  });

  if (declinedChallenges[0]) {
    const ch = declinedChallenges[0];
    const c1 = friendlyNames.get(ch.challengerId) || getShortName(ch.challengerName);
    const c2 = friendlyNames.get(ch.challengedId) || getShortName(ch.challengedName);
    challengeFacts.push({
      id: `challenge-declined-${ch.id}`,
      category: 'DESAFIO NEGADO',
      emoji: '🙅',
      tone: 'roast',
      headline: `${c2} recusou ${c1}`,
      text: `${c2} negou o desafio de ${c1} (+5 / -1 pt). Estratégia ou correu da raquete?`,
      focusPlayerId: ch.challengedId,
      priority: 84,
    });
  }

  if (matches.length === 0) {
    if (isFiltered) {
      return [
        ...challengeFacts.map((item) => ({ ...item, priority: 125 })),
        {
          id: `period-empty-${periodBounds.period}-${periodBounds.offset}`,
          category: periodBounds.period === 'day' ? 'SEM JOGOS NO DIA' : periodBounds.period === 'week' ? 'SEM JOGOS NA SEMANA' : 'SEM JOGOS NO MÊS',
          emoji: '📅',
          tone: 'news',
          headline: periodLabel,
          text: `Nenhuma partida de X1 registrada em ${periodLabel}.`,
          focusPlayerId: null,
          priority: 120,
        },
      ];
    }
    const target = settings.pointsToWin || 7;
    const starterFacts = [
      ...challengeFacts.map((item) => ({ ...item, priority: 125 })),
      {
        id: 'starter-ready',
        category: 'MESA PRONTA',
        emoji: '🏓',
        tone: 'news',
        headline: 'Mesa liberada!',
        text: `${activePlayers.length} jogadores inscritos e 0 desculpas registradas até agora.`,
        focusPlayerId: activePlayers[0]?.id ?? null,
        priority: 120,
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
        text: 'Placares gigantes tipo 15×13 ficam eternizados aqui nos flash cards e rendem +2 pts ao derrotado.',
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
    const resenhas = buildResenhaFacts({
      settings,
      players,
      standings,
      friendlyNames,
      seed: activePlayers.length,
      prefix: 'resenha-s0',
    });
    return [...starterFacts, ...resenhas];
  }

  const facts = [...challengeFacts];
  const chronological = sortByTimestampAndId(matches, (m) => m.playedAt, false);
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

  // 1b. "7×1" (almost shutout - 1 point scored!)
  const sevenOnes = resolvedList.filter((item) => item.wScore === settings.pointsToWin && item.lScore === 1);
  if (sevenOnes[0]) {
    const s = sevenOnes[0];
    facts.push({
      id: `seven-one-${s.match.id}`,
      category: 'GOL DE HONRA',
      emoji: '🇩🇪',
      tone: 'roast',
      headline: `${s.wScore}×1 na mesa`,
      text: `Quase pneu! Em ${s.date}, ${s.loser} fez o ponto de honra no ${s.wScore}×1 contra ${s.winner}.`,
      focusPlayerId: s.loserId,
      priority: 91,
    });
  }

  // 1c. Factory of shutouts (winner applying >= 2 shutouts)
  const shutoutWinsByPlayer = new Map();
  for (const s of shutouts) {
    shutoutWinsByPlayer.set(s.winnerId, (shutoutWinsByPlayer.get(s.winnerId) || 0) + 1);
  }
  for (const [playerId, count] of shutoutWinsByPlayer.entries()) {
    if (count >= 2) {
      const name = friendlyNames.get(playerId) || 'Jogador';
      facts.push({
        id: `shutout-maker-${playerId}`,
        category: 'FÁBRICA DE PNEUS',
        emoji: '🏭',
        tone: 'streak',
        headline: `${count}× aplicou ${settings.pointsToWin}×0`,
        text: `Passando o rolo! ${name} já distribuiu ${count} jogos zerados nos adversários.`,
        focusPlayerId: playerId,
        priority: 91,
      });
    }
  }

  // 2. Highest-scoring / Longest marathon match ("A maior partida foi de ...")
  let biggestMatch = null;
  for (const item of resolvedList) {
    if (
      !biggestMatch ||
      item.totalScore > biggestMatch.totalScore ||
      (item.totalScore === biggestMatch.totalScore && item.wScore > biggestMatch.wScore)
    ) {
      biggestMatch = item;
    }
  }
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
  if (isFiltered) {
    const periodTag =
      periodBounds.period === 'day'
        ? 'RESUMO DO DIA'
        : periodBounds.period === 'week'
          ? 'RESUMO DA SEMANA'
          : 'RESUMO DO MÊS';
    const topOfPeriod = withGames[0];
    const topName = topOfPeriod ? friendlyNames.get(topOfPeriod.playerId) || topOfPeriod.name : '';
    facts.push({
      id: `period-summary-${periodBounds.period}-${periodBounds.offset}-${matches.length}`,
      category: periodTag,
      emoji: '📅',
      tone: 'news',
      headline: `${periodLabel} • ${matches.length} jogo${matches.length > 1 ? 's' : ''}`,
      text: topOfPeriod
        ? `Em ${periodLabel}: ${matches.length} partida(s), ${totalPoints} pontos e liderança de ${topName} (${topOfPeriod.championshipPoints} pts).`
        : `Em ${periodLabel}: ${matches.length} partida(s) e ${totalPoints} pontos somados.`,
      focusPlayerId: topOfPeriod?.playerId ?? null,
      priority: 102,
    });
  } else if (matches.length >= 2) {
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

  // 7. Extra dynamic resenha situations from championship history
  const deuceScoreLabel = `${(settings.pointsToWin || 7) - 1}×${(settings.pointsToWin || 7) - 1}+`;
  const deuceBattlesByPlayer = new Map();
  for (const item of resolvedList) {
    if (isDeuceMatch(item.wScore, item.lScore, settings)) {
      deuceBattlesByPlayer.set(item.winnerId, (deuceBattlesByPlayer.get(item.winnerId) || 0) + 1);
      deuceBattlesByPlayer.set(item.loserId, (deuceBattlesByPlayer.get(item.loserId) || 0) + 1);
    }
  }
  const [ironPlayerEntry] = [...deuceBattlesByPlayer.entries()].sort((a, b) => b[1] - a[1]);
  if (ironPlayerEntry && ironPlayerEntry[1] >= 2) {
    const [pId, cnt] = ironPlayerEntry;
    const name = friendlyNames.get(pId) || 'Jogador';
    facts.push({
      id: `deuce-king-${pId}`,
      category: 'CORAÇÃO DE AÇO',
      emoji: '🫀',
      tone: 'epic',
      headline: `${cnt} batalhas no ${deuceScoreLabel}`,
      text: `Haja fôlego! ${name} já encarou ${cnt} decisões no ${deuceScoreLabel} — nunca entrega fácil!`,
      focusPlayerId: pId,
      priority: 84,
    });
  }

  // Same-day revenge split
  const dayPairs = new Map();
  for (const item of chronological.map((m) => ({ match: m, ...resolveMatchParticipants(m, playersById, friendlyNames) }))) {
    const low = Math.min(item.winnerId, item.loserId);
    const high = Math.max(item.winnerId, item.loserId);
    const dayKey = `${item.date}|${low}:${high}`;
    if (!dayPairs.has(dayKey)) {
      dayPairs.set(dayKey, { date: item.date, low, high, winners: new Set() });
    }
    dayPairs.get(dayKey).winners.add(item.winnerId);
  }
  const splitSameDay = [...dayPairs.values()].find((d) => d.winners.size === 2);
  if (splitSameDay) {
    const n1 = friendlyNames.get(splitSameDay.low) || 'Jogador 1';
    const n2 = friendlyNames.get(splitSameDay.high) || 'Jogador 2';
    facts.push({
      id: `same-day-split-${splitSameDay.date}-${splitSameDay.low}`,
      category: 'TROCO NA HORA',
      emoji: '🔁',
      tone: 'rivalry',
      headline: `Dividido em ${splitSameDay.date}`,
      text: `Ninguém saiu por baixo! Em ${splitSameDay.date}, ${n1} e ${n2} venceram uma partida pra cada lado.`,
      focusPlayerId: splitSameDay.low,
      priority: 85,
    });
  }

  // Close title race (#1 vs #2 separated by <= 3 pts)
  if (withGames.length >= 2 && matches.length >= 3) {
    const first = withGames[0];
    const second = withGames[1];
    if (first.championshipPoints - second.championshipPoints <= 3) {
      facts.push({
        id: `tight-top-${first.playerId}-${second.playerId}`,
        category: 'BRIGA NO TOPO',
        emoji: '🏎️',
        tone: 'rivalry',
        headline: 'Colados na ponta!',
        text: `Disputa ponto a ponto: ${friendlyNames.get(first.playerId)} (${first.championshipPoints} pts) e ${friendlyNames.get(second.playerId)} (${second.championshipPoints} pts) lideram colados!`,
        focusPlayerId: second.playerId,
        priority: 86,
      });
    }
  }

  // Best defense (lowest avg conceded among >= 3 matches)
  const [wallPlayer] = [...withGames]
    .filter((s) => s.played >= 3)
    .map((s) => ({ ...s, avgConceded: s.pointsAgainst / s.played }))
    .sort((a, b) => a.avgConceded - b.avgConceded);
  if (wallPlayer) {
    const name = friendlyNames.get(wallPlayer.playerId) || wallPlayer.name;
    facts.push({
      id: `wall-${wallPlayer.playerId}`,
      category: 'PAREDÃO DA MESA',
      emoji: '🧱',
      tone: 'stats',
      headline: `${wallPlayer.avgConceded.toFixed(1)} pts sofridos/jogo`,
      text: `Parede na recepção! ${name} sofre em média apenas ${wallPlayer.avgConceded.toFixed(1)} pontos por partida.`,
      focusPlayerId: wallPlayer.playerId,
      priority: 74,
    });
  }

  // Player hunting first win
  const [winless] = [...withGames].filter((s) => s.played >= 2 && s.wins === 0).sort((a, b) => b.played - a.played);
  if (winless) {
    const name = friendlyNames.get(winless.playerId) || winless.name;
    facts.push({
      id: `hunting-win-${winless.playerId}`,
      category: 'ESQUENTANDO A RAQUETE',
      emoji: '💪',
      tone: 'news',
      headline: `${winless.played} jogos na luta`,
      text: `A primeira vitória tá amadurecendo! ${name} já somou pontos jogando ${winless.played}x e segue na caça.`,
      focusPlayerId: winless.playerId,
      priority: 73,
    });
  }

  // Missing active player when league is rolling
  const playedIds = new Set(withGames.map((s) => s.playerId));
  const [absentPlayer] = activePlayers.filter((p) => !playedIds.has(p.id));
  if (absentPlayer && matches.length >= 4) {
    const name = friendlyNames.get(absentPlayer.id) || absentPlayer.name;
    facts.push({
      id: `absent-${absentPlayer.id}`,
      category: 'CADÊ VOCÊ?',
      emoji: '🕵️',
      tone: 'roast',
      headline: 'Raquete esperando',
      text: `Procura-se na mesa: ${name} ainda não estreou no placar. Tá escondendo o jogo?`,
      focusPlayerId: absentPlayer.id,
      priority: 71,
    });
  }

  // Hot bet challenge
  const [hotBetChallenge] = [...openChallenges]
    .filter((c) => (c.betsCount1 || 0) + (c.betsCount2 || 0) >= 2)
    .sort((a, b) => (b.betsCount1 + b.betsCount2) - (a.betsCount1 + a.betsCount2));
  if (hotBetChallenge) {
    const totalBets = (hotBetChallenge.betsCount1 || 0) + (hotBetChallenge.betsCount2 || 0);
    facts.push({
      id: `hot-bet-${hotBetChallenge.id}`,
      category: 'BOLÃO FERVENDO',
      emoji: '🎯',
      tone: 'rivalry',
      headline: `${totalBets} palpites na mesa`,
      text: `Pressão da torcida! Já são ${totalBets} palpites da galera em ${friendlyNames.get(hotBetChallenge.challengerId) || 'Desafiante'} × ${friendlyNames.get(hotBetChallenge.challengedId) || 'Desafiado'}.`,
      focusPlayerId: hotBetChallenge.challengedId,
      priority: 93,
    });
  }

  // 8. Append full 32-item resenha pack deterministically rotated by league activity
  const resenhas = buildResenhaFacts({
    settings,
    players,
    standings,
    friendlyNames,
    seed: matches.length * 7 + openChallenges.length * 3,
    prefix: 'resenha-x1',
  });
  facts.push(...resenhas);

  const ranked = facts.sort((a, b) => b.priority - a.priority);
  return interleaveByCategory(ranked);
}

/**
 * Build dynamic humorous facts and broadcast headlines for Doubles mode.
 */
export function generateDoublesFacts(state, periodBounds = null) {
  const settings = state?.settings || DEFAULT_SETTINGS;
  const players = Array.isArray(state?.players) ? state.players : [];
  const doublesMatches = Array.isArray(state?.doublesMatches) ? state.doublesMatches : [];
  const doublesTeams = Array.isArray(state?.doublesTeams) ? state.doublesTeams : [];
  const doublesStandings = Array.isArray(state?.doublesStandings) ? state.doublesStandings : [];
  const isFiltered = Boolean(periodBounds && periodBounds.period !== 'global');
  const periodLabel = periodBounds?.label || '';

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
    if (isFiltered) {
      return [
        {
          id: `d-period-empty-${periodBounds.period}-${periodBounds.offset}`,
          category: periodBounds.period === 'day' ? 'DUPLAS NO DIA' : periodBounds.period === 'week' ? 'DUPLAS NA SEMANA' : 'DUPLAS NO MÊS',
          emoji: '📅',
          tone: 'news',
          headline: periodLabel,
          text: `Nenhuma partida de duplas registrada em ${periodLabel}.`,
          focusPlayerId: null,
          priority: 120,
        },
      ];
    }
    const starterDoubles = [
      {
        id: 'doubles-starter-ready',
        category: 'MODO DUPLA',
        emoji: '👥',
        tone: 'news',
        headline: 'Duplas na hora!',
        text: 'Chegou na mesa? Monte as duplas por ordem de chegada e acompanhe a química.',
        focusPlayerId: null,
        priority: 120,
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
    const resenhas = buildResenhaFacts({
      settings,
      players,
      standings: doublesStandings,
      friendlyNames,
      seed: players.length * 3,
      prefix: 'resenha-d0',
    });
    return [...starterDoubles, ...resenhas];
  }

  const facts = [];
  if (isFiltered) {
    const dTag =
      periodBounds.period === 'day'
        ? 'DUPLAS NO DIA'
        : periodBounds.period === 'week'
          ? 'DUPLAS NA SEMANA'
          : 'DUPLAS NO MÊS';
    const dLeader = doublesStandings.find((s) => s.played > 0);
    const dLeaderName = dLeader ? friendlyNames.get(dLeader.playerId) || dLeader.name : '';
    facts.push({
      id: `d-period-summary-${periodBounds.period}-${periodBounds.offset}-${doublesMatches.length}`,
      category: dTag,
      emoji: '📅',
      tone: 'news',
      headline: `${periodLabel} • ${doublesMatches.length} jogo${doublesMatches.length > 1 ? 's' : ''}`,
      text: dLeader
        ? `Em ${periodLabel}: ${doublesMatches.length} jogo(s) em dupla e ${dLeaderName} no topo (${dLeader.championshipPoints} pts).`
        : `Em ${periodLabel}: ${doublesMatches.length} jogo(s) em dupla registrados.`,
      focusPlayerId: dLeader?.playerId ?? null,
      priority: 102,
    });
  }
  const sortedRecent = sortByTimestampAndId(doublesMatches, (m) => m.playedAt, true);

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

  // 6. Coringa & Parceria fixa nas duplas + Pack de resenha
  const [joker] = [...doublesStandings]
    .filter((s) => (s.partnerCount || 0) >= 3)
    .sort((a, b) => b.partnerCount - a.partnerCount);
  if (joker) {
    const name = friendlyNames.get(joker.playerId) || joker.name;
    facts.push({
      id: `d-joker-${joker.playerId}`,
      category: 'CORINGA DAS DUPLAS',
      emoji: '🃏',
      tone: 'stats',
      headline: `${joker.partnerCount} parceiros diferentes`,
      text: `${name} já jogou com ${joker.partnerCount} parceiros diferentes — se adapta com todo mundo!`,
      focusPlayerId: joker.playerId,
      priority: 87,
    });
  }

  const [mostPlayedTeam] = [...doublesTeams].filter((t) => t.played >= 3).sort((a, b) => b.played - a.played);
  if (mostPlayedTeam) {
    facts.push({
      id: `d-marathon-${mostPlayedTeam.teamKey}`,
      category: 'DUPLA DE FERRO',
      emoji: '🛡️',
      tone: 'stats',
      headline: `${mostPlayedTeam.played} jogos juntos`,
      text: `Parceria frequente! ${teamLabel(mostPlayedTeam.player1Id, mostPlayedTeam.player2Id)} já jogaram ${mostPlayedTeam.played} partidas juntos (${mostPlayedTeam.wins}V - ${mostPlayedTeam.losses}D).`,
      focusTeamKey: mostPlayedTeam.teamKey,
      priority: 86,
    });
  }

  const doublesResenhas = buildResenhaFacts({
    settings,
    players,
    standings: doublesStandings,
    friendlyNames,
    seed: doublesMatches.length * 7 + doublesTeams.length,
    prefix: 'resenha-d',
  });
  facts.push(...doublesResenhas);

  return interleaveByCategory(facts.sort((a, b) => b.priority - a.priority));
}

/**
 * Compact headline list formatted for the continuous horizontal marquee ticker.
 * Anchors top real highlights and gradually rotates the remaining pack window via `offset`.
 */
export function buildMarqueeHeadlines(facts = [], { maxItems = 8, offset = 0 } = {}) {
  if (facts.length <= maxItems) {
    return facts.map((fact) => ({
      id: fact.id,
      emoji: fact.emoji,
      text: fact.text,
      focusPlayerId: fact.focusPlayerId,
      focusTeamKey: fact.focusTeamKey,
    }));
  }

  const anchorCount = Math.min(2, maxItems);
  const anchors = facts.slice(0, anchorCount);
  const rotatingPool = facts.slice(anchorCount);
  const sliceNeed = maxItems - anchorCount;
  const start = rotatingPool.length > 0 ? Math.abs(offset) % rotatingPool.length : 0;

  const picked = [];
  for (let i = 0; i < Math.min(sliceNeed, rotatingPool.length); i += 1) {
    picked.push(rotatingPool[(start + i) % rotatingPool.length]);
  }

  return [...anchors, ...picked].map((fact) => ({
    id: fact.id,
    emoji: fact.emoji,
    text: fact.text,
    focusPlayerId: fact.focusPlayerId,
    focusTeamKey: fact.focusTeamKey,
  }));
}
