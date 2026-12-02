import { escapeHtml, formatDiff, renderAvatar } from '../format.js';

function renderPlayersGrid({ filtered, totalCount, state }) {
  if (filtered.length === 0) {
    return `
      <div class="card">
        <div class="empty-state">
          <strong>Nenhum jogador encontrado</strong>
          ${
            totalCount === 0
              ? 'Adicione o primeiro jogador tocando em "+ Jogador".'
              : 'Limpe a busca ou cadastre um novo jogador.'
          }
        </div>
      </div>
    `;
  }

  return `
    <div class="player-grid">
      ${filtered
        .map(
          (player) => `
            <article class="player-card ${player.active ? '' : 'is-inactive'}">
              <div class="player-card-main" data-player-detail="${player.id}">
                ${renderAvatar(player, 'avatar-lg')}
                <div class="player-card-info">
                  <div class="player-card-name">
                    ${escapeHtml(player.name)}
                  </div>
                  <div class="player-card-sub">
                    ${player.nickname ? `<span>"${escapeHtml(player.nickname)}"</span>` : ''}
                    ${
                      player.rank
                        ? `<span class="tabular">#${player.rank} • ${player.championshipPoints} pts</span>`
                        : ''
                    }
                    <span class="tabular">${player.wins}V-${player.losses}D (${formatDiff(player.pointDiff)})</span>
                    ${!player.active ? '<span class="status-badge">Inativo</span>' : ''}
                  </div>
                </div>
              </div>
              <div class="player-card-actions">
                <button
                  type="button"
                  class="icon-btn"
                  data-edit-player="${player.id}"
                  aria-label="Editar ${escapeHtml(player.name)}"
                  title="Editar jogador"
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 20h9"/>
                    <path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/>
                  </svg>
                </button>
                <button
                  type="button"
                  class="icon-btn icon-btn-danger"
                  data-delete-player="${player.id}"
                  aria-label="Excluir ${escapeHtml(player.name)}"
                  title="Excluir jogador"
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="3 6 5 6 21 6"/>
                    <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>
                    <path d="M10 11v6"/>
                    <path d="M14 11v6"/>
                    <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/>
                  </svg>
                </button>
              </div>
            </article>
          `,
        )
        .join('')}
    </div>
  `;
}

export function renderPlayersView({
  container,
  state,
  uiState,
  onSearchChange,
  onQuickAddPlayer,
  onOpenNewPlayer,
  onOpenEditPlayer,
  onOpenDeletePlayer,
  onOpenPlayerDetail,
}) {
  const activeCount = state.players.filter((p) => p.active).length;

  const filterPlayers = (rawQuery) => {
    const query = (rawQuery || '').trim().toLocaleLowerCase('pt-BR');
    return state.players.filter((p) => {
      if (!query) return true;
      return (
        p.name.toLocaleLowerCase('pt-BR').includes(query) ||
        (p.nickname || '').toLocaleLowerCase('pt-BR').includes(query)
      );
    });
  };

  container.innerHTML = `
    <div class="section-toolbar">
      <div>
        <h2 class="card-title">Jogadores (${state.players.length})</h2>
        <p class="card-subtitle">${activeCount} ativos • toque no card para ver confronto direto</p>
      </div>
      <button type="button" id="new-player-btn" class="btn btn-sm btn-secondary">+ Completo</button>
    </div>

    <form id="quick-add-player-form" class="quick-add-row">
      <input
        type="text"
        id="quick-add-name"
        class="input"
        minlength="2"
        maxlength="50"
        placeholder="Adicionar jogador rápido (nome)..."
        required
      />
      <button type="submit" class="btn btn-primary">+ Adicionar</button>
    </form>

    <div class="field-group">
      <input
        type="search"
        id="player-search-input"
        class="input"
        placeholder="Filtrar lista..."
        value="${escapeHtml(uiState.playerSearch || '')}"
      />
    </div>

    <div id="players-list-region"></div>
  `;

  const listRegion = container.querySelector('#players-list-region');

  const bindListEvents = () => {
    listRegion.querySelectorAll('[data-player-detail]').forEach((el) => {
      el.addEventListener('click', () => onOpenPlayerDetail(Number(el.dataset.playerDetail)));
    });

    listRegion.querySelectorAll('[data-edit-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const player = state.players.find((p) => p.id === Number(btn.dataset.editPlayer));
        if (player) onOpenEditPlayer(player);
      });
    });

    listRegion.querySelectorAll('[data-delete-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const player = state.players.find((p) => p.id === Number(btn.dataset.deletePlayer));
        if (player) onOpenDeletePlayer(player);
      });
    });
  };

  const renderListOnly = (query) => {
    listRegion.innerHTML = renderPlayersGrid({
      filtered: filterPlayers(query),
      totalCount: state.players.length,
      state,
    });
    bindListEvents();
  };

  renderListOnly(uiState.playerSearch || '');

  container.querySelector('#new-player-btn').addEventListener('click', onOpenNewPlayer);

  const quickForm = container.querySelector('#quick-add-player-form');
  const quickNameInput = container.querySelector('#quick-add-name');
  quickForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = quickNameInput.value.trim();
    if (!name) return;
    await onQuickAddPlayer(name);
  });

  const searchInput = container.querySelector('#player-search-input');
  searchInput.addEventListener('input', () => {
    onSearchChange(searchInput.value);
    renderListOnly(searchInput.value);
  });
}
