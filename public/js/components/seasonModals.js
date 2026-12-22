import { compareNamesPt } from '../domain.js';
import { escapeHtml, formatDiff, getShortName, renderAvatar } from '../format.js';
import {
  buildEditionSuperlatives,
  buildPlayerRetrospective,
  formatHourRange,
} from '../retrospective.js';
import { createModalHost } from './modalHost.js';

export function resolveSeasonTop3(state) {
  const playersById = new Map((state?.players || []).map((p) => [p.id, p]));
  const rawTop =
    Array.isArray(state?.season?.top3) && state.season.top3.length > 0
      ? state.season.top3
      : (state?.standings || []).filter((s) => s.played > 0).slice(0, 3);

  return rawTop.slice(0, 3).map((entry, idx) => {
    const player = playersById.get(entry.playerId);
    return {
      rank: entry.rank ?? idx + 1,
      playerId: entry.playerId,
      name: entry.name || player?.name || 'Jogador',
      color: entry.color || player?.color || '#0f4c81',
      photoUrl: player?.photoUrl || entry.photoUrl || '',
      championshipPoints: entry.championshipPoints ?? 0,
      wins: entry.wins ?? 0,
      losses: entry.losses ?? 0,
      played: entry.played ?? 0,
      winRate: entry.winRate ?? 0,
      pointDiff: entry.pointDiff ?? 0,
    };
  });
}

export function formatCountdownLabel(reopensAtIso) {
  if (!reopensAtIso) return 'Retorno em breve';
  const target = Date.parse(reopensAtIso);
  if (Number.isNaN(target)) return 'Retorno em 04/01';
  const diffMs = target - Date.now();
  if (diffMs <= 0) return 'Retorno hoje!';
  const days = Math.ceil(diffMs / 86400000);
  if (days <= 1) return 'Volta amanhã • 04/01';
  return `Faltam ${days} dias • Volta em 04/01`;
}

/**
 * Celebratory popup shown once per user on first visit/login when the season closes with Top 3.
 */
export function openTop3WinnerModal({
  modalRoot,
  state,
  currentUser = null,
  onOpenRetrospective,
  onOpenPlayerHistory,
  onClose,
}) {
  const top3 = resolveSeasonTop3(state);
  const seasonLabel = state?.season?.currentEditionLabel || '1ª Edição';
  const countdownText = formatCountdownLabel(state?.season?.reopensAt);

  // Order podium slots visually: 2nd (left), 1st (center elevated), 3rd (right)
  const podiumOrder = [
    top3.find((p) => p.rank === 2) || top3[1] || null,
    top3.find((p) => p.rank === 1) || top3[0] || null,
    top3.find((p) => p.rank === 3) || top3[2] || null,
  ].filter(Boolean);

  const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
  const roleTitles = { 1: 'Campeão', 2: 'Vice', 3: '3º Lugar' };

  const myStanding =
    currentUser?.linkedPlayerId &&
    (state?.standings || []).find((s) => s.playerId === Number(currentUser.linkedPlayerId));

  const myLineHtml = myStanding
    ? myStanding.played > 0
      ? `
        <div class="top3-my-badge">
          Você terminou em <strong>${myStanding.rank}º lugar</strong> (${myStanding.championshipPoints} pts • ${myStanding.wins}V - ${myStanding.losses}D)
        </div>
      `
      : `
        <div class="top3-my-badge">
          Seu perfil está pronto — entre em quadra na volta em <strong>04/01/2027</strong>!
        </div>
      `
    : '';

  const podiumHtml =
    podiumOrder.length === 0
      ? `<div class="empty-state"><strong>Edição encerrada</strong>Nenhuma partida registrada nesta edição.</div>`
      : `
        <div class="top3-podium-stage">
          ${podiumOrder
            .map((p) => {
              const rank = p.rank;
              const isChamp = rank === 1;
              return `
                <button
                  type="button"
                  class="top3-podium-col rank-${rank} ${isChamp ? 'is-champion' : ''}"
                  data-top3-player="${p.playerId}"
                  title="Ver perfil e jogos de ${escapeHtml(p.name)}"
                >
                  <div class="top3-medal-tag" aria-hidden="true">${medals[rank] || '🏅'}</div>
                  <div class="top3-avatar-frame rank-${rank}">
                    ${renderAvatar(p, isChamp ? 'avatar-xl' : 'avatar-lg')}
                  </div>
                  <div class="top3-pedestal-name">${escapeHtml(getShortName(p.name))}</div>
                  <div class="top3-pedestal-role">${escapeHtml(roleTitles[rank] || `${rank}º`)}</div>
                  <div class="top3-pedestal-pts tabular">${p.championshipPoints} pts</div>
                  <div class="top3-pedestal-sub tabular">${p.wins}V-${p.losses}D • ${p.winRate}%</div>
                </button>
              `;
            })
            .join('')}
        </div>
      `;

  const { close } = createModalHost(
    modalRoot,
    `🏆 Pódio Oficial • ${seasonLabel}`,
    `
      <div class="top3-popup-hero">
        <div class="top3-popup-eyebrow">❄️ Temporada Encerrada • Recesso</div>
        <h3 class="top3-popup-heading">Os 3 Gigantes da Edição</h3>
        <p class="top3-popup-copy">
          Ranking congelado para celebrar os campeões. Tudo retorna com o placar zerado em <strong>04/01/2027</strong> (${escapeHtml(countdownText)})!
        </p>
      </div>

      ${podiumHtml}
      ${myLineHtml}

      <div class="modal-actions">
        <button type="button" id="top3-open-retro-btn" class="btn btn-accent">
          ✨ Ver Retrospectiva
        </button>
        <button type="button" id="top3-close-btn" class="btn btn-primary">
          Continuar para Home
        </button>
      </div>
    `,
    { onClose },
  );

  modalRoot.querySelector('#top3-close-btn')?.addEventListener('click', close);
  modalRoot.querySelector('#top3-open-retro-btn')?.addEventListener('click', () => {
    const targetPlayerId =
      (currentUser?.linkedPlayerId ? Number(currentUser.linkedPlayerId) : null) ||
      top3[0]?.playerId ||
      null;
    close();
    onOpenRetrospective?.(targetPlayerId);
  });

  modalRoot.querySelectorAll('[data-top3-player]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = Number(btn.dataset.top3Player);
      close();
      onOpenPlayerHistory?.(pid);
    });
  });
}

/**
 * Rich, creative "PingPong Wrapped" Retrospective modal for a single player & collective highlights.
 */
export function openRetrospectiveModal({
  modalRoot,
  state,
  currentUser = null,
  initialPlayerId = null,
  editionLabel = '',
  onOpenPlayerHistory,
  onClose,
}) {
  const players = [...(state?.players || [])].sort((a, b) => {
    const diffPlayed = (b.played ?? 0) - (a.played ?? 0);
    if (diffPlayed !== 0) return diffPlayed;
    return compareNamesPt(a.name, b.name);
  });

  const standings = state?.standings || [];
  const preferredId =
    Number(initialPlayerId) ||
    (currentUser?.linkedPlayerId ? Number(currentUser.linkedPlayerId) : null) ||
    standings[0]?.playerId ||
    players[0]?.id ||
    null;

  let selectedPlayerId = players.some((p) => p.id === preferredId) ? preferredId : players[0]?.id;
  let activeTab = 'player'; // 'player' | 'awards'

  const label = editionLabel || state?.season?.currentEditionLabel || '1ª Edição';

  const renderRivalMini = (tag, emptyText, entry, toneClass) => {
    if (!entry?.opponent) {
      return `
        <div class="retro-mini-card ${toneClass} is-empty">
          <div class="retro-mini-tag">${escapeHtml(tag)}</div>
          <div class="retro-mini-empty">${escapeHtml(emptyText)}</div>
        </div>
      `;
    }
    return `
      <button
        type="button"
        class="retro-mini-card ${toneClass}"
        data-retro-player-jump="${entry.opponentId}"
        title="Abrir perfil de ${escapeHtml(entry.opponent.name)}"
      >
        <div class="retro-mini-tag">${escapeHtml(tag)}</div>
        <div class="retro-mini-person">
          ${renderAvatar(entry.opponent, 'avatar-md')}
          <div class="retro-mini-meta">
            <strong>${escapeHtml(getShortName(entry.opponent.name))}</strong>
            <span class="tabular">${entry.wins}V - ${entry.losses}D (${entry.games} jogo${entry.games === 1 ? '' : 's'})</span>
          </div>
        </div>
      </button>
    `;
  };

  const renderPlayerBody = () => {
    if (!selectedPlayerId) {
      return `<div class="empty-state"><strong>Nenhum jogador encontrado</strong></div>`;
    }
    const retro = buildPlayerRetrospective(state, selectedPlayerId);
    if (!retro) {
      return `<div class="empty-state"><strong>Sem dados para este jogador</strong></div>`;
    }

    const { player, persona, summary, rivalries, doubles, timing, highlights } = retro;

    const hourBarsHtml =
      timing.hours.length === 0
        ? `<div class="retro-empty-note">Sem horários registrados nesta edição.</div>`
        : (() => {
            const maxGames = Math.max(1, ...timing.hours.map((h) => h.games));
            return `
              <div class="retro-hour-bars" aria-label="Distribuição de jogos por hora">
                ${timing.hours
                  .map((h) => {
                    const pct = Math.max(18, Math.round((h.games / maxGames) * 100));
                    const isPeak = timing.busiestHour && h.hour === timing.busiestHour.hour;
                    const isBest = timing.bestWinRateHour && h.hour === timing.bestWinRateHour.hour;
                    return `
                      <div class="retro-hour-col ${isPeak ? 'is-peak' : ''} ${isBest ? 'is-best' : ''}" title="${formatHourRange(h.hour)}: ${h.games} jogo(s), ${h.winRate}% vitórias">
                        <span class="retro-hour-val tabular">${h.games}</span>
                        <div class="retro-hour-track">
                          <div class="retro-hour-fill" style="height:${pct}%"></div>
                        </div>
                        <span class="retro-hour-lbl tabular">${String(h.hour).padStart(2, '0')}h</span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `;
          })();

    const bestDoublesHtml = doubles.bestTeam
      ? `
        <div class="retro-card">
          <div class="retro-card-head">
            <span>🤝 Sintonia em Dupla</span>
            <span class="retro-chip">${doubles.distinctPartners} parceiro${doubles.distinctPartners === 1 ? '' : 's'}</span>
          </div>
          <div class="retro-dupla-row">
            <div class="retro-dupla-pair">
              ${renderAvatar(player, 'avatar-md')}
              <span class="retro-amp">+</span>
              ${renderAvatar(doubles.bestTeam.partner, 'avatar-md')}
            </div>
            <div class="retro-dupla-info">
              <div class="retro-dupla-title">
                Melhor dupla: <strong>${escapeHtml(doubles.bestTeam.customName || getShortName(doubles.bestTeam.partner.name))}</strong>
              </div>
              <div class="retro-dupla-sub tabular">
                ${doubles.bestTeam.wins}V - ${doubles.bestTeam.losses}D (${doubles.bestTeam.winRate}% vitórias) • ${escapeHtml(doubles.bestTeam.chemistry?.emoji || '🤝')} ${escapeHtml(doubles.bestTeam.chemistry?.label || 'Parceria')}
              </div>
              ${
                doubles.mostPlayedTeam && doubles.mostPlayedTeam.teamKey !== doubles.bestTeam.teamKey
                  ? `<div class="retro-dupla-extra">Mais jogada: com ${escapeHtml(getShortName(doubles.mostPlayedTeam.partner.name))} (${doubles.mostPlayedTeam.played} jogos)</div>`
                  : ''
              }
            </div>
          </div>
        </div>
      `
      : `
        <div class="retro-card is-muted">
          <div class="retro-card-head">
            <span>🤝 Sintonia em Dupla</span>
          </div>
          <p class="retro-empty-note">Não entrou em quadra no modo Duplas nesta edição — quem sabe na próxima em 04/01!</p>
        </div>
      `;

    const curiosities = [];
    if (highlights.bestWinStreak >= 2) {
      curiosities.push({
        icon: '🚀',
        label: 'Maior Embalo',
        value: `${highlights.bestWinStreak} vitória${highlights.bestWinStreak > 1 ? 's' : ''} seguida${highlights.bestWinStreak > 1 ? 's' : ''}`,
      });
    }
    if (highlights.closeGames > 0) {
      curiosities.push({
        icon: '🔥',
        label: 'Jogos Duros (6×6+)',
        value: `${highlights.closeGames} (${highlights.closeWins}V - ${highlights.closeLosses}D)`,
      });
    }
    if (highlights.biggestWin) {
      curiosities.push({
        icon: '💥',
        label: 'Maior Vitória',
        value: `${highlights.biggestWin.myScore} × ${highlights.biggestWin.oppScore} vs ${getShortName(highlights.biggestWin.opponent.name)}`,
      });
    }
    if (highlights.toughestLoss) {
      curiosities.push({
        icon: '🩹',
        label: 'Derrota Mais Dura',
        value: `${highlights.toughestLoss.myScore} × ${highlights.toughestLoss.oppScore} vs ${getShortName(highlights.toughestLoss.opponent.name)}`,
      });
    }
    if (highlights.shutoutsGiven > 0 || highlights.shutoutsSuffered > 0) {
      curiosities.push({
        icon: '🥖',
        label: 'Pneus (× 0)',
        value: `Aplicou ${highlights.shutoutsGiven} • Levou ${highlights.shutoutsSuffered}`,
      });
    }
    if (highlights.challengeWins + highlights.challengeLosses > 0) {
      curiosities.push({
        icon: '⚔️',
        label: 'Desafios (+5 / -1)',
        value: `${highlights.challengeWins}V - ${highlights.challengeLosses}D`,
      });
    }

    return `
      <div class="retro-picker-row">
        <div class="retro-chips-scroll" role="tablist" aria-label="Escolher jogador para retrospectiva">
          ${players
            .map((p) => {
              const isSelected = p.id === selectedPlayerId;
              const isMe = currentUser?.linkedPlayerId && Number(currentUser.linkedPlayerId) === p.id;
              return `
                <button
                  type="button"
                  role="tab"
                  aria-selected="${isSelected ? 'true' : 'false'}"
                  class="retro-player-pill ${isSelected ? 'is-active' : ''}"
                  data-retro-select="${p.id}"
                >
                  ${renderAvatar(p, 'avatar-xs')}
                  <span>${escapeHtml(getShortName(p.name))}${isMe ? ' (Você)' : ''}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="retro-hero-card">
        <div class="retro-hero-top">
          ${renderAvatar(player, 'avatar-xl')}
          <div class="retro-hero-identity">
            <div class="retro-persona-badge">${escapeHtml(persona.emoji)} ${escapeHtml(persona.title)}</div>
            <h3 class="retro-hero-name">${escapeHtml(player.name)}</h3>
            <p class="retro-hero-sub">${escapeHtml(persona.subtitle)}</p>
          </div>
        </div>
        <div class="retro-kpis-grid">
          <div class="retro-kpi">
            <strong class="tabular">${summary.rank ? `${summary.rank}º` : '—'}</strong>
            <span>Ranking X1</span>
          </div>
          <div class="retro-kpi">
            <strong class="tabular">${summary.championshipPoints} pts</strong>
            <span>${summary.wins}V - ${summary.losses}D (${summary.winRate}%)</span>
          </div>
          <div class="retro-kpi">
            <strong class="tabular">${summary.totalMatchesAllModes}</strong>
            <span>Jogos (${summary.played} X1 + ${summary.doublesPlayed} Dp)</span>
          </div>
          <div class="retro-kpi">
            <strong class="tabular">${summary.totalRallyPointsScored}</strong>
            <span>Pontos marcados • Saldo ${formatDiff(summary.pointDiff)}</span>
          </div>
        </div>
      </div>

      <div class="retro-section-title">⚔️ Rivalidades no X1 (${rivalries.uniqueOpponents} adversário${rivalries.uniqueOpponents === 1 ? '' : 's'})</div>
      <div class="retro-rivalries-grid">
        ${renderRivalMini('🔁 Quem mais enfrentou', 'Nenhum confronto X1 registrado', rivalries.mostPlayedOpponent, 'is-most')}
        ${renderRivalMini('😈 Para quem mais perdeu', 'Invicto ou sem derrotas no X1!', rivalries.nemesis, 'is-nemesis')}
        ${renderRivalMini('🎯 Maior Freguês', 'Ainda buscando a 1ª vitória no X1', rivalries.favoriteVictim, 'is-victim')}
      </div>

      ${bestDoublesHtml}

      <div class="retro-card">
        <div class="retro-card-head">
          <span>⏰ Relógio na Mesa</span>
          ${
            timing.favoritePeriodOfDay
              ? `<span class="retro-chip">${escapeHtml(timing.favoritePeriodOfDay.label)}</span>`
              : ''
          }
        </div>
        <div class="retro-timing-highlights">
          <div class="retro-timing-stat">
            <span>Horário favorito</span>
            <strong class="tabular">${
              timing.busiestHour
                ? `${formatHourRange(timing.busiestHour.hour)} (${timing.busiestHour.games} jogo${timing.busiestHour.games === 1 ? '' : 's'})`
                : '—'
            }</strong>
          </div>
          <div class="retro-timing-stat">
            <span>Melhor aproveitamento</span>
            <strong class="tabular">${
              timing.bestWinRateHour
                ? `${String(timing.bestWinRateHour.hour).padStart(2, '0')}h (${timing.bestWinRateHour.winRate}% vitórias)`
                : '—'
            }</strong>
          </div>
          <div class="retro-timing-stat">
            <span>Dia que mais jogou</span>
            <strong>${
              timing.busiestWeekday
                ? `${escapeHtml(timing.busiestWeekday.label)} (${timing.busiestWeekday.games})`
                : '—'
            }</strong>
          </div>
        </div>
        ${hourBarsHtml}
      </div>

      ${
        curiosities.length > 0
          ? `
            <div class="retro-card">
              <div class="retro-card-head">
                <span>🎬 Momentos da Temporada</span>
              </div>
              <div class="retro-curiosities-list">
                ${curiosities
                  .map(
                    (c) => `
                      <div class="retro-curiosity-row">
                        <span>${escapeHtml(c.icon)} ${escapeHtml(c.label)}</span>
                        <strong class="tabular">${escapeHtml(c.value)}</strong>
                      </div>
                    `,
                  )
                  .join('')}
              </div>
            </div>
          `
          : ''
      }

      ${
        onOpenPlayerHistory
          ? `<button type="button" id="retro-open-full-history" class="btn btn-secondary" style="width:100%;">Ver todos os placares de ${escapeHtml(getShortName(player.name))}</button>`
          : ''
      }
    `;
  };

  const renderAwardsBody = () => {
    const sup = buildEditionSuperlatives(state);
    const awards = [];

    if (sup.champion) {
      awards.push({
        icon: '👑',
        tag: 'Campeão da Edição',
        title: sup.champion.player.name,
        detail: `${sup.champion.championshipPoints} pts • ${sup.champion.wins}V - ${sup.champion.losses}D (${sup.champion.winRate}%)`,
        player: sup.champion.player,
      });
    }
    if (sup.bestDoubles) {
      awards.push({
        icon: '🤝',
        tag: 'Melhor Dupla',
        title:
          sup.bestDoubles.customName ||
          `${getShortName(sup.bestDoubles.player1Name)} & ${getShortName(sup.bestDoubles.player2Name)}`,
        detail: `${sup.bestDoubles.championshipPoints} pts • ${sup.bestDoubles.wins}V - ${sup.bestDoubles.losses}D (${sup.bestDoubles.winRate}%)`,
      });
    }
    if (sup.ironman) {
      awards.push({
        icon: '💪',
        tag: 'Viciado da Mesa',
        title: sup.ironman.player.name,
        detail: `${sup.ironman.totalGames} partidas somando Individual + Duplas`,
        player: sup.ironman.player,
      });
    }
    if (sup.topRivalry) {
      awards.push({
        icon: '❤️‍🔥',
        tag: 'Clássico da Edição',
        title: `${getShortName(sup.topRivalry.p1.name)} × ${getShortName(sup.topRivalry.p2.name)}`,
        detail: `${sup.topRivalry.games} confrontos X1 (${sup.topRivalry.wins1} × ${sup.topRivalry.wins2})`,
      });
    }
    if (sup.bestStreakAward) {
      awards.push({
        icon: '🔥',
        tag: 'Maior Sequência Invicta',
        title: sup.bestStreakAward.player.name,
        detail: `${sup.bestStreakAward.streak} vitórias seguidas no X1`,
        player: sup.bestStreakAward.player,
      });
    }
    if (sup.shutoutKing) {
      awards.push({
        icon: '🥖',
        tag: 'Rei dos Pneus (× 0)',
        title: sup.shutoutKing.player.name,
        detail: `Zerou o adversário ${sup.shutoutKing.count} vez${sup.shutoutKing.count === 1 ? '' : 'es'}`,
        player: sup.shutoutKing.player,
      });
    }
    if (sup.marathonMatch) {
      const mm = sup.marathonMatch.match;
      awards.push({
        icon: '⚡',
        tag: 'Jogo Mais Dramático',
        title: `${getShortName(mm.player1Name)} ${mm.score1} × ${mm.score2} ${getShortName(mm.player2Name)}`,
        detail: `${sup.marathonMatch.totalPoints} pontos disputados no set!`,
      });
    }
    if (sup.peakHour || sup.peakWeekday) {
      awards.push({
        icon: '⏰',
        tag: 'Hora de Pico da Arena',
        title: `${sup.peakHour ? formatHourRange(sup.peakHour.hour) : '—'} • ${sup.peakWeekday?.label || '—'}`,
        detail: `${sup.peakHour?.count || 0} partidas nesse horário • ${sup.totalMatchesX1 + sup.totalMatchesDoubles} jogos totais na edição`,
      });
    }

    return `
      <div class="retro-awards-banner">
        <div class="retro-awards-nums tabular">
          <div><strong>${sup.totalMatchesX1}</strong><span>Jogos X1</span></div>
          <div><strong>${sup.totalMatchesDoubles}</strong><span>Jogos Dupla</span></div>
          <div><strong>${sup.activePlayersCount}</strong><span>Atletas</span></div>
        </div>
      </div>

      ${
        awards.length === 0
          ? `<div class="empty-state"><strong>Sem estatísticas ainda</strong>Jogue partidas para desbloquear os prêmios da edição.</div>`
          : `
            <div class="retro-awards-grid">
              ${awards
                .map(
                  (a) => `
                    <div class="retro-award-card ${a.player ? 'is-clickable' : ''}" ${a.player ? `data-retro-player-jump="${a.player.id}"` : ''}>
                      <div class="retro-award-top">
                        <span class="retro-award-badge">${escapeHtml(a.icon)} ${escapeHtml(a.tag)}</span>
                        ${a.player ? renderAvatar(a.player, 'avatar-sm') : ''}
                      </div>
                      <div class="retro-award-title">${escapeHtml(a.title)}</div>
                      <div class="retro-award-detail tabular">${escapeHtml(a.detail)}</div>
                    </div>
                  `,
                )
                .join('')}
            </div>
          `
      }
    `;
  };

  const renderModalContent = () => `
    <div class="segmented" role="tablist" aria-label="Modo da Retrospectiva">
      <button type="button" role="tab" aria-selected="${activeTab === 'player' ? 'true' : 'false'}" class="segmented-btn ${activeTab === 'player' ? 'is-active' : ''}" data-retro-tab="player">
        👤 Por Jogador
      </button>
      <button type="button" role="tab" aria-selected="${activeTab === 'awards' ? 'true' : 'false'}" class="segmented-btn ${activeTab === 'awards' ? 'is-active' : ''}" data-retro-tab="awards">
        🏆 Destaques da Edição
      </button>
    </div>
    <div class="retro-content-wrap">
      ${activeTab === 'player' ? renderPlayerBody() : renderAwardsBody()}
    </div>
  `;

  const { close } = createModalHost(
    modalRoot,
    `✨ Retrospectiva • ${label}`,
    renderModalContent(),
    { onClose },
  );

  const wireEvents = () => {
    modalRoot.querySelectorAll('[data-retro-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.retroTab;
        const bodyEl = modalRoot.querySelector('.modal-body');
        if (bodyEl) {
          bodyEl.innerHTML = renderModalContent();
          wireEvents();
        }
      });
    });

    modalRoot.querySelectorAll('[data-retro-select]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedPlayerId = Number(btn.dataset.retroSelect);
        const bodyEl = modalRoot.querySelector('.modal-body');
        if (bodyEl) {
          bodyEl.innerHTML = renderModalContent();
          wireEvents();
        }
      });
    });

    modalRoot.querySelectorAll('[data-retro-player-jump]').forEach((el) => {
      el.addEventListener('click', () => {
        const nextId = Number(el.dataset.retroPlayerJump);
        if (players.some((p) => p.id === nextId)) {
          selectedPlayerId = nextId;
          activeTab = 'player';
          const bodyEl = modalRoot.querySelector('.modal-body');
          if (bodyEl) {
            bodyEl.innerHTML = renderModalContent();
            wireEvents();
          }
        }
      });
    });

    modalRoot.querySelector('#retro-open-full-history')?.addEventListener('click', () => {
      if (!selectedPlayerId || !onOpenPlayerHistory) return;
      close();
      onOpenPlayerHistory(selectedPlayerId);
    });
  };

  wireEvents();
}
