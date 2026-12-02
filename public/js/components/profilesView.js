import { escapeHtml, renderAvatar } from '../format.js';

export function renderProfilesView({
  container,
  state,
  onOpenPlayerHistory,
  onOpenNewPlayer,
  onOpenMatchModal,
}) {
  const { players, standings, matches } = state;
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
              const played = stats?.played ?? player.played ?? 0;
              const wins = stats?.wins ?? player.wins ?? 0;
              const losses = stats?.losses ?? player.losses ?? 0;
              const rank = stats?.rank ?? player.rank;
              const rankClass =
                hasMatches && rank && rank <= 3 && player.active ? `pos-${rank}` : '';

              return `
                <button
                  type="button"
                  class="profile-card ${player.active ? '' : 'is-inactive'}"
                  data-open-profile="${player.id}"
                >
                  <div class="profile-avatar-wrap">
                    ${renderAvatar(player, 'avatar-xl')}
                    ${
                      hasMatches && rank && player.active
                        ? `<span class="profile-rank-badge ${rankClass} tabular">${rank}º</span>`
                        : ''
                    }
                  </div>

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
                    <span class="profile-rate-pct tabular">${winRate}%</span>
                    <span class="profile-rate-label">vitórias</span>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      `;

  container.innerHTML = `
    <div class="section-toolbar">
      <div>
        <h2 class="card-title">Jogadores (${players.length})</h2>
        <p class="card-subtitle">Toque em um perfil para ver todos os jogos</p>
      </div>
      <div style="display:flex;gap:8px;">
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

  const firstMatchBtn = container.querySelector('#first-match-home-btn');
  if (firstMatchBtn) {
    firstMatchBtn.addEventListener('click', () => onOpenMatchModal());
  }

  container.querySelectorAll('[data-open-profile]').forEach((card) => {
    card.addEventListener('click', () => {
      onOpenPlayerHistory(Number(card.dataset.openProfile));
    });
  });
}
