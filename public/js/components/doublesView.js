import { compareNamesPt } from '../domain.js';
import { escapeHtml, formatDiff, getShortName, renderAvatar } from '../format.js';
import { renderDoublesAvatars } from './doublesModals.js';

export function renderDoublesView({
  container,
  state,
  uiState,
  onUiStateChange,
  onOpenNewDoublesMatch,
  onOpenTeamModal,
  onEditDoublesMatch,
  onDeleteDoublesMatch,
  onOpenRetrospective,
}) {
  const players = state.players || [];
  const teams = state.doublesTeams || [];
  const standings = state.doublesStandings || [];
  const matches = state.doublesMatches || [];
  const isFrozen = Boolean(state?.season?.isFrozen);
  const playersById = new Map(players.map((p) => [p.id, p]));

  const subTab = uiState.doublesSubTab || 'teams';
  const searchQuery = uiState.doublesSearch || '';
  const selectedPlayerId = uiState.doublesSelectedPlayerId || null;

  const selectedPlayer = selectedPlayerId ? playersById.get(selectedPlayerId) : null;
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase('pt-BR');

  const matchingPlayers = normalizedQuery
    ? players.filter(
        (p) =>
          p.name.toLocaleLowerCase('pt-BR').includes(normalizedQuery) ||
          (p.nickname && p.nickname.toLocaleLowerCase('pt-BR').includes(normalizedQuery)),
      )
    : [];

  let visibleTeams = teams;
  if (selectedPlayer) {
    visibleTeams = teams.filter(
      (t) => t.player1Id === selectedPlayer.id || t.player2Id === selectedPlayer.id,
    );
  } else if (normalizedQuery) {
    const matchIds = new Set(matchingPlayers.map((p) => p.id));
    visibleTeams = teams.filter(
      (t) => matchIds.has(t.player1Id) || matchIds.has(t.player2Id),
    );
  }

  const renderTeamCard = (team) => {
    const p1 = playersById.get(team.player1Id) || {
      name: team.player1Name,
      color: team.player1Color,
      photoUrl: team.player1PhotoUrl,
    };
    const p2 = playersById.get(team.player2Id) || {
      name: team.player2Name,
      color: team.player2Color,
      photoUrl: team.player2PhotoUrl,
    };
    const chem = team.chemistry || { emoji: '🤝', label: 'Equilibrada', tone: 'neutral' };
    const membersLabel = `${getShortName(p1.name)} & ${getShortName(p2.name)}`;
    const titleLabel = team.customName || membersLabel;

    return `
      <button type="button" class="doubles-team-card" data-open-team="${escapeHtml(team.teamKey)}">
        <div class="doubles-team-card-left">
          ${renderDoublesAvatars(p1, p2, 'avatar-lg')}
          <div class="doubles-team-info">
            <div class="doubles-team-names">
              ${escapeHtml(titleLabel)}
            </div>
            ${
              team.customName
                ? `<div class="doubles-team-members">${escapeHtml(membersLabel)}</div>`
                : ''
            }
            <div class="doubles-team-sub tabular">
              ${team.wins}V - ${team.losses}D • ${team.played} jogo${team.played > 1 ? 's' : ''} • Saldo ${formatDiff(team.pointDiff)}
            </div>
            <div class="doubles-team-badges">
              <span class="chemistry-pill tone-${escapeHtml(chem.tone)}">
                <span>${escapeHtml(chem.emoji)}</span>
                <span>${escapeHtml(chem.label)}</span>
              </span>
            </div>
          </div>
        </div>
        <div class="profile-rate">
          <span class="profile-rate-pct tabular">${team.championshipPoints} pts</span>
          <span class="profile-rate-label tabular">${team.winRate}% vitórias</span>
        </div>
      </button>
    `;
  };

  const renderSelectedPlayerSummary = () => {
    if (!selectedPlayer) return '';
    const st = standings.find((s) => s.playerId === selectedPlayer.id);
    const bestPartner = st?.bestPartnerId ? playersById.get(st.bestPartnerId) : null;

    return `
      <div class="card doubles-player-banner">
        <div class="doubles-player-banner-top">
          <div class="player-cell">
            ${renderAvatar(selectedPlayer, 'avatar-lg')}
            <div>
              <div class="profile-name">${escapeHtml(selectedPlayer.name)}</div>
              <div class="profile-sub tabular">
                ${
                  st && st.played > 0
                    ? `${st.rank}º no Ranking de Duplas • ${st.wins}V - ${st.losses}D (${st.winRate}%)`
                    : 'Sem jogos em dupla ainda'
                }
              </div>
              ${
                bestPartner
                  ? `<div class="doubles-best-partner">🤝 Melhor parceiro: <strong>${escapeHtml(getShortName(bestPartner.name))}</strong></div>`
                  : ''
              }
            </div>
          </div>
          <button type="button" id="clear-doubles-player-btn" class="btn btn-sm btn-secondary">
            Limpar
          </button>
        </div>
      </div>
    `;
  };

  const renderTeamsSection = () => {
    const activePlayers = players
      .filter((p) => p.active)
      .sort((a, b) => compareNamesPt(a.name, b.name));

    const teamsHtml =
      visibleTeams.length === 0
        ? `
          <div class="card">
            <div class="empty-state">
              <strong>${
                matches.length === 0
                  ? 'Nenhuma partida de dupla registrada'
                  : 'Nenhuma dupla encontrada para esse filtro'
              }</strong>
              ${
                matches.length === 0
                  ? 'Monte as duplas na hora pelo botão "+ Dupla" para começar a somar pontos e ver a química!'
                  : 'Tente outro jogador ou limpe a busca para ver todas as duplas.'
              }
            </div>
          </div>
        `
        : `<div class="doubles-teams-grid">${visibleTeams.map(renderTeamCard).join('')}</div>`;

    const recentHtml =
      matches.length > 0 && !selectedPlayer && !normalizedQuery
        ? `
          <div class="card" style="margin-top:4px;">
            <div class="card-header">
              <div>
                <h3 class="card-title">Últimos Jogos em Dupla (${matches.length})</h3>
                <p class="card-subtitle">Toque em uma dupla acima para ver o agregado (ex.: 6×1) contra cada rival</p>
              </div>
            </div>
            <div class="history-list">
              ${matches
                .slice(0, 6)
                .map((m) => {
                  const t1Label =
                    m.team1CustomName ||
                    `${getShortName(m.team1Player1Name)} & ${getShortName(m.team1Player2Name)}`;
                  const t2Label =
                    m.team2CustomName ||
                    `${getShortName(m.team2Player1Name)} & ${getShortName(m.team2Player2Name)}`;
                  const t1Won = m.score1 > m.score2;
                  return `
                    <div class="history-match-row">
                      <div class="history-match-left">
                        <div class="history-match-info">
                          <div class="history-match-opp">
                            <span class="${t1Won ? 'diff-pos' : ''}">${escapeHtml(t1Label)}</span>
                            <span style="color:var(--text-muted);font-weight:500;"> vs </span>
                            <span class="${!t1Won ? 'diff-pos' : ''}">${escapeHtml(t2Label)}</span>
                          </div>
                          ${m.notes ? `<div class="history-match-sub">${escapeHtml(m.notes)}</div>` : ''}
                        </div>
                      </div>
                      <div class="history-match-right">
                        <span class="history-score-pill is-neutral tabular">${m.score1} × ${m.score2}</span>
                        ${
                          !isFrozen
                            ? `
                              <div class="history-row-actions">
                                <button type="button" class="icon-btn-tiny" data-recent-edit-dmatch="${m.id}" title="Editar">✎</button>
                                <button type="button" class="icon-btn-tiny is-danger" data-recent-del-dmatch="${m.id}" title="Excluir">✕</button>
                              </div>
                            `
                            : ''
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    return `
      <div class="doubles-search-box">
        <div class="doubles-search-input-wrap">
          <input
            type="search"
            id="doubles-player-search"
            class="input"
            placeholder="🔍 Buscar jogador para ver suas duplas..."
            value="${escapeHtml(searchQuery)}"
          />
          ${
            searchQuery || selectedPlayer
              ? `<button type="button" id="doubles-search-clear" class="doubles-clear-btn" aria-label="Limpar busca">✕</button>`
              : ''
          }
        </div>
        <div class="player-chips doubles-filter-chips" aria-label="Filtrar por jogador">
          ${activePlayers
            .map(
              (p) => `
                <button
                  type="button"
                  class="player-chip ${selectedPlayerId === p.id ? 'is-p1' : ''}"
                  data-filter-dplayer="${p.id}"
                >
                  <span class="player-chip-dot" style="background:${p.color}"></span>
                  <span>${escapeHtml(getShortName(p.name))}</span>
                </button>
              `,
            )
            .join('')}
        </div>
      </div>

      ${renderSelectedPlayerSummary()}

      <div class="section-toolbar">
        <div>
          <h3 class="card-title">
            ${
              selectedPlayer
                ? `Duplas de ${escapeHtml(getShortName(selectedPlayer.name))} (${visibleTeams.length})`
                : `Duplas Formadas (${visibleTeams.length})`
            }
          </h3>
          <p class="card-subtitle">Escolha uma dupla para ver os confrontos e placares</p>
        </div>
      </div>

      ${teamsHtml}
      ${recentHtml}
    `;
  };

  const renderIndividualRankingSection = () => {
    const hasMatches = matches.length > 0;
    if (standings.length === 0) {
      return `
        <div class="card">
          <div class="empty-state">
            <strong>Nenhum jogador no ranking de duplas</strong>
            Registre uma partida de duplas para gerar o ranking individual.
          </div>
        </div>
      `;
    }

    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Ranking Individual (Duplas)</h3>
            <p class="card-subtitle">Soma de todos os jogos de cada pessoa independente do parceiro</p>
          </div>
        </div>
        <div class="table-wrap" style="margin:0 -16px;">
          <table class="standings-table">
            <thead>
              <tr>
                <th class="col-rank">#</th>
                <th class="col-player">Jogador</th>
                <th title="Jogos">J</th>
                <th title="Vitórias">V</th>
                <th title="Derrotas">D</th>
                <th title="Saldo de Pontos">SP</th>
                <th title="Porcentagem de Vitórias">%</th>
                <th class="col-pts" title="Pontos">PTS</th>
              </tr>
            </thead>
            <tbody>
              ${standings
                .map((row) => {
                  const diffClass =
                    row.pointDiff > 0 ? 'diff-pos' : row.pointDiff < 0 ? 'diff-neg' : 'diff-zero';
                  const posClass = row.rank <= 3 && hasMatches ? `pos-${row.rank}` : '';
                  const bestPartner = row.bestPartnerId ? playersById.get(row.bestPartnerId) : null;
                  return `
                    <tr class="standings-row" data-rank-dplayer="${row.playerId}">
                      <td class="col-rank">
                        <span class="rank-badge ${posClass} tabular">${row.rank}</span>
                      </td>
                      <td class="col-player">
                        <div class="player-cell">
                          ${renderAvatar(row, 'avatar-sm')}
                          <div class="player-cell-meta">
                            <span class="player-cell-name">${escapeHtml(row.name)}</span>
                            ${
                              bestPartner
                                ? `<span class="player-cell-sub">🤝 ${escapeHtml(getShortName(bestPartner.name))}</span>`
                                : ''
                            }
                          </div>
                        </div>
                      </td>
                      <td class="tabular">${row.played}</td>
                      <td class="tabular">${row.wins}</td>
                      <td class="tabular">${row.losses}</td>
                      <td class="tabular ${diffClass}">${formatDiff(row.pointDiff)}</td>
                      <td class="tabular">${row.winRate}%</td>
                      <td class="col-pts">
                        <span class="pts-pill tabular">${row.championshipPoints}</span>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  };

  const frozenBannerHtml = isFrozen
    ? `
      <div class="season-doubles-strip">
        <div>
          <strong>❄️ Modo Duplas Congelado (${escapeHtml(state?.season?.currentEditionLabel || '1ª Edição')})</strong>
          <span>Novas partidas liberadas em 04/01/2027. Ranking e confrontos da edição continuam abertos!</span>
        </div>
        <button type="button" id="doubles-retro-btn" class="btn btn-sm btn-accent">✨ Retrospectiva</button>
      </div>
    `
    : '';

  container.innerHTML = `
    ${frozenBannerHtml}

    <section id="period-filter-slot" class="period-filter-bar" hidden></section>

    <div class="section-toolbar">
      <div>
        <h2 class="card-title">Modo Dupla (${matches.length} jogo${matches.length === 1 ? '' : 's'})</h2>
        <p class="card-subtitle">Monte as duplas na hora • Química, confrontos e ranking</p>
      </div>
      <div style="display:flex;gap:8px;">
        ${
          !isFrozen
            ? '<button type="button" id="doubles-new-match-home-btn" class="btn btn-sm btn-accent">+ Dupla</button>'
            : ''
        }
      </div>
    </div>

    <div class="segmented" role="tablist" aria-label="Visão de duplas">
      <button type="button" class="segmented-btn ${subTab === 'teams' ? 'is-active' : ''}" data-doubles-subtab="teams">
        Duplas & Confrontos
      </button>
      <button type="button" class="segmented-btn ${subTab === 'ranking' ? 'is-active' : ''}" data-doubles-subtab="ranking">
        Ranking Individual (Modo Duplas)
      </button>
    </div>

    ${subTab === 'ranking' ? renderIndividualRankingSection() : renderTeamsSection()}
  `;

  container.querySelector('#doubles-retro-btn')?.addEventListener('click', () => {
    onOpenRetrospective?.();
  });

  container.querySelector('#doubles-new-match-home-btn')?.addEventListener('click', () => {
    onOpenNewDoublesMatch?.();
  });

  container.querySelectorAll('[data-doubles-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onUiStateChange({ doublesSubTab: btn.dataset.doublesSubtab });
    });
  });

  const searchInput = container.querySelector('#doubles-player-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      onUiStateChange({
        doublesSearch: searchInput.value,
        doublesSelectedPlayerId: null,
      });
    });
  }

  container.querySelector('#doubles-search-clear')?.addEventListener('click', () => {
    onUiStateChange({ doublesSearch: '', doublesSelectedPlayerId: null });
  });

  container.querySelector('#clear-doubles-player-btn')?.addEventListener('click', () => {
    onUiStateChange({ doublesSearch: '', doublesSelectedPlayerId: null });
  });

  container.querySelectorAll('[data-filter-dplayer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.filterDplayer);
      const isSame = selectedPlayerId === id;
      onUiStateChange({
        doublesSelectedPlayerId: isSame ? null : id,
        doublesSearch: '',
      });
    });
  });

  container.querySelectorAll('[data-open-team]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onOpenTeamModal?.(btn.dataset.openTeam);
    });
  });

  container.querySelectorAll('[data-rank-dplayer]').forEach((rowEl) => {
    rowEl.addEventListener('click', () => {
      const id = Number(rowEl.dataset.rankDplayer);
      onUiStateChange({
        doublesSubTab: 'teams',
        doublesSelectedPlayerId: id,
        doublesSearch: '',
      });
    });
  });

  container.querySelectorAll('[data-recent-edit-dmatch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const match = matches.find((m) => m.id === Number(btn.dataset.recentEditDmatch));
      if (match) onEditDoublesMatch?.(match);
    });
  });

  container.querySelectorAll('[data-recent-del-dmatch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const match = matches.find((m) => m.id === Number(btn.dataset.recentDelDmatch));
      if (match) onDeleteDoublesMatch?.(match);
    });
  });
}
