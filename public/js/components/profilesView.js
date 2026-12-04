import { escapeHtml, formatDateTime, getShortName, renderAvatar } from '../format.js';

export function renderProfilesView({
  container,
  state,
  currentUser = null,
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
  onOpenChallengeInfo,
}) {
  const { players, standings, matches } = state;
  const openChallenges = (state.challenges || []).filter((c) => c.status === 'open');
  const linkedPlayerId = currentUser?.linkedPlayerId ? Number(currentUser.linkedPlayerId) : null;
  const standingById = new Map(standings.map((row) => [row.playerId, row]));

  const orderedPlayers = [...players].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    const sA = standingById.get(a.id);
    const sB = standingById.get(b.id);
    if (sA && sB) return sA.rank - sB.rank;
    if (sA) return -1;
    if (sB) return 1;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });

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
            .map((player) => {
              const stats = standingById.get(player.id);
              const winRate = stats?.winRate ?? player.winRate ?? 0;
              const pts = stats?.championshipPoints ?? player.championshipPoints ?? 0;
              const played = stats?.played ?? player.played ?? 0;
              const wins = stats?.wins ?? player.wins ?? 0;
              const losses = stats?.losses ?? player.losses ?? 0;
              const rank = stats?.rank ?? player.rank;
              const rankClass =
                hasMatches && rank && rank <= 3 && player.active ? `pos-${rank}` : '';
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
                      <span class="profile-rate-pct tabular">${pts} pts</span>
                      <span class="profile-rate-label tabular">${winRate}% vitórias</span>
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
        <section class="challenges-board" aria-label="Desafios abertos no X1">
          <div class="challenges-board-header">
            <div class="challenges-board-title">
              <span class="challenge-pulse-dot" aria-hidden="true"></span>
              <span>⚔️ Desafios Abertos (${openChallenges.length})</span>
            </div>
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
          <div class="challenges-list">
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
                      `
                    : `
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
                    `;

                return `
                  <div class="challenge-card ${isMine ? 'is-mine' : ''}">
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
                    <div class="challenge-stakes-note">
                      <span>⚔️ ${isAccepted ? 'Confronto confirmado' : 'Aguardando resposta'}</span>
                      <span>Vitória <strong>+5 pts</strong> • Derrota <strong>-1 pt</strong></span>
                    </div>
                    ${
                      c.message
                        ? `<div class="challenge-msg">"${escapeHtml(c.message)}"</div>`
                        : ''
                    }
                    <div class="challenge-card-footer">
                      <span class="challenge-meta">${escapeHtml(formatDateTime(c.createdAt))}${!isAccepted && !isChallenged ? ` • Só ${escapeHtml(getShortName(c.challengedName))} responde` : ''}</span>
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

  container.innerHTML = `
    ${challengesBannerHtml}

    <div class="section-toolbar">
      <div>
        <h2 class="card-title">Jogadores (${players.length})</h2>
        <p class="card-subtitle">Toque na foto para ampliar ou no perfil para ver jogos</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" id="challenge-home-btn" class="btn btn-sm btn-secondary">⚔️ Desafiar</button>
        <button type="button" id="add-player-home-btn" class="btn btn-sm btn-secondary">+ Jogador</button>
        ${
          !hasMatches
            ? '<button type="button" id="first-match-home-btn" class="btn btn-sm btn-accent">+ Placar</button>'
            : ''
        }
      </div>
    </div>

    ${cardsHtml}
  `;

  container.querySelector('#add-player-home-btn').addEventListener('click', onOpenNewPlayer);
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
