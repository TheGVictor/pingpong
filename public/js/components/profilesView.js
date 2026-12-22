import { isChallengeAdminEmail } from '../domain.js';
import { escapeHtml, formatDateTime, formatDiff, getFirstName, getShortName, renderAvatar } from '../format.js';
import { sortPlayersByMode } from '../periodFilter.js';
import { formatCountdownLabel, resolveSeasonTop3 } from './seasonModals.js';

export function renderProfilesView({
  container,
  state,
  currentUser = null,
  challengesCollapsed = false,
  onToggleChallenges,
  sortMode = 'points',
  photoPreviewIndexMap = null,
  onStepPlayerPhoto,
  onOpenPlayerHistory,
  onExpandPlayerPhoto,
  onOpenNewPlayer,
  onOpenMatchModal,
  onOpenChallengeModal,
  onAcceptChallenge,
  onDeclineChallenge,
  onBetChallenge,
  onCancelChallenge,
  onDeleteChallenge,
  onOpenChallengeInfo,
  onOpenRetrospective,
  onOpenStandings,
  onOpenEditionsTab,
}) {
  const { players, standings, matches } = state;
  const isFrozen = Boolean(state?.season?.isFrozen);
  const openChallenges = isFrozen
    ? []
    : (state.challenges || []).filter((c) => c.status === 'open');
  const linkedPlayerId = currentUser?.linkedPlayerId ? Number(currentUser.linkedPlayerId) : null;
  const isChallengeAdmin = isChallengeAdminEmail(currentUser?.email);
  const standingById = new Map(standings.map((row) => [row.playerId, row]));

  const orderedPlayers = sortPlayersByMode(players, standingById, sortMode);

  const hasMatches = matches.length > 0;

  const cardsHtml =
    orderedPlayers.length === 0
      ? `
        <div class="card">
          <div class="empty-state">
            <strong>Nenhum jogador cadastrado</strong>
            Adicione os jogadores para começar o campeonato.
          </div>
        </div>
      `
      : `
        <div class="profiles-grid">
          ${orderedPlayers
            .map((player, idx) => {
              const stats = standingById.get(player.id);
              const winRate = stats?.winRate ?? player.winRate ?? 0;
              const pts = stats?.championshipPoints ?? player.championshipPoints ?? 0;
              const played = stats?.played ?? player.played ?? 0;
              const wins = stats?.wins ?? player.wins ?? 0;
              const losses = stats?.losses ?? player.losses ?? 0;
              const pointsFor = stats?.pointsFor ?? player.pointsFor ?? 0;
              const pointDiff = stats?.pointDiff ?? player.pointDiff ?? 0;
              const streak = stats?.streak ?? 0;
              const streakType = stats?.streakType ?? null;
              const rank = sortMode === 'points' ? stats?.rank ?? player.rank : idx + 1;
              const rankClass =
                hasMatches && rank && rank <= 3 && player.active ? `pos-${rank}` : '';

              let rightTop = `${pts} pts`;
              let rightSub = `${winRate}% vitórias`;
              if (sortMode === 'winRate') {
                rightTop = `${winRate}%`;
                rightSub = `${wins}V - ${losses}D`;
              } else if (sortMode === 'losses') {
                rightTop = `${losses} D`;
                rightSub = losses > 0 ? '💀 derrotas' : 'invicto';
              } else if (sortMode === 'pointsFor') {
                rightTop = `${pointsFor} pts`;
                rightSub = '💥 pontos pró';
              } else if (sortMode === 'persistent') {
                rightTop = `${played} jogo${played === 1 ? '' : 's'}`;
                rightSub = losses > 0 ? `🥊 ${losses}D e firme` : `${wins}V`;
              } else if (sortMode === 'pointDiff') {
                rightTop = formatDiff(pointDiff);
                rightSub = '🛡️ saldo';
              } else if (sortMode === 'streak') {
                const winStreak = streakType === 'V' ? streak : 0;
                rightTop = `${winStreak} seg.`;
                rightSub = winStreak >= 2 ? '🚀 embalado' : `${wins}V`;
              }
              const history = Array.isArray(player.photoHistory) ? player.photoHistory : [];
              const totalPhotos = history.length;
              const rawIdx = photoPreviewIndexMap?.get(player.id) ?? 0;
              const photoIdx = totalPhotos > 0 ? ((rawIdx % totalPhotos) + totalPhotos) % totalPhotos : 0;
              const displayPlayer =
                totalPhotos > 0 && history[photoIdx]?.photoUrl
                  ? { ...player, photoUrl: history[photoIdx].photoUrl }
                  : player;

              return `
                <div class="profile-card ${player.active ? '' : 'is-inactive'}">
                  <div class="profile-avatar-col">
                    <button
                      type="button"
                      class="profile-avatar-wrap profile-avatar-btn"
                      data-expand-photo="${player.id}"
                      aria-label="Ampliar foto de ${escapeHtml(player.name)}"
                      title="Ampliar foto"
                    >
                      ${renderAvatar(displayPlayer, 'avatar-xl')}
                      ${
                        hasMatches && rank && player.active
                          ? `<span class="profile-rank-badge ${rankClass} tabular">${rank}º</span>`
                          : ''
                      }
                    </button>
                    ${
                      totalPhotos > 1
                        ? `
                          <div class="profile-avatar-nav" aria-label="Navegar fotos de ${escapeHtml(player.name)}">
                            <button
                              type="button"
                              class="profile-photo-step"
                              data-photo-prev="${player.id}"
                              aria-label="Foto anterior"
                              title="Foto anterior"
                            >‹</button>
                            <span class="profile-photo-count tabular">${photoIdx + 1}/${totalPhotos}</span>
                            <button
                              type="button"
                              class="profile-photo-step"
                              data-photo-next="${player.id}"
                              aria-label="Próxima foto"
                              title="Próxima foto"
                            >›</button>
                          </div>
                        `
                        : ''
                    }
                  </div>

                  <button
                    type="button"
                    class="profile-card-main-btn"
                    data-open-profile="${player.id}"
                  >
                    <div class="profile-info">
                      <div class="profile-name">
                        ${escapeHtml(player.name)}
                        ${!player.active ? '<span class="status-badge">Inativo</span>' : ''}
                      </div>
                      <div class="profile-sub tabular">
                        ${played === 0 ? 'Sem jogos ainda' : `${wins}V - ${losses}D • ${played} jogo${played > 1 ? 's' : ''}`}
                      </div>
                      <div class="winrate-bar" aria-hidden="true">
                        <div class="winrate-fill" style="width:${played > 0 ? winRate : 0}%"></div>
                      </div>
                    </div>

                    <div class="profile-rate">
                      <span class="profile-rate-pct tabular">${escapeHtml(rightTop)}</span>
                      <span class="profile-rate-label tabular">${escapeHtml(rightSub)}</span>
                    </div>
                  </button>
                </div>
              `;
            })
            .join('')}
        </div>
      `;

  const challengesBannerHtml =
    openChallenges.length > 0
      ? `
        <section class="challenges-board ${challengesCollapsed ? 'is-collapsed' : ''}" aria-label="Desafios abertos no X1">
          <div class="challenges-board-header">
            <button
              type="button"
              id="toggle-challenges-btn"
              class="challenges-collapse-trigger"
              aria-expanded="${challengesCollapsed ? 'false' : 'true'}"
              title="${challengesCollapsed ? 'Ampliar desafios' : 'Minimizar desafios'}"
            >
              <span class="challenge-pulse-dot" aria-hidden="true"></span>
              <span>⚔️ Desafios Abertos (${openChallenges.length})</span>
              <span class="challenge-chevron" aria-hidden="true">${challengesCollapsed ? '▸' : '▾'}</span>
            </button>
            <div style="display:flex;align-items:center;gap:6px;">
              <button
                type="button"
                id="board-challenge-info-btn"
                class="challenge-info-pill-btn"
                title="Como funciona o desafio (+5 / -1 pt)"
              >
                ℹ️ Regras
              </button>
              <button type="button" id="board-new-challenge-btn" class="btn btn-sm btn-accent">
                + Desafiar
              </button>
            </div>
          </div>
          <div class="challenges-list" ${challengesCollapsed ? 'hidden' : ''}>
            ${openChallenges
              .map((c) => {
                const isAccepted = c.acceptanceStatus === 'accepted';
                const isChallenger = Boolean(linkedPlayerId && c.challengerId === linkedPlayerId);
                const isChallenged = Boolean(linkedPlayerId && c.challengedId === linkedPlayerId);
                const isMine = isChallenger || isChallenged;
                const c1 = {
                  name: c.challengerName,
                  color: c.challengerColor,
                  photoUrl: c.challengerPhotoUrl,
                };
                const c2 = {
                  name: c.challengedName,
                  color: c.challengedColor,
                  photoUrl: c.challengedPhotoUrl,
                };
                const statusBadgeHtml = isAccepted
                  ? '<span class="challenge-status-pill is-accepted">🔥 Aceito • +5 / -1 pt</span>'
                  : isChallenged
                    ? '<span class="challenge-alert-pill">É com você!</span>'
                    : `<span class="challenge-status-pill is-pending">⏳ Aguardando ${escapeHtml(getShortName(c.challengedName))}</span>`;

                const adminDeleteBtnHtml = isChallengeAdmin
                  ? `
                      <button
                        type="button"
                        class="btn btn-sm btn-danger-outline"
                        data-delete-challenge="${c.id}"
                        title="Excluir desafio (admin)"
                      >
                        🗑️ Excluir
                      </button>
                    `
                  : '';

                const actionsHtml = !isAccepted
                  ? isChallenged
                    ? `
                        <button
                          type="button"
                          class="btn btn-sm btn-win"
                          data-accept-challenge="${c.id}"
                        >
                          ✅ Aceitar
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm btn-danger-outline"
                          data-decline-challenge="${c.id}"
                        >
                          ❌ Negar
                        </button>
                        ${adminDeleteBtnHtml}
                      `
                    : `
                        ${
                          isChallengeAdmin
                            ? `
                                <button
                                  type="button"
                                  class="btn btn-sm btn-win"
                                  data-accept-challenge="${c.id}"
                                  title="Aceitar desafio em nome do jogador"
                                >
                                  ✅ Aceitar
                                </button>
                              `
                            : ''
                        }
                        <button
                          type="button"
                          class="btn btn-sm btn-secondary"
                          data-bet-challenge="${c.id}"
                        >
                          🎯 Palpite
                        </button>
                        ${
                          isChallenger || !linkedPlayerId
                            ? `
                              <button
                                type="button"
                                class="btn btn-sm btn-secondary"
                                data-cancel-challenge="${c.id}"
                                title="Cancelar desafio"
                              >
                                Cancelar
                              </button>
                            `
                            : ''
                        }
                        ${adminDeleteBtnHtml}
                      `
                  : `
                      <button
                        type="button"
                        class="btn btn-sm btn-secondary"
                        data-bet-challenge="${c.id}"
                      >
                        🎯 Aposte no vencedor
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        data-play-challenge="${c.id}"
                      >
                        Registrar Placar
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-secondary"
                        data-cancel-challenge="${c.id}"
                        title="Cancelar desafio"
                      >
                        Cancelar
                      </button>
                      ${adminDeleteBtnHtml}
                    `;

                return `
                  <div class="challenge-card ${isAccepted ? 'is-accepted' : ''} ${isMine ? 'is-mine' : ''}">
                    <div class="challenge-card-top">
                      <div class="challenge-duel">
                        ${renderAvatar(c1, 'avatar-sm')}
                        <span class="challenge-names">
                          <strong>${escapeHtml(getShortName(c.challengerName))}</strong>
                          <span class="challenge-vs">desafiou</span>
                          <strong>${escapeHtml(getShortName(c.challengedName))}</strong>
                        </span>
                        ${renderAvatar(c2, 'avatar-sm')}
                      </div>
                      <div class="challenge-top-badges">
                        <div class="challenge-bets-scoreboard" title="Placar de palpites da galera">
                          <span class="challenge-bets-label">🎯 PALPITES</span>
                          <span class="challenge-bets-score tabular">
                            <span class="bets-num">${c.betsCount1 ?? 0}</span>
                            <span class="bets-x">×</span>
                            <span class="bets-num">${c.betsCount2 ?? 0}</span>
                          </span>
                        </div>
                        ${statusBadgeHtml}
                      </div>
                    </div>
                    <div class="challenge-stakes-note ${isAccepted ? 'is-accepted' : ''}">
                      <span>${isAccepted ? '✅ Confronto confirmado' : '⚔️ Aguardando resposta'}</span>
                      <span>Vitória <strong>+5 pts</strong> • Derrota <strong>-1 pt</strong></span>
                    </div>
                    ${
                      c.message
                        ? `<div class="challenge-msg">"${escapeHtml(c.message)}"</div>`
                        : ''
                    }
                    <div class="challenge-card-footer">
                      <span class="challenge-meta">${escapeHtml(formatDateTime(c.createdAt))}${
                        isAccepted && c.respondedByName
                          ? ` • Aceito por ${escapeHtml(getFirstName(c.respondedByName))}`
                          : !isAccepted && !isChallenged
                            ? ` • Só ${escapeHtml(getShortName(c.challengedName))} responde`
                            : ''
                      }</span>
                      <div class="challenge-actions">
                        ${actionsHtml}
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </section>
      `
      : '';

  const seasonHeroHtml = (() => {
    if (!isFrozen) return '';
    const seasonLabel = state?.season?.currentEditionLabel || '1ª Edição';
    const countdown = formatCountdownLabel(state?.season?.reopensAt);
    const top3 = resolveSeasonTop3(state);
    const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
    const podiumOrder = [
      top3.find((p) => p.rank === 2) || top3[1] || null,
      top3.find((p) => p.rank === 1) || top3[0] || null,
      top3.find((p) => p.rank === 3) || top3[2] || null,
    ].filter(Boolean);

    const podiumRowHtml =
      podiumOrder.length > 0
        ? `
          <div class="home-podium-row">
            ${podiumOrder
              .map((p) => {
                const isChamp = p.rank === 1;
                return `
                  <button
                    type="button"
                    class="home-podium-slot rank-${p.rank} ${isChamp ? 'is-champion' : ''}"
                    data-open-profile="${p.playerId}"
                    title="Ver perfil e jogos de ${escapeHtml(p.name)}"
                  >
                    <span class="home-podium-medal" aria-hidden="true">${medals[p.rank] || '🏅'}</span>
                    ${renderAvatar(p, isChamp ? 'avatar-lg' : 'avatar-md')}
                    <span class="home-podium-name">${escapeHtml(getShortName(p.name))}</span>
                    <span class="home-podium-pts tabular">${p.championshipPoints} pts</span>
                    <span class="home-podium-sub tabular">${p.wins}V-${p.losses}D • ${p.winRate}%</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        `
        : '';

    return `
      <section class="season-closed-hero" aria-label="Temporada encerrada">
        <div class="season-closed-top">
          <span class="season-pill-badge">❄️ TEMPORADA ENCERRADA</span>
          <span class="season-countdown-pill tabular">📅 ${escapeHtml(countdown)}</span>
        </div>
        <h2 class="season-closed-title">${escapeHtml(seasonLabel)} Concluída!</h2>
        <p class="season-closed-sub">
          Sistema congelado para celebrar os campeões. Todos os placares e desafios retornam zerados em <strong>04/01/2027</strong> — ranking final e retrospectiva seguem abertos abaixo.
        </p>

        ${podiumRowHtml}

        <div class="season-closed-actions">
          <button type="button" id="home-retrospective-btn" class="btn btn-accent">
            ✨ Retrospectiva da Edição
          </button>
          <div class="season-closed-subactions">
            <button type="button" id="home-standings-shortcut-btn" class="btn btn-sm btn-secondary">
              🏆 Tabela Final
            </button>
            <button type="button" id="home-editions-shortcut-btn" class="btn btn-sm btn-secondary">
              🏛️ Edições
            </button>
          </div>
        </div>
      </section>
    `;
  })();

  const recentMatchesCardHtml =
    isFrozen && matches.length > 0
      ? `
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Últimos Placares da Edição (${matches.length})</h3>
              <p class="card-subtitle">Toque em um jogador acima para filtrar confrontos e histórico completo</p>
            </div>
          </div>
          <div class="history-list" style="padding:0 16px 14px;">
            ${matches
              .slice(0, 8)
              .map((m) => {
                const p1Won = m.score1 > m.score2;
                return `
                  <div class="history-match-row">
                    <div class="history-match-left">
                      <div class="history-match-info">
                        <div class="history-match-opp">
                          <span class="${p1Won ? 'diff-pos' : ''}">${escapeHtml(getShortName(m.player1Name))}</span>
                          <span style="color:var(--text-muted);font-weight:500;"> × </span>
                          <span class="${!p1Won ? 'diff-pos' : ''}">${escapeHtml(getShortName(m.player2Name))}</span>
                        </div>
                        <div class="history-match-sub">
                          ${m.isChallenge ? '⚔️ Desafio • ' : ''}${escapeHtml(formatDateTime(m.playedAt))}${m.notes ? ` • ${escapeHtml(m.notes)}` : ''}
                        </div>
                      </div>
                    </div>
                    <div class="history-match-right">
                      <span class="history-score-pill is-neutral tabular">${m.score1} × ${m.score2}</span>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `
      : '';

  container.innerHTML = `
    ${seasonHeroHtml}

    ${challengesBannerHtml}

    <section id="period-filter-slot" class="period-filter-bar" hidden></section>

    <div class="section-toolbar">
      <div>
        <h2 class="card-title">${isFrozen ? `Ranking Final (${players.length})` : `Jogadores (${players.length})`}</h2>
        <p class="card-subtitle">Toque na foto para ampliar ou no perfil para ver jogos</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${
          isFrozen
            ? `<button type="button" id="toolbar-retrospective-btn" class="btn btn-sm btn-secondary">✨ Retrospectiva</button>`
            : `
                <button type="button" id="challenge-home-btn" class="btn btn-sm btn-secondary">⚔️ Desafiar</button>
                <button type="button" id="add-player-home-btn" class="btn btn-sm btn-secondary">+ Jogador</button>
                ${
                  !hasMatches
                    ? '<button type="button" id="first-match-home-btn" class="btn btn-sm btn-accent">+ Placar</button>'
                    : ''
                }
              `
        }
      </div>
    </div>

    ${cardsHtml}
    ${recentMatchesCardHtml}
  `;

  container.querySelector('#add-player-home-btn')?.addEventListener('click', onOpenNewPlayer);
  container.querySelector('#home-retrospective-btn')?.addEventListener('click', () => {
    onOpenRetrospective?.();
  });
  container.querySelector('#toolbar-retrospective-btn')?.addEventListener('click', () => {
    onOpenRetrospective?.();
  });
  container.querySelector('#home-standings-shortcut-btn')?.addEventListener('click', () => {
    onOpenStandings?.();
  });
  container.querySelector('#home-editions-shortcut-btn')?.addEventListener('click', () => {
    onOpenEditionsTab?.();
  });
  container.querySelector('#toggle-challenges-btn')?.addEventListener('click', (event) => {
    event.stopPropagation();
    onToggleChallenges?.();
  });
  const challengesBoardEl = container.querySelector('.challenges-board');
  if (challengesBoardEl && challengesCollapsed) {
    challengesBoardEl.addEventListener('click', (event) => {
      if (event.target.closest('button')) return;
      onToggleChallenges?.();
    });
  }
  container.querySelector('#challenge-home-btn')?.addEventListener('click', () => {
    onOpenChallengeModal?.();
  });
  container.querySelector('#board-new-challenge-btn')?.addEventListener('click', () => {
    onOpenChallengeModal?.();
  });
  container.querySelector('#board-challenge-info-btn')?.addEventListener('click', () => {
    onOpenChallengeInfo?.();
  });

  container.querySelectorAll('[data-accept-challenge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onAcceptChallenge?.(Number(btn.dataset.acceptChallenge));
    });
  });

  container.querySelectorAll('[data-decline-challenge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onDeclineChallenge?.(Number(btn.dataset.declineChallenge));
    });
  });

  container.querySelectorAll('[data-play-challenge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ch = openChallenges.find((c) => c.id === Number(btn.dataset.playChallenge));
      if (ch) {
        onOpenMatchModal({
          player1Id: ch.challengerId,
          player2Id: ch.challengedId,
        });
      }
    });
  });

  container.querySelectorAll('[data-bet-challenge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ch = openChallenges.find((c) => c.id === Number(btn.dataset.betChallenge));
      if (ch) onBetChallenge?.(ch);
    });
  });

  container.querySelectorAll('[data-cancel-challenge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onCancelChallenge?.(Number(btn.dataset.cancelChallenge));
    });
  });

  container.querySelectorAll('[data-delete-challenge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onDeleteChallenge?.(Number(btn.dataset.deleteChallenge));
    });
  });

  const firstMatchBtn = container.querySelector('#first-match-home-btn');
  if (firstMatchBtn) {
    firstMatchBtn.addEventListener('click', () => onOpenMatchModal());
  }

  container.querySelectorAll('[data-open-profile]').forEach((card) => {
    card.addEventListener('click', () => {
      onOpenPlayerHistory(Number(card.dataset.openProfile));
    });
  });

  container.querySelectorAll('[data-expand-photo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onExpandPlayerPhoto?.(Number(btn.dataset.expandPhoto));
    });
  });

  container.querySelectorAll('[data-photo-prev]').forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      onStepPlayerPhoto?.(Number(btn.dataset.photoPrev), -1);
    });
  });

  container.querySelectorAll('[data-photo-next]').forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      onStepPlayerPhoto?.(Number(btn.dataset.photoNext), 1);
    });
  });
}
