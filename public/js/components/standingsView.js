import { escapeHtml, formatDiff, getShortName, renderAvatar } from '../format.js';

function renderPodiumSpot(row, positionClass, medalLabel) {
  if (!row) return '<div></div>';
  return `
    <div class="podium-spot ${positionClass}" data-player-detail="${row.playerId}" role="button" tabindex="0">
      <span class="podium-medal">${medalLabel}</span>
      ${renderAvatar(row, positionClass === 'rank-1' ? 'avatar-lg' : '')}
      <div class="podium-name" title="${escapeHtml(row.name)}">${escapeHtml(getShortName(row.name))}</div>
      <div class="podium-pts tabular">${row.championshipPoints} pts</div>
      <div class="podium-record tabular">${row.wins}V - ${row.losses}D</div>
    </div>
  `;
}

function renderRecentForm(recentForm) {
  if (!recentForm || recentForm.length === 0) return '';
  return `
    <div class="form-dots" aria-label="Últimos jogos">
      ${recentForm
        .map(
          (res) =>
            `<span class="form-dot ${res === 'V' ? 'is-win' : 'is-loss'}">${res}</span>`,
        )
        .join('')}
    </div>
  `;
}

export function renderStandingsView({ container, state, onOpenPlayerDetail, onOpenMatchModal }) {
  const { standings, matches, players, settings } = state;
  const activeCount = players.filter((p) => p.active).length;

  const hasMatches = matches.length > 0;
  const top1 = standings[0];
  const top2 = standings[1];
  const top3 = standings[2];

  const podiumHtml =
    hasMatches && standings.length >= 3
      ? `
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Pódio Atual</h2>
              <p class="card-subtitle">Toque no jogador para ver estatísticas e confrontos</p>
            </div>
          </div>
          <div class="podium-grid">
            ${renderPodiumSpot(top2, 'rank-2', '2º Lugar')}
            ${renderPodiumSpot(top1, 'rank-1', '1º Líder')}
            ${renderPodiumSpot(top3, 'rank-3', '3º Lugar')}
          </div>
        </section>
      `
      : '';

  const rowsHtml =
    standings.length === 0
      ? `
        <tr>
          <td colspan="10">
            <div class="empty-state">
              <strong>Nenhum jogador na tabela</strong>
              Cadastre jogadores na aba Jogadores para iniciar o campeonato.
            </div>
          </td>
        </tr>
      `
      : standings
          .map((row) => {
            const diffClass =
              row.pointDiff > 0 ? 'diff-pos' : row.pointDiff < 0 ? 'diff-neg' : 'diff-zero';
            const posClass = row.rank <= 3 && hasMatches ? `pos-${row.rank}` : '';
            return `
              <tr class="standings-row" data-player-detail="${row.playerId}">
                <td class="col-rank">
                  <span class="rank-badge ${posClass} tabular">${row.rank}</span>
                </td>
                <td class="col-player">
                  <div class="player-cell">
                    ${renderAvatar(row, 'avatar-sm')}
                    <div class="player-cell-meta">
                      <span class="player-cell-name">${escapeHtml(row.name)}</span>
                      ${renderRecentForm(row.recentForm)}
                    </div>
                  </div>
                </td>
                <td class="tabular">${row.played}</td>
                <td class="tabular">${row.wins}</td>
                <td class="tabular">${row.losses}</td>
                <td class="tablet-col tabular">${row.pointsFor}</td>
                <td class="tablet-col tabular">${row.pointsAgainst}</td>
                <td class="tabular ${diffClass}">${formatDiff(row.pointDiff)}</td>
                <td class="tablet-col tabular">${row.winRate}%</td>
                <td class="col-pts">
                  <span class="pts-pill tabular">${row.championshipPoints}</span>
                </td>
              </tr>
            `;
          })
          .join('');

  container.innerHTML = `
    <section class="kpi-strip" aria-label="Resumo do campeonato">
      <div class="kpi-box">
        <span class="kpi-value tabular">${activeCount}</span>
        <span class="kpi-label">Jogadores</span>
      </div>
      <div class="kpi-box">
        <span class="kpi-value tabular">${matches.length}</span>
        <span class="kpi-label">Partidas</span>
      </div>
      <div class="kpi-box">
        <span class="kpi-value">${hasMatches && top1 ? escapeHtml(getShortName(top1.name)) : '—'}</span>
        <span class="kpi-label">${hasMatches && top1 ? `Líder (${top1.championshipPoints} pts)` : 'Líder'}</span>
      </div>
    </section>

    ${podiumHtml}

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Tabela do Campeonato</h2>
          <p class="card-subtitle">
            ${hasMatches ? 'Toque em um jogador para ver confronto direto' : 'Registre a primeira partida para iniciar a disputa'}
          </p>
        </div>
        ${
          !hasMatches
            ? `<button type="button" class="btn btn-sm btn-accent" data-action="quick-new-match">+ Lançar Placar</button>`
            : ''
        }
      </div>

      <div class="table-wrap">
        <table class="standings-table">
          <thead>
            <tr>
              <th class="col-rank">#</th>
              <th class="col-player">Jogador</th>
              <th title="Jogos">J</th>
              <th title="Vitórias">V</th>
              <th title="Derrotas">D</th>
              <th class="tablet-col" title="Pontos Pró">PF</th>
              <th class="tablet-col" title="Pontos Sofridos">PS</th>
              <th title="Saldo de Pontos">SP</th>
              <th class="tablet-col" title="Aproveitamento">%</th>
              <th class="col-pts" title="Pontos no Campeonato">PTS</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      <div class="tiebreak-card">
        <strong>Regras:</strong> 1 set até <strong>${settings.pointsToWin} pontos</strong>
        (${settings.winByTwo ? 'vai a 2 no empate' : '7 direto'}) •
        Vitória = <strong>${settings.pointsPerWin} pts</strong>.
        <br>
        <strong>Desempate:</strong> 1º Pontos • 2º Vitórias • 3º Confronto Direto • 4º Saldo de Pontos • 5º Pontos Pró.
      </div>
    </section>
  `;

  container.querySelectorAll('[data-player-detail]').forEach((el) => {
    el.addEventListener('click', () => {
      onOpenPlayerDetail(Number(el.dataset.playerDetail));
    });
  });

  const quickBtn = container.querySelector('[data-action="quick-new-match"]');
  if (quickBtn) {
    quickBtn.addEventListener('click', () => onOpenMatchModal());
  }
}
