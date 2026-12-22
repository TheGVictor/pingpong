import { escapeHtml, formatDateTime, formatDiff, getShortName, renderAvatar } from '../format.js';
import { renderDoublesAvatars } from './doublesModals.js';
import { resolveSeasonTop3 } from './seasonModals.js';

function formatEditionSpan(startedAt, endedAt) {
  const fmt = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('pt-BR');
  };
  const s = fmt(startedAt);
  const e = fmt(endedAt);
  if (s && e && s !== e) return `${s} – ${e}`;
  return e || s || 'Edição concluída';
}

export function renderEditionsView({
  container,
  state,
  uiState,
  onUiStateChange,
  onOpenEditionRetrospective,
  onOpenArchivedPlayerHistory,
  onOpenArchivedTeamModal,
}) {
  const editions = Array.isArray(state?.editions) ? state.editions : [];
  if (editions.length === 0) {
    container.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <strong>Nenhuma edição anterior arquivada ainda</strong>
          <p style="margin:6px 0 0;">Quando a edição atual for encerrada, todos os campeões, rankings, placares e retrospectivas ficam salvos nesta aba.</p>
        </div>
      </div>
    `;
    return;
  }

  const selectedId =
    editions.some((e) => Number(e.id) === Number(uiState.selectedEditionId))
      ? Number(uiState.selectedEditionId)
      : Number(editions[0].id);

  const selectedSummary = editions.find((e) => Number(e.id) === selectedId) || editions[0];
  const fullEdition = uiState.loadedEditions?.get(selectedId) || null;
  const subTab = uiState.subTab || 'ranking';
  const matchModeFilter = uiState.matchFilter || 'all';
  const searchQuery = uiState.searchQuery || '';

  const effectiveState = fullEdition || {
    ...selectedSummary,
    standings: [],
    players: [],
    matches: [],
    doublesMatches: [],
    doublesStandings: [],
    doublesTeams: [],
  };

  const top3 = resolveSeasonTop3({
    season: { top3: selectedSummary.top3 },
    players: effectiveState.players || [],
    standings: effectiveState.standings || [],
  });
  const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };

  const podiumOrder = [
    top3.find((p) => p.rank === 2) || top3[1] || null,
    top3.find((p) => p.rank === 1) || top3[0] || null,
    top3.find((p) => p.rank === 3) || top3[2] || null,
  ].filter(Boolean);

  const podiumHtml =
    podiumOrder.length === 0
      ? ''
      : `
        <div class="home-podium-row">
          ${podiumOrder
            .map((p) => {
              const isChamp = p.rank === 1;
              return `
                <button
                  type="button"
                  class="home-podium-slot rank-${p.rank} ${isChamp ? 'is-champion' : ''}"
                  data-edition-player="${p.playerId}"
                  title="Ver jogos de ${escapeHtml(p.name)} na ${escapeHtml(selectedSummary.label)}"
                >
                  <span class="home-podium-medal" aria-hidden="true">${medals[p.rank] || '🏅'}</span>
                  ${renderAvatar(p, isChamp ? 'avatar-lg' : 'avatar-md')}
                  <span class="home-podium-name">${escapeHtml(getShortName(p.name))}</span>
                  <span class="home-podium-pts tabular">${p.championshipPoints} pts</span>
                  <span class="home-podium-sub tabular">${p.wins}V-${p.losses}D (${p.winRate}%)</span>
                </button>
              `;
            })
            .join('')}
        </div>
      `;

  let bodyHtml = '';
  if (uiState.error) {
    bodyHtml = `
      <div class="card">
        <div class="empty-state">
          <strong>Não foi possível carregar os detalhes desta edição</strong>
          <p style="margin:6px 0 12px;">${escapeHtml(uiState.error)}</p>
          <button type="button" id="editions-retry-btn" class="btn btn-primary btn-sm">Tentar novamente</button>
        </div>
      </div>
    `;
  } else if (!fullEdition) {
    bodyHtml = `
      <div class="card">
        <div class="loading-state">Carregando ranking e placares da ${escapeHtml(selectedSummary.label)}...</div>
      </div>
    `;
  } else if (subTab === 'doubles') {
    const teams = fullEdition.doublesTeams || [];
    const dStandings = fullEdition.doublesStandings || [];
    const playersById = new Map((fullEdition.players || []).map((p) => [p.id, p]));

    bodyHtml = `
      ${
        teams.length === 0
          ? `<div class="card"><div class="empty-state"><strong>Nenhuma partida de dupla nesta edição</strong></div></div>`
          : `
            <div class="doubles-teams-grid">
              ${teams
                .map((team) => {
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
                    <button type="button" class="doubles-team-card" data-edition-team="${escapeHtml(team.teamKey)}">
                      <div class="doubles-team-card-left">
                        ${renderDoublesAvatars(p1, p2, 'avatar-lg')}
                        <div class="doubles-team-info">
                          <div class="doubles-team-names">${escapeHtml(titleLabel)}</div>
                          ${team.customName ? `<div class="doubles-team-members">${escapeHtml(membersLabel)}</div>` : ''}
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
                })
                .join('')}
            </div>

            <div class="card">
              <div class="card-header">
                <div>
                  <h3 class="card-title">Ranking Individual (Duplas)</h3>
                </div>
              </div>
              <div class="table-wrap" style="margin:0 -16px;">
                <table class="standings-table">
                  <thead>
                    <tr>
                      <th class="col-rank">#</th>
                      <th class="col-player">Jogador</th>
                      <th>J</th>
                      <th>V</th>
                      <th>D</th>
                      <th>SP</th>
                      <th>%</th>
                      <th class="col-pts">PTS</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${dStandings
                      .map((row) => {
                        const playerObj = playersById.get(row.playerId) || row;
                        const diffClass =
                          row.pointDiff > 0 ? 'diff-pos' : row.pointDiff < 0 ? 'diff-neg' : 'diff-zero';
                        const posClass = row.rank <= 3 ? `pos-${row.rank}` : '';
                        return `
                          <tr class="standings-row" data-edition-player="${row.playerId}">
                            <td class="col-rank"><span class="rank-badge ${posClass} tabular">${row.rank}</span></td>
                            <td class="col-player">
                              <div class="player-cell">
                                ${renderAvatar(playerObj, 'avatar-sm')}
                                <span class="player-cell-name">${escapeHtml(row.name)}</span>
                              </div>
                            </td>
                            <td class="tabular">${row.played}</td>
                            <td class="tabular">${row.wins}</td>
                            <td class="tabular">${row.losses}</td>
                            <td class="tabular ${diffClass}">${formatDiff(row.pointDiff)}</td>
                            <td class="tabular">${row.winRate}%</td>
                            <td class="col-pts"><span class="pts-pill tabular">${row.championshipPoints}</span></td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>
          `
      }
    `;
  } else if (subTab === 'matches') {
    const q = searchQuery.trim().toLocaleLowerCase('pt-BR');
    const x1Rows = (fullEdition.matches || []).map((m) => ({
      type: 'x1',
      playedAt: m.playedAt,
      id: m.id,
      leftLabel: m.player1Name,
      rightLabel: m.player2Name,
      score1: m.score1,
      score2: m.score2,
      notes: m.notes || '',
      isChallenge: Boolean(m.isChallenge),
      p1Id: m.player1Id,
    }));
    const dRows = (fullEdition.doublesMatches || []).map((m) => ({
      type: 'doubles',
      playedAt: m.playedAt,
      id: m.id,
      leftLabel: m.team1CustomName || `${getShortName(m.team1Player1Name)} & ${getShortName(m.team1Player2Name)}`,
      rightLabel: m.team2CustomName || `${getShortName(m.team2Player1Name)} & ${getShortName(m.team2Player2Name)}`,
      score1: m.score1,
      score2: m.score2,
      notes: m.notes || '',
      isChallenge: false,
      teamKey: m.team1Key,
    }));

    let combined = [];
    if (matchModeFilter !== 'doubles') combined.push(...x1Rows);
    if (matchModeFilter !== 'x1') combined.push(...dRows);
    combined.sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt) || b.id - a.id);

    if (q) {
      combined = combined.filter(
        (row) =>
          row.leftLabel.toLocaleLowerCase('pt-BR').includes(q) ||
          row.rightLabel.toLocaleLowerCase('pt-BR').includes(q) ||
          row.notes.toLocaleLowerCase('pt-BR').includes(q),
      );
    }

    bodyHtml = `
      <div class="doubles-search-box">
        <div class="doubles-search-input-wrap">
          <input
            type="search"
            id="edition-matches-search"
            class="input"
            placeholder="🔍 Buscar jogador ou observação nos placares..."
            value="${escapeHtml(searchQuery)}"
          />
          ${searchQuery ? '<button type="button" id="edition-search-clear" class="doubles-clear-btn" aria-label="Limpar">✕</button>' : ''}
        </div>
        <div class="period-pills-row">
          <button type="button" class="period-pill ${matchModeFilter === 'all' ? 'is-active' : ''}" data-ed-match-filter="all">Todos (${x1Rows.length + dRows.length})</button>
          <button type="button" class="period-pill ${matchModeFilter === 'x1' ? 'is-active' : ''}" data-ed-match-filter="x1">🏓 X1 (${x1Rows.length})</button>
          <button type="button" class="period-pill ${matchModeFilter === 'doubles' ? 'is-active' : ''}" data-ed-match-filter="doubles">👥 Duplas (${dRows.length})</button>
        </div>
      </div>

      ${
        combined.length === 0
          ? `<div class="card"><div class="empty-state"><strong>Nenhuma partida encontrada</strong></div></div>`
          : `
            <div class="card">
              <div class="history-list" style="padding:10px 14px;">
                ${combined
                  .map((row) => {
                    const leftWon = row.score1 > row.score2;
                    const badge =
                      row.type === 'doubles'
                        ? '👥 Dupla'
                        : row.isChallenge
                          ? '⚔️ Desafio X1'
                          : '🏓 X1';
                    return `
                      <div class="history-match-row">
                        <div class="history-match-left">
                          <div class="history-match-info">
                            <div class="history-match-opp">
                              <span class="${leftWon ? 'diff-pos' : ''}">${escapeHtml(row.leftLabel)}</span>
                              <span style="color:var(--text-muted);font-weight:500;"> × </span>
                              <span class="${!leftWon ? 'diff-pos' : ''}">${escapeHtml(row.rightLabel)}</span>
                            </div>
                            <div class="history-match-sub">
                              ${badge} • ${escapeHtml(formatDateTime(row.playedAt))}${row.notes ? ` • ${escapeHtml(row.notes)}` : ''}
                            </div>
                          </div>
                        </div>
                        <div class="history-match-right">
                          <span class="history-score-pill is-neutral tabular">${row.score1} × ${row.score2}</span>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
      }
    `;
  } else {
    const standings = fullEdition.standings || [];
    const playersById = new Map((fullEdition.players || []).map((p) => [p.id, p]));
    bodyHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Classificação Final • X1</h3>
            <p class="card-subtitle">Toque em qualquer jogador para ver seus jogos e estatísticas desta edição</p>
          </div>
        </div>
        <div class="table-wrap" style="margin:0 -16px;">
          <table class="standings-table">
            <thead>
              <tr>
                <th class="col-rank">#</th>
                <th class="col-player">Jogador</th>
                <th>J</th>
                <th>V</th>
                <th>D</th>
                <th>SP</th>
                <th>%</th>
                <th class="col-pts">PTS</th>
              </tr>
            </thead>
            <tbody>
              ${standings
                .map((row) => {
                  const playerObj = playersById.get(row.playerId) || row;
                  const diffClass =
                    row.pointDiff > 0 ? 'diff-pos' : row.pointDiff < 0 ? 'diff-neg' : 'diff-zero';
                  const posClass = row.rank <= 3 && row.played > 0 ? `pos-${row.rank}` : '';
                  return `
                    <tr class="standings-row" data-edition-player="${row.playerId}">
                      <td class="col-rank"><span class="rank-badge ${posClass} tabular">${row.rank}</span></td>
                      <td class="col-player">
                        <div class="player-cell">
                          ${renderAvatar(playerObj, 'avatar-sm')}
                          <span class="player-cell-name">${escapeHtml(row.name)}</span>
                        </div>
                      </td>
                      <td class="tabular">${row.played}</td>
                      <td class="tabular">${row.wins}</td>
                      <td class="tabular">${row.losses}</td>
                      <td class="tabular ${diffClass}">${formatDiff(row.pointDiff)}</td>
                      <td class="tabular">${row.winRate}%</td>
                      <td class="col-pts"><span class="pts-pill tabular">${row.championshipPoints}</span></td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="period-pills-row" role="tablist" aria-label="Selecionar edição encerrada">
      ${editions
        .map(
          (ed) => `
            <button
              type="button"
              role="tab"
              aria-selected="${Number(ed.id) === selectedId ? 'true' : 'false'}"
              class="period-pill ${Number(ed.id) === selectedId ? 'is-active' : ''}"
              data-select-edition="${ed.id}"
            >
              🏛️ ${escapeHtml(ed.label)}
            </button>
          `,
        )
        .join('')}
    </div>

    <section class="edition-archive-hero">
      <div class="edition-archive-top">
        <div>
          <span class="season-pill-badge">📜 EDIÇÃO ARQUIVADA</span>
          <h2 class="edition-archive-title">${escapeHtml(selectedSummary.label)}</h2>
          <p class="edition-archive-sub tabular">
            ${escapeHtml(formatEditionSpan(selectedSummary.startedAt, selectedSummary.endedAt))} • ${selectedSummary.totalMatches} jogos X1 • ${selectedSummary.totalDoublesMatches} jogos Duplas
          </p>
        </div>
        <button type="button" id="edition-retro-btn" class="btn btn-sm btn-accent">
          ✨ Retrospectiva
        </button>
      </div>
      ${podiumHtml}
    </section>

    <div class="segmented" role="tablist" aria-label="Visualizar dados da edição">
      <button type="button" class="segmented-btn ${subTab === 'ranking' ? 'is-active' : ''}" data-ed-subtab="ranking">
        🏆 Ranking X1
      </button>
      <button type="button" class="segmented-btn ${subTab === 'doubles' ? 'is-active' : ''}" data-ed-subtab="doubles">
        👥 Duplas (${selectedSummary.totalDoublesMatches})
      </button>
      <button type="button" class="segmented-btn ${subTab === 'matches' ? 'is-active' : ''}" data-ed-subtab="matches">
        📋 Placares (${selectedSummary.totalMatches + selectedSummary.totalDoublesMatches})
      </button>
    </div>

    ${bodyHtml}
  `;

  container.querySelectorAll('[data-select-edition]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onUiStateChange({
        selectedEditionId: Number(btn.dataset.selectEdition),
        error: '',
      });
    });
  });

  container.querySelector('#editions-retry-btn')?.addEventListener('click', () => {
    onUiStateChange({ error: '', retryTick: (uiState.retryTick || 0) + 1 });
  });

  container.querySelectorAll('[data-ed-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onUiStateChange({ subTab: btn.dataset.edSubtab });
    });
  });

  container.querySelectorAll('[data-ed-match-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onUiStateChange({ matchFilter: btn.dataset.edMatchFilter });
    });
  });

  const searchInput = container.querySelector('#edition-matches-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      onUiStateChange({ searchQuery: searchInput.value });
    });
  }
  container.querySelector('#edition-search-clear')?.addEventListener('click', () => {
    onUiStateChange({ searchQuery: '' });
  });

  container.querySelector('#edition-retro-btn')?.addEventListener('click', () => {
    onOpenEditionRetrospective?.(fullEdition || effectiveState, selectedSummary.label);
  });

  container.querySelectorAll('[data-edition-player]').forEach((el) => {
    el.addEventListener('click', () => {
      if (!fullEdition) return;
      onOpenArchivedPlayerHistory?.(fullEdition, Number(el.dataset.editionPlayer));
    });
  });

  container.querySelectorAll('[data-edition-team]').forEach((el) => {
    el.addEventListener('click', () => {
      if (!fullEdition) return;
      onOpenArchivedTeamModal?.(fullEdition, el.dataset.editionTeam);
    });
  });
}
