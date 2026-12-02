import { escapeHtml, formatDateTime, getShortName, renderAvatar } from '../format.js';

function renderMatchCard(match, playersById, settings) {
  const p1 = playersById.get(match.player1Id) || {
    name: match.player1Name,
    color: match.player1Color,
  };
  const p2 = playersById.get(match.player2Id) || {
    name: match.player2Name,
    color: match.player2Color,
  };
  const p1Won = match.score1 > match.score2;

  return `
    <article class="match-card">
      <div class="match-card-top">
        <span>${escapeHtml(formatDateTime(match.playedAt))}</span>
        ${match.notes ? `<span class="match-note">${escapeHtml(match.notes)}</span>` : ''}
      </div>

      <div class="match-duel">
        <div class="match-side ${p1Won ? 'is-winner' : ''}">
          ${renderAvatar(p1, 'avatar-sm')}
          <div class="match-side-info">
            <span class="match-player-name">${escapeHtml(p1.name)}</span>
            ${p1Won ? `<span class="win-tag">+${settings.pointsPerWin} pts</span>` : ''}
          </div>
        </div>

        <div class="match-scorebox tabular" aria-label="Placar ${match.score1} a ${match.score2}">
          <span class="${p1Won ? 'is-winning-score' : ''}">${match.score1}</span>
          <span class="score-sep">×</span>
          <span class="${!p1Won ? 'is-winning-score' : ''}">${match.score2}</span>
        </div>

        <div class="match-side is-right ${!p1Won ? 'is-winner' : ''}">
          ${renderAvatar(p2, 'avatar-sm')}
          <div class="match-side-info">
            <span class="match-player-name">${escapeHtml(p2.name)}</span>
            ${!p1Won ? `<span class="win-tag">+${settings.pointsPerWin} pts</span>` : ''}
          </div>
        </div>
      </div>

      <div class="match-card-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-edit-match="${match.id}">
          Editar
        </button>
        <button type="button" class="btn btn-sm btn-danger-outline" data-delete-match="${match.id}">
          Excluir
        </button>
      </div>
    </article>
  `;
}

function renderHistorySubtab({ state, uiState, playersById }) {
  const { players, matches, settings } = state;
  const filter1 = uiState.historyFilterPlayer1 || '';
  const filter2 = uiState.historyFilterPlayer2 || '';

  const filtered = matches.filter((m) => {
    const p1 = Number(filter1);
    const p2 = Number(filter2);
    if (p1 && p2 && p1 !== p2) {
      return (
        (m.player1Id === p1 && m.player2Id === p2) ||
        (m.player1Id === p2 && m.player2Id === p1)
      );
    }
    if (p1) return m.player1Id === p1 || m.player2Id === p1;
    if (p2) return m.player1Id === p2 || m.player2Id === p2;
    return true;
  });

  const playerOptions = players
    .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
    .join('');

  return `
    <div class="card" style="padding: 12px;">
      <div class="filter-row">
        <div class="field-group">
          <label class="field-label" for="history-filter-1">Jogador 1</label>
          <select id="history-filter-1" class="select">
            <option value="">Todos</option>
            ${playerOptions}
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="history-filter-2">Adversário (opcional)</label>
          <select id="history-filter-2" class="select">
            <option value="">Qualquer um</option>
            ${playerOptions}
          </select>
        </div>
      </div>
    </div>

    ${
      filtered.length === 0
        ? `
          <div class="card">
            <div class="empty-state">
              <strong>Nenhuma partida encontrada</strong>
              ${
                matches.length === 0
                  ? 'Toque em "+ Placar" para registrar o primeiro confronto do campeonato.'
                  : 'Tente limpar os filtros para ver todas as partidas.'
              }
            </div>
          </div>
        `
        : `<div class="match-list">${filtered.map((m) => renderMatchCard(m, playersById, settings)).join('')}</div>`
    }
  `;
}

function renderPendingSubtab({ state }) {
  const { pairings } = state;
  const pct =
    pairings.totalPairs > 0
      ? Math.round((pairings.completedPairs / pairings.totalPairs) * 100)
      : 0;

  return `
    <div class="card progress-card">
      <div class="progress-header">
        <span>Progresso Todos contra Todos</span>
        <span class="tabular">${pairings.completedPairs} / ${pairings.totalPairs} (${pct}%)</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width: ${pct}%"></div>
      </div>
    </div>

    ${
      pairings.pending.length === 0
        ? `
          <div class="card">
            <div class="empty-state">
              <strong>Todos os confrontos já aconteceram!</strong>
              Todos os jogadores ativos já se enfrentaram pelo menos uma vez. Você pode continuar registrando revanches livremente.
            </div>
          </div>
        `
        : `
          <div class="match-list">
            ${pairings.pending
              .map(
                (pair) => `
                  <div class="pending-item">
                    <div class="pending-names">
                      ${renderAvatar({ name: pair.player1Name, color: pair.player1Color }, 'avatar-sm')}
                      <span>${escapeHtml(getShortName(pair.player1Name))}</span>
                      <span class="vs-chip">vs</span>
                      ${renderAvatar({ name: pair.player2Name, color: pair.player2Color }, 'avatar-sm')}
                      <span>${escapeHtml(getShortName(pair.player2Name))}</span>
                    </div>
                    <button
                      type="button"
                      class="btn btn-sm btn-accent"
                      data-play-pair="${pair.player1Id}:${pair.player2Id}"
                    >
                      Jogar
                    </button>
                  </div>
                `,
              )
              .join('')}
          </div>
        `
    }
  `;
}

function renderH2HSubtab({ state, uiState, playersById }) {
  const { players, matches, settings } = state;
  if (players.length < 2) {
    return `
      <div class="card">
        <div class="empty-state">
          <strong>Jogadores insuficientes</strong>
          Cadastre pelo menos 2 jogadores para comparar confrontos diretos.
        </div>
      </div>
    `;
  }

  const pAId = Number(uiState.h2hPlayerA) || players[0].id;
  const fallbackB = players.find((p) => p.id !== pAId)?.id || players[0].id;
  const pBId = Number(uiState.h2hPlayerB) && Number(uiState.h2hPlayerB) !== pAId
    ? Number(uiState.h2hPlayerB)
    : fallbackB;

  const pA = playersById.get(pAId);
  const pB = playersById.get(pBId);

  const duelMatches = matches.filter(
    (m) =>
      (m.player1Id === pAId && m.player2Id === pBId) ||
      (m.player1Id === pBId && m.player2Id === pAId),
  );

  let winsA = 0;
  let winsB = 0;
  let ptsA = 0;
  let ptsB = 0;
  for (const m of duelMatches) {
    const sA = m.player1Id === pAId ? m.score1 : m.score2;
    const sB = m.player1Id === pAId ? m.score2 : m.score1;
    ptsA += sA;
    ptsB += sB;
    if (sA > sB) winsA += 1;
    else winsB += 1;
  }

  const options = players
    .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
    .join('');

  // Compact H2H matrix among active players
  const active = players.filter((p) => p.active);
  const matrixWins = new Map();
  for (const m of matches) {
    const winner = m.score1 > m.score2 ? m.player1Id : m.player2Id;
    const loser = m.score1 > m.score2 ? m.player2Id : m.player1Id;
    const key = `${winner}:${loser}`;
    matrixWins.set(key, (matrixWins.get(key) ?? 0) + 1);
  }

  const matrixHtml =
    active.length >= 2
      ? `
        <section class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Matriz de Vitórias (Linha × Coluna)</h3>
              <p class="card-subtitle">Mostra quantas vezes o jogador da linha venceu o da coluna</p>
            </div>
          </div>
          <div class="table-wrap">
            <table class="matrix-table">
              <thead>
                <tr>
                  <th>Jogador</th>
                  ${active.map((p) => `<th title="${escapeHtml(p.name)}">${escapeHtml(getShortName(p.name))}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${active
                  .map(
                    (rowP) => `
                      <tr>
                        <td>${escapeHtml(getShortName(rowP.name))}</td>
                        ${active
                          .map((colP) => {
                            if (rowP.id === colP.id) {
                              return '<td class="matrix-self">—</td>';
                            }
                            const w = matrixWins.get(`${rowP.id}:${colP.id}`) ?? 0;
                            const l = matrixWins.get(`${colP.id}:${rowP.id}`) ?? 0;
                            if (w === 0 && l === 0) return '<td class="diff-zero">0×0</td>';
                            return `<td class="tabular ${w > l ? 'diff-pos' : w < l ? 'diff-neg' : ''}">${w}×${l}</td>`;
                          })
                          .join('')}
                      </tr>
                    `,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      `
      : '';

  return `
    <section class="card" style="padding: 12px;">
      <div class="filter-row">
        <div class="field-group">
          <label class="field-label" for="h2h-a">Jogador A</label>
          <select id="h2h-a" class="select">${options}</select>
        </div>
        <div class="field-group">
          <label class="field-label" for="h2h-b">Jogador B</label>
          <select id="h2h-b" class="select">${options}</select>
        </div>
      </div>

      <div class="h2h-banner">
        <div>
          <div class="h2h-sub">${escapeHtml(getShortName(pA?.name))}</div>
          <div class="h2h-big tabular">${winsA}</div>
          <div class="h2h-sub tabular">${ptsA} pts marcados</div>
        </div>
        <div>
          <div class="h2h-sub">Confrontos</div>
          <div class="h2h-big tabular">${duelMatches.length}</div>
          <button type="button" class="btn btn-sm btn-accent" style="margin-top:6px" data-play-pair="${pAId}:${pBId}">
            + Jogar
          </button>
        </div>
        <div>
          <div class="h2h-sub">${escapeHtml(getShortName(pB?.name))}</div>
          <div class="h2h-big tabular">${winsB}</div>
          <div class="h2h-sub tabular">${ptsB} pts marcados</div>
        </div>
      </div>
    </section>

    ${
      duelMatches.length > 0
        ? `<div class="match-list">${duelMatches.map((m) => renderMatchCard(m, playersById, settings)).join('')}</div>`
        : ''
    }

    ${matrixHtml}
  `;
}

export function renderMatchesView({
  container,
  state,
  uiState,
  onSubtabChange,
  onFilterChange,
  onOpenMatchModal,
  onOpenDeleteMatch,
}) {
  const playersById = new Map(state.players.map((p) => [p.id, p]));
  const subtab = uiState.matchesSubtab || 'history';

  let bodyHtml = '';
  if (subtab === 'history') {
    bodyHtml = renderHistorySubtab({ state, uiState, playersById });
  } else if (subtab === 'pending') {
    bodyHtml = renderPendingSubtab({ state });
  } else {
    bodyHtml = renderH2HSubtab({ state, uiState, playersById });
  }

  container.innerHTML = `
    <div class="section-toolbar">
      <div class="segmented" style="flex:1;" role="tablist">
        <button type="button" class="segmented-btn ${subtab === 'history' ? 'is-active' : ''}" data-subtab="history">
          Histórico (${state.matches.length})
        </button>
        <button type="button" class="segmented-btn ${subtab === 'pending' ? 'is-active' : ''}" data-subtab="pending">
          Faltam (${state.pairings.pending.length})
        </button>
        <button type="button" class="segmented-btn ${subtab === 'h2h' ? 'is-active' : ''}" data-subtab="h2h">
          Confrontos
        </button>
      </div>
    </div>
    ${bodyHtml}
  `;

  container.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => onSubtabChange(btn.dataset.subtab));
  });

  const f1 = container.querySelector('#history-filter-1');
  const f2 = container.querySelector('#history-filter-2');
  if (f1) {
    f1.value = uiState.historyFilterPlayer1 || '';
    f1.addEventListener('change', () =>
      onFilterChange({ historyFilterPlayer1: f1.value }),
    );
  }
  if (f2) {
    f2.value = uiState.historyFilterPlayer2 || '';
    f2.addEventListener('change', () =>
      onFilterChange({ historyFilterPlayer2: f2.value }),
    );
  }

  const h2hA = container.querySelector('#h2h-a');
  const h2hB = container.querySelector('#h2h-b');
  if (h2hA && h2hB) {
    const pAId = Number(uiState.h2hPlayerA) || state.players[0]?.id;
    const fallbackB = state.players.find((p) => p.id !== pAId)?.id || state.players[0]?.id;
    const pBId = Number(uiState.h2hPlayerB) && Number(uiState.h2hPlayerB) !== pAId
      ? Number(uiState.h2hPlayerB)
      : fallbackB;
    h2hA.value = String(pAId);
    h2hB.value = String(pBId);
    h2hA.addEventListener('change', () => onFilterChange({ h2hPlayerA: h2hA.value }));
    h2hB.addEventListener('change', () => onFilterChange({ h2hPlayerB: h2hB.value }));
  }

  container.querySelectorAll('[data-edit-match]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.editMatch);
      const match = state.matches.find((m) => m.id === id);
      if (match) onOpenMatchModal({ match });
    });
  });

  container.querySelectorAll('[data-delete-match]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.deleteMatch);
      const match = state.matches.find((m) => m.id === id);
      if (match) onOpenDeleteMatch(match);
    });
  });

  container.querySelectorAll('[data-play-pair]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [p1, p2] = btn.dataset.playPair.split(':').map(Number);
      onOpenMatchModal({ player1Id: p1, player2Id: p2 });
    });
  });
}
