import { api } from '../api.js';
import {
  AVATAR_COLORS,
  escapeHtml,
  evaluateMatchPreview,
  formatDateTime,
  formatDiff,
  getShortName,
  renderAvatar,
} from '../format.js';

function createModalHost(modalRoot, title, bodyHtml) {
  modalRoot.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="modal-title-el">
      <div class="modal-header">
        <h2 id="modal-title-el" class="modal-title">${escapeHtml(title)}</h2>
        <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Fechar">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  `;
  modalRoot.hidden = false;

  const close = () => {
    modalRoot.hidden = true;
    modalRoot.innerHTML = '';
    document.removeEventListener('keydown', onKeyDown);
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') close();
  };

  document.addEventListener('keydown', onKeyDown);
  modalRoot.querySelector('#modal-close-btn').addEventListener('click', close);
  modalRoot.onclick = (event) => {
    if (event.target === modalRoot) close();
  };

  return { close };
}

function toLocalDateTimeValue(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function openMatchModal({ modalRoot, state, options = {}, onSuccess, onToast }) {
  const { match = null, player1Id: presetP1, player2Id: presetP2 } = options;
  const selectablePlayers = state.players.filter((p) =>
    match ? p.active || p.id === match.player1Id || p.id === match.player2Id : p.active,
  );

  if (selectablePlayers.length < 2) {
    const { close } = createModalHost(
      modalRoot,
      'Jogadores insuficientes',
      `
        <p style="margin:0;color:var(--text-secondary);">
          É necessário ter pelo menos 2 jogadores ativos para registrar uma partida.
        </p>
        <button type="button" id="close-only-btn" class="btn btn-primary">Entendi</button>
      `,
    );
    modalRoot.querySelector('#close-only-btn').addEventListener('click', close);
    return;
  }

  let player1Id = match ? match.player1Id : presetP1 || selectablePlayers[0].id;
  let player2Id =
    match
      ? match.player2Id
      : presetP2 || selectablePlayers.find((p) => p.id !== player1Id)?.id || selectablePlayers[1].id;

  let activeSlot = 1;
  let entryMode = 'quick'; // 'quick' | 'live'
  let score1 = match ? match.score1 : 0;
  let score2 = match ? match.score2 : 0;
  let winnerSide = match ? (match.score1 > match.score2 ? 1 : 2) : null;
  let quickWinScore = match ? Math.max(match.score1, match.score2) : null;
  let quickLoseScore = match ? Math.min(match.score1, match.score2) : null;
  let currentSettings = { ...state.settings };
  const useChipsPicker = selectablePlayers.length <= 14;

  const { close } = createModalHost(
    modalRoot,
    match ? 'Editar Partida' : 'Registrar Partida',
    `
      <div class="duel-slots">
        <button type="button" id="slot-btn-1" class="duel-slot is-picking">
          <span id="slot-avatar-1"></span>
          <span class="duel-slot-meta">
            <span class="duel-slot-label">Jogador 1</span>
            <span class="duel-slot-name" id="slot-name-1"></span>
          </span>
        </button>

        <button type="button" id="swap-players-btn" class="swap-btn" aria-label="Inverter jogadores" title="Inverter lados">⇄</button>

        <button type="button" id="slot-btn-2" class="duel-slot">
          <span id="slot-avatar-2"></span>
          <span class="duel-slot-meta">
            <span class="duel-slot-label">Jogador 2</span>
            <span class="duel-slot-name" id="slot-name-2"></span>
          </span>
        </button>
      </div>

      <div id="player-picker-area"></div>

      <div class="mode-switch" role="tablist">
        <button type="button" class="mode-switch-btn is-active" data-mode="quick">Placar Rápido</button>
        <button type="button" class="mode-switch-btn" data-mode="live">Ao Vivo (+1)</button>
      </div>

      <div id="scoreboard-region"></div>

      <div id="match-status-banner" class="rule-status-banner is-warn"></div>

      <details ${match?.notes ? 'open' : ''}>
        <summary style="font-size:0.8rem;font-weight:700;color:var(--text-secondary);cursor:pointer;">
          + Detalhes opcionais (rodada, observação, data)
        </summary>
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px;">
          <div class="field-group">
            <label class="field-label" for="match-notes">Observação / Rodada</label>
            <input
              type="text"
              id="match-notes"
              class="input"
              maxlength="120"
              placeholder="Ex.: 1º Turno, Revanche, Final..."
              value="${escapeHtml(match?.notes || '')}"
            />
          </div>
          <div class="field-group">
            <label class="field-label" for="match-played-at">Data e hora</label>
            <input
              type="datetime-local"
              id="match-played-at"
              class="input"
              value="${toLocalDateTimeValue(match?.playedAt)}"
            />
          </div>
        </div>
      </details>

      <div class="modal-actions">
        <button type="button" id="cancel-match-btn" class="btn btn-secondary">Cancelar</button>
        <button type="button" id="save-match-btn" class="btn btn-accent" disabled>
          ${match ? 'Salvar Alterações' : 'Salvar Placar'}
        </button>
      </div>
    `,
  );

  const slotBtn1 = modalRoot.querySelector('#slot-btn-1');
  const slotBtn2 = modalRoot.querySelector('#slot-btn-2');
  const slotAvatar1 = modalRoot.querySelector('#slot-avatar-1');
  const slotAvatar2 = modalRoot.querySelector('#slot-avatar-2');
  const slotName1 = modalRoot.querySelector('#slot-name-1');
  const slotName2 = modalRoot.querySelector('#slot-name-2');
  const pickerArea = modalRoot.querySelector('#player-picker-area');
  const scoreboardRegion = modalRoot.querySelector('#scoreboard-region');
  const statusBanner = modalRoot.querySelector('#match-status-banner');
  const saveBtn = modalRoot.querySelector('#save-match-btn');

  const getPlayer = (id) => selectablePlayers.find((p) => p.id === Number(id)) || selectablePlayers[0];

  const syncScoresFromQuick = () => {
    if (winnerSide !== null && quickWinScore !== null && quickLoseScore !== null) {
      if (winnerSide === 1) {
        score1 = quickWinScore;
        score2 = quickLoseScore;
      } else {
        score1 = quickLoseScore;
        score2 = quickWinScore;
      }
    }
  };

  const renderPlayerPicker = () => {
    if (useChipsPicker) {
      pickerArea.innerHTML = `
        <div class="player-chips" aria-label="Escolha rápida de jogadores">
          ${selectablePlayers
            .map((p) => {
              const cls =
                p.id === player1Id ? 'is-p1' : p.id === player2Id ? 'is-p2' : '';
              return `
                <button type="button" class="player-chip ${cls}" data-pick-player="${p.id}">
                  <span class="player-chip-dot" style="background:${p.color}"></span>
                  <span>${escapeHtml(getShortName(p.name))}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      `;

      pickerArea.querySelectorAll('[data-pick-player]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pickedId = Number(btn.dataset.pickPlayer);
          if (activeSlot === 1) {
            if (pickedId === player2Id) player2Id = player1Id;
            player1Id = pickedId;
            activeSlot = 2;
          } else {
            if (pickedId === player1Id) player1Id = player2Id;
            player2Id = pickedId;
            activeSlot = 1;
          }
          syncAll();
        });
      });
    } else {
      const optionsHtml = selectablePlayers
        .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
        .join('');
      pickerArea.innerHTML = `
        <div class="filter-row">
          <select id="fallback-p1" class="select">${optionsHtml}</select>
          <select id="fallback-p2" class="select">${optionsHtml}</select>
        </div>
      `;
      const sel1 = pickerArea.querySelector('#fallback-p1');
      const sel2 = pickerArea.querySelector('#fallback-p2');
      sel1.value = String(player1Id);
      sel2.value = String(player2Id);
      sel1.addEventListener('change', () => {
        player1Id = Number(sel1.value);
        syncAll();
      });
      sel2.addEventListener('change', () => {
        player2Id = Number(sel2.value);
        syncAll();
      });
    }
  };

  const renderScoreboard = () => {
    const p1 = getPlayer(player1Id);
    const p2 = getPlayer(player2Id);
    const target = Number(currentSettings.pointsToWin || 7);

    if (entryMode === 'quick') {
      const directButtonsCount = currentSettings.winByTwo ? target - 1 : target;
      const regularLoserScores = Array.from({ length: directButtonsCount }, (_, idx) => idx);
      const deucePairs = [
        [target + 1, target - 1],
        [target + 2, target],
        [target + 3, target + 1],
      ];

      const p1Display = winnerSide === 1 ? (quickWinScore ?? target) : winnerSide === 2 ? (quickLoseScore ?? '?') : '?';
      const p2Display = winnerSide === 2 ? (quickWinScore ?? target) : winnerSide === 1 ? (quickLoseScore ?? '?') : '?';

      scoreboardRegion.innerHTML = `
        <div class="quick-board">
          <div class="loser-score-title">1. Toque em quem venceu a partida</div>
          <div class="quick-winner-grid">
            <button type="button" class="winner-pick-card ${winnerSide === 1 ? 'is-winner' : ''}" data-pick-winner="1">
              <span class="winner-pick-name">${escapeHtml(getShortName(p1.name))}</span>
              <span class="winner-pick-score tabular">${p1Display}</span>
              <span class="winner-pick-badge">${winnerSide === 1 ? 'Venceu ✓' : 'Marcar vitória'}</span>
            </button>

            <button type="button" class="winner-pick-card ${winnerSide === 2 ? 'is-winner' : ''}" data-pick-winner="2">
              <span class="winner-pick-name">${escapeHtml(getShortName(p2.name))}</span>
              <span class="winner-pick-score tabular">${p2Display}</span>
              <span class="winner-pick-badge">${winnerSide === 2 ? 'Venceu ✓' : 'Marcar vitória'}</span>
            </button>
          </div>

          <div class="loser-score-title">
            2. ${
              winnerSide === 1
                ? `Quantos pontos ${escapeHtml(getShortName(p2.name))} fez?`
                : winnerSide === 2
                  ? `Quantos pontos ${escapeHtml(getShortName(p1.name))} fez?`
                  : 'Quantos pontos o perdedor fez?'
            }
          </div>

          <div class="loser-score-grid" style="grid-template-columns:repeat(${Math.min(7, regularLoserScores.length)}, 1fr)">
            ${regularLoserScores
              .map((pts) => {
                const isActive =
                  quickWinScore === target && quickLoseScore === pts;
                return `
                  <button type="button" class="score-pill-btn tabular ${isActive ? 'is-active' : ''}" data-quick-regular="${pts}">
                    ${pts}
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="deuce-row">
            <span style="font-size:0.72rem;color:#cbd5e1;">Vai a 2:</span>
            ${deucePairs
              .map(([w, l]) => {
                const isActive = quickWinScore === w && quickLoseScore === l;
                return `
                  <button
                    type="button"
                    class="deuce-btn tabular ${isActive ? 'is-active' : ''}"
                    data-quick-deuce="${w}:${l}"
                  >
                    ${w}×${l}
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
      `;

      scoreboardRegion.querySelectorAll('[data-pick-winner]').forEach((btn) => {
        btn.addEventListener('click', () => {
          winnerSide = Number(btn.dataset.pickWinner);
          if (quickWinScore === null) quickWinScore = target;
          syncScoresFromQuick();
          syncAll();
        });
      });

      scoreboardRegion.querySelectorAll('[data-quick-regular]').forEach((btn) => {
        btn.addEventListener('click', () => {
          quickWinScore = target;
          quickLoseScore = Number(btn.dataset.quickRegular);
          syncScoresFromQuick();
          syncAll();
        });
      });

      scoreboardRegion.querySelectorAll('[data-quick-deuce]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [w, l] = btn.dataset.quickDeuce.split(':').map(Number);
          quickWinScore = w;
          quickLoseScore = l;
          syncScoresFromQuick();
          syncAll();
        });
      });
    } else {
      scoreboardRegion.innerHTML = `
        <div class="live-board">
          <div class="live-board-grid">
            <div class="live-player-col ${score1 > score2 ? 'is-leading' : ''}">
              <span class="live-player-label">${escapeHtml(getShortName(p1.name))}</span>
              <button type="button" class="live-tap-zone" id="live-tap-1">
                <span class="live-tap-score tabular">${score1}</span>
                <span class="live-tap-hint">Toque para +1</span>
              </button>
              <button type="button" class="score-btn-minus" id="live-minus-1" style="width:100%;">-1 ponto</button>
            </div>

            <div class="live-player-col ${score2 > score1 ? 'is-leading' : ''}">
              <span class="live-player-label">${escapeHtml(getShortName(p2.name))}</span>
              <button type="button" class="live-tap-zone" id="live-tap-2">
                <span class="live-tap-score tabular">${score2}</span>
                <span class="live-tap-hint">Toque para +1</span>
              </button>
              <button type="button" class="score-btn-minus" id="live-minus-2" style="width:100%;">-1 ponto</button>
            </div>
          </div>

          <div class="live-board-footer">
            <span>Meta: ${target} pts • ${currentSettings.winByTwo ? 'Vai a 2' : 'Direto'}</span>
            <button type="button" id="reset-score-btn" class="btn btn-sm btn-secondary" style="min-height:30px;padding:0 10px;">
              Zerar 0×0
            </button>
          </div>
        </div>
      `;

      scoreboardRegion.querySelector('#live-tap-1').addEventListener('click', () => {
        score1 += 1;
        winnerSide = score1 > score2 ? 1 : score2 > score1 ? 2 : null;
        quickWinScore = Math.max(score1, score2);
        quickLoseScore = Math.min(score1, score2);
        syncAll();
      });
      scoreboardRegion.querySelector('#live-minus-1').addEventListener('click', () => {
        score1 = Math.max(0, score1 - 1);
        winnerSide = score1 > score2 ? 1 : score2 > score1 ? 2 : null;
        quickWinScore = Math.max(score1, score2);
        quickLoseScore = Math.min(score1, score2);
        syncAll();
      });
      scoreboardRegion.querySelector('#live-tap-2').addEventListener('click', () => {
        score2 += 1;
        winnerSide = score1 > score2 ? 1 : score2 > score1 ? 2 : null;
        quickWinScore = Math.max(score1, score2);
        quickLoseScore = Math.min(score1, score2);
        syncAll();
      });
      scoreboardRegion.querySelector('#live-minus-2').addEventListener('click', () => {
        score2 = Math.max(0, score2 - 1);
        winnerSide = score1 > score2 ? 1 : score2 > score1 ? 2 : null;
        quickWinScore = Math.max(score1, score2);
        quickLoseScore = Math.min(score1, score2);
        syncAll();
      });
      scoreboardRegion.querySelector('#reset-score-btn').addEventListener('click', () => {
        score1 = 0;
        score2 = 0;
        winnerSide = null;
        quickWinScore = null;
        quickLoseScore = null;
        syncAll();
      });
    }
  };

  const syncStatusBanner = () => {
    const p1 = getPlayer(player1Id);
    const p2 = getPlayer(player2Id);

    if (entryMode === 'quick' && (winnerSide === null || quickLoseScore === null)) {
      statusBanner.className = 'rule-status-banner is-warn';
      statusBanner.textContent =
        winnerSide === null
          ? 'Escolha quem venceu e quantos pontos o perdedor fez.'
          : 'Agora toque nos pontos do perdedor para finalizar.';
      saveBtn.disabled = true;
      saveBtn.textContent = match ? 'Salvar Alterações' : 'Salvar Placar';
      return;
    }

    const check = evaluateMatchPreview({
      player1Id,
      player2Id,
      score1,
      score2,
      settings: currentSettings,
    });

    if (check.valid) {
      const winner = check.winnerId === p1.id ? p1 : p2;
      statusBanner.className = 'rule-status-banner is-ok';
      statusBanner.innerHTML = `<span><strong>${escapeHtml(winner.name)}</strong> venceu por <strong>${score1} × ${score2}</strong> (+${currentSettings.pointsPerWin} pts na tabela)</span>`;
      saveBtn.disabled = false;
      saveBtn.textContent = match
        ? `Salvar (${score1} × ${score2})`
        : `Salvar Placar • ${score1} × ${score2}`;
    } else if (
      check.code === 'RULE_MISMATCH_WIN_BY_TWO' ||
      check.code === 'RULE_MISMATCH_DIRECT_SEVEN'
    ) {
      const nextWinByTwo = check.code === 'RULE_MISMATCH_WIN_BY_TWO';
      const btnText = nextWinByTwo
        ? `Ativar "Vai a 2" e salvar ${score1} × ${score2}`
        : `Permitir ${currentSettings.pointsToWin} × ${currentSettings.pointsToWin - 1}`;
      statusBanner.className = 'rule-status-banner is-warn';
      statusBanner.innerHTML = `
        <span>${escapeHtml(check.message)}</span>
        <button type="button" id="toggle-rule-inline-btn" class="btn btn-sm btn-primary">${escapeHtml(btnText)}</button>
      `;
      statusBanner.querySelector('#toggle-rule-inline-btn').addEventListener('click', async () => {
        try {
          const res = await api.updateSettings({ winByTwo: nextWinByTwo });
          currentSettings = res.settings;
          onSuccess(res.state);
          onToast(
            nextWinByTwo ? 'Regra alterada para Vai a 2.' : 'Regra alterada para placar direto.',
          );
          syncAll();
        } catch (err) {
          onToast(err.message, true);
        }
      });
      saveBtn.disabled = true;
      saveBtn.textContent = match ? 'Salvar Alterações' : 'Salvar Placar';
    } else {
      const isError =
        check.code === 'SAME_PLAYER' ||
        check.code === 'INVALID_TARGET_SCORE' ||
        check.code === 'WIN_BY_TWO_REQUIRED';
      statusBanner.className = `rule-status-banner ${isError ? 'is-error' : 'is-warn'}`;
      statusBanner.textContent = check.message;
      saveBtn.disabled = true;
      saveBtn.textContent = match ? 'Salvar Alterações' : 'Salvar Placar';
    }
  };

  const syncAll = () => {
    const p1 = getPlayer(player1Id);
    const p2 = getPlayer(player2Id);

    slotBtn1.classList.toggle('is-picking', activeSlot === 1);
    slotBtn2.classList.toggle('is-picking', activeSlot === 2);
    slotAvatar1.innerHTML = renderAvatar(p1, 'avatar-sm');
    slotAvatar2.innerHTML = renderAvatar(p2, 'avatar-sm');
    slotName1.textContent = getShortName(p1.name);
    slotName2.textContent = getShortName(p2.name);

    modalRoot.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mode === entryMode);
    });

    renderPlayerPicker();
    renderScoreboard();
    syncStatusBanner();
  };

  slotBtn1.addEventListener('click', () => {
    activeSlot = 1;
    syncAll();
  });
  slotBtn2.addEventListener('click', () => {
    activeSlot = 2;
    syncAll();
  });

  modalRoot.querySelector('#swap-players-btn').addEventListener('click', () => {
    const tmpP = player1Id;
    player1Id = player2Id;
    player2Id = tmpP;
    const tmpS = score1;
    score1 = score2;
    score2 = tmpS;
    if (winnerSide !== null) winnerSide = winnerSide === 1 ? 2 : 1;
    syncAll();
  });

  modalRoot.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      entryMode = btn.dataset.mode;
      syncAll();
    });
  });

  modalRoot.querySelector('#cancel-match-btn').addEventListener('click', close);

  saveBtn.addEventListener('click', async () => {
    const playedAtInput = modalRoot.querySelector('#match-played-at').value;
    const payload = {
      player1Id,
      player2Id,
      score1,
      score2,
      notes: modalRoot.querySelector('#match-notes').value.trim(),
      playedAt: playedAtInput ? new Date(playedAtInput).toISOString() : undefined,
    };

    saveBtn.disabled = true;
    try {
      const res = match
        ? await api.updateMatch(match.id, payload)
        : await api.createMatch(payload);
      onSuccess(res.state);
      onToast(match ? 'Partida atualizada!' : 'Placar salvo na tabela!');
      close();
    } catch (error) {
      onToast(error.message, true);
      syncAll();
    }
  });

  syncAll();
}

export function openPlayerModal({ modalRoot, player = null, state, onSuccess, onToast }) {
  let selectedColor =
    player?.color || AVATAR_COLORS[state.players.length % AVATAR_COLORS.length];

  const { close } = createModalHost(
    modalRoot,
    player ? 'Editar Jogador' : 'Novo Jogador',
    `
      <form id="player-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="field-group">
          <label class="field-label" for="player-name-input">Nome do jogador *</label>
          <input
            type="text"
            id="player-name-input"
            class="input"
            required
            minlength="2"
            maxlength="50"
            placeholder="Ex.: Maria Silva"
            value="${escapeHtml(player?.name || '')}"
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="player-nick-input">Apelido (opcional)</label>
          <input
            type="text"
            id="player-nick-input"
            class="input"
            maxlength="30"
            placeholder="Ex.: Canhota, Paredão..."
            value="${escapeHtml(player?.nickname || '')}"
          />
        </div>

        <div class="field-group">
          <span class="field-label">Cor do avatar</span>
          <div class="color-swatches" id="color-swatches">
            ${AVATAR_COLORS.map(
              (c) => `
                <button
                  type="button"
                  class="swatch-btn ${c === selectedColor ? 'is-selected' : ''}"
                  data-color="${c}"
                  style="background:${c}"
                  aria-label="Selecionar cor ${c}"
                ></button>
              `,
            ).join('')}
          </div>
        </div>

        ${
          player
            ? `
              <label class="toggle-row">
                <div>
                  <div style="font-weight:700;font-size:0.9rem;">Jogador ativo</div>
                  <div style="font-size:0.76rem;color:var(--text-muted);">
                    Inativos ficam ocultos na escolha de novas partidas
                  </div>
                </div>
                <input type="checkbox" id="player-active-check" ${player.active ? 'checked' : ''} />
              </label>
            `
            : ''
        }

        <div id="player-form-error" style="color:var(--loss);font-size:0.84rem;font-weight:600;display:none;"></div>

        <div class="modal-actions">
          <button type="button" id="cancel-player-btn" class="btn btn-secondary">Cancelar</button>
          <button type="submit" id="save-player-btn" class="btn btn-primary">
            ${player ? 'Salvar' : 'Adicionar'}
          </button>
        </div>
      </form>
    `,
  );

  modalRoot.querySelector('#color-swatches').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-color]');
    if (!btn) return;
    selectedColor = btn.dataset.color;
    modalRoot.querySelectorAll('.swatch-btn').forEach((el) => {
      el.classList.toggle('is-selected', el.dataset.color === selectedColor);
    });
  });

  modalRoot.querySelector('#cancel-player-btn').addEventListener('click', close);

  const form = modalRoot.querySelector('#player-form');
  const errBox = modalRoot.querySelector('#player-form-error');
  const saveBtn = modalRoot.querySelector('#save-player-btn');
  const nameInput = modalRoot.querySelector('#player-name-input');
  nameInput.focus();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errBox.style.display = 'none';
    saveBtn.disabled = true;

    const payload = {
      name: nameInput.value.trim(),
      nickname: modalRoot.querySelector('#player-nick-input').value.trim(),
      color: selectedColor,
    };
    if (player) {
      payload.active = modalRoot.querySelector('#player-active-check').checked;
    }

    try {
      const res = player
        ? await api.updatePlayer(player.id, payload)
        : await api.createPlayer(payload);
      onSuccess(res.state);
      onToast(player ? 'Jogador atualizado!' : 'Jogador adicionado!');
      close();
    } catch (error) {
      errBox.textContent = error.message;
      errBox.style.display = 'block';
      saveBtn.disabled = false;
    }
  });
}

export function openConfirmDeletePlayerModal({ modalRoot, player, onSuccess, onToast }) {
  const warningText =
    player.played > 0
      ? `Atenção: ${player.name} participou de ${player.played} partida(s). Excluir o jogador também removerá essas partidas e recalculará a tabela.`
      : `Tem certeza que deseja excluir ${player.name} da lista de jogadores?`;

  const { close } = createModalHost(
    modalRoot,
    'Excluir Jogador',
    `
      <p style="margin:0;color:var(--text-secondary);font-size:0.92rem;">
        ${escapeHtml(warningText)}
      </p>
      <div class="modal-actions">
        <button type="button" id="cancel-del-player" class="btn btn-secondary">Cancelar</button>
        <button type="button" id="confirm-del-player" class="btn btn-danger">Excluir</button>
      </div>
    `,
  );

  modalRoot.querySelector('#cancel-del-player').addEventListener('click', close);
  modalRoot.querySelector('#confirm-del-player').addEventListener('click', async (event) => {
    event.target.disabled = true;
    try {
      const res = await api.deletePlayer(player.id);
      onSuccess(res.state);
      onToast(`${player.name} removido.`);
      close();
    } catch (error) {
      onToast(error.message, true);
      event.target.disabled = false;
    }
  });
}

export function openConfirmDeleteMatchModal({ modalRoot, match, onSuccess, onToast }) {
  const { close } = createModalHost(
    modalRoot,
    'Excluir Partida',
    `
      <p style="margin:0;color:var(--text-secondary);font-size:0.92rem;">
        Remover o confronto <strong>${escapeHtml(match.player1Name)} ${match.score1} × ${match.score2} ${escapeHtml(match.player2Name)}</strong>?
        A tabela será recalculada automaticamente.
      </p>
      <div class="modal-actions">
        <button type="button" id="cancel-del-match" class="btn btn-secondary">Cancelar</button>
        <button type="button" id="confirm-del-match" class="btn btn-danger">Excluir</button>
      </div>
    `,
  );

  modalRoot.querySelector('#cancel-del-match').addEventListener('click', close);
  modalRoot.querySelector('#confirm-del-match').addEventListener('click', async (event) => {
    event.target.disabled = true;
    try {
      const res = await api.deleteMatch(match.id);
      onSuccess(res.state);
      onToast('Partida excluída.');
      close();
    } catch (error) {
      onToast(error.message, true);
      event.target.disabled = false;
    }
  });
}

export function openPlayerDetailModal({
  modalRoot,
  playerId,
  state,
  onPlayAgainst,
  onEditPlayer,
}) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return;

  const standing = state.standings.find((s) => s.playerId === playerId);
  const opponents = state.players.filter((p) => p.id !== playerId);

  const h2hRows = opponents
    .map((opp) => {
      const between = state.matches.filter(
        (m) =>
          (m.player1Id === playerId && m.player2Id === opp.id) ||
          (m.player1Id === opp.id && m.player2Id === playerId),
      );
      let wins = 0;
      let losses = 0;
      for (const m of between) {
        const myScore = m.player1Id === playerId ? m.score1 : m.score2;
        const oppScore = m.player1Id === playerId ? m.score2 : m.score1;
        if (myScore > oppScore) wins += 1;
        else losses += 1;
      }
      return { opp, total: between.length, wins, losses };
    })
    .sort((a, b) => b.total - a.total || a.opp.name.localeCompare(b.opp.name, 'pt-BR'));

  const recentMatches = state.matches
    .filter((m) => m.player1Id === playerId || m.player2Id === playerId)
    .slice(0, 5);

  const { close } = createModalHost(
    modalRoot,
    'Perfil do Jogador',
    `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div style="display:flex;align-items:center;gap:12px;min-width:0;">
          ${renderAvatar(player, 'avatar-lg')}
          <div style="min-width:0;">
            <div style="font-size:1.05rem;font-weight:800;">${escapeHtml(player.name)}</div>
            <div style="font-size:0.8rem;color:var(--text-muted);">
              ${player.nickname ? `"${escapeHtml(player.nickname)}" • ` : ''}
              ${standing ? `${standing.rank}º lugar • ${standing.championshipPoints} pts` : 'Sem jogos'}
            </div>
          </div>
        </div>
        <button type="button" id="detail-edit-btn" class="btn btn-sm btn-secondary">Editar</button>
      </div>

      <div class="kpi-strip">
        <div class="kpi-box">
          <span class="kpi-value tabular">${standing?.wins ?? 0}-${standing?.losses ?? 0}</span>
          <span class="kpi-label">Vitórias-Derrotas</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-value tabular">${standing ? formatDiff(standing.pointDiff) : 0}</span>
          <span class="kpi-label">Saldo (${standing?.pointsFor ?? 0}:${standing?.pointsAgainst ?? 0})</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-value tabular">${standing?.winRate ?? 0}%</span>
          <span class="kpi-label">Aproveitamento</span>
        </div>
      </div>

      <div>
        <h3 class="card-title" style="margin-bottom:8px;">Confronto Direto</h3>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${h2hRows
            .map(
              (row) => `
                <div class="pending-item" style="padding:8px 10px;">
                  <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                    ${renderAvatar(row.opp, 'avatar-sm')}
                    <div style="min-width:0;">
                      <div style="font-weight:700;font-size:0.86rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                        ${escapeHtml(row.opp.name)}
                      </div>
                      <div style="font-size:0.74rem;color:var(--text-muted);" class="tabular">
                        ${row.total === 0 ? 'Ainda não jogaram' : `${row.wins}V - ${row.losses}D (${row.total} jogo${row.total > 1 ? 's' : ''})`}
                      </div>
                    </div>
                  </div>
                  <button type="button" class="btn btn-sm btn-accent" data-challenge="${row.opp.id}">
                    Jogar
                  </button>
                </div>
              `,
            )
            .join('')}
        </div>
      </div>

      ${
        recentMatches.length > 0
          ? `
            <div>
              <h3 class="card-title" style="margin-bottom:8px;">Últimas Partidas</h3>
              <div style="display:flex;flex-direction:column;gap:6px;">
                ${recentMatches
                  .map((m) => {
                    const isP1 = m.player1Id === playerId;
                    const myScore = isP1 ? m.score1 : m.score2;
                    const oppScore = isP1 ? m.score2 : m.score1;
                    const oppName = isP1 ? m.player2Name : m.player1Name;
                    const won = myScore > oppScore;
                    return `
                      <div class="pending-item" style="padding:8px 10px;">
                        <div>
                          <div style="font-size:0.84rem;font-weight:700;">
                            <span class="${won ? 'diff-pos' : 'diff-neg'}">${won ? 'Vitória' : 'Derrota'}</span>
                            vs ${escapeHtml(oppName)}
                          </div>
                          <div style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(formatDateTime(m.playedAt))}</div>
                        </div>
                        <span class="pts-pill tabular">${myScore} × ${oppScore}</span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
          : ''
      }
    `,
  );

  modalRoot.querySelector('#detail-edit-btn').addEventListener('click', () => {
    close();
    onEditPlayer(player);
  });

  modalRoot.querySelectorAll('[data-challenge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const oppId = Number(btn.dataset.challenge);
      close();
      onPlayAgainst(playerId, oppId);
    });
  });
}

function getStorageModeCopy(mode) {
  if (mode === 'cloud') {
    return {
      label: 'Nuvem Sincronizada (Upstash Redis / Vercel KV)',
      desc: 'Todos os celulares acessando o link da Vercel compartilham os mesmos resultados em tempo real.',
    };
  }
  if (mode === 'sqlite') {
    return {
      label: 'Banco Local (SQLite)',
      desc: 'Dados salvos em data/pingpong.db e compartilhados na sua rede local.',
    };
  }
  return {
    label: 'Salvo neste navegador (LocalStorage)',
    desc: 'Para sincronizar entre vários celulares na Vercel, adicione um banco Upstash Redis gratuito no Marketplace da Vercel e faça redeploy.',
  };
}

export function openSettingsModal({ modalRoot, state, onSuccess, onToast }) {
  const { settings } = state;
  const storageInfo = getStorageModeCopy(state.storageMode);

  const { close } = createModalHost(
    modalRoot,
    'Regras e Configurações',
    `
      <div class="storage-info-box">
        <strong>Armazenamento: ${escapeHtml(storageInfo.label)}</strong>
        <span>${escapeHtml(storageInfo.desc)}</span>
      </div>

      <form id="settings-form" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field-group">
          <label class="field-label" for="set-champ-name">Nome do campeonato</label>
          <input
            type="text"
            id="set-champ-name"
            class="input"
            maxlength="60"
            required
            value="${escapeHtml(settings.championshipName)}"
          />
        </div>

        <div class="filter-row">
          <div class="field-group">
            <label class="field-label" for="set-points-win">Pontos da partida</label>
            <input
              type="number"
              inputmode="numeric"
              id="set-points-win"
              class="input"
              min="3"
              max="21"
              value="${settings.pointsToWin}"
            />
          </div>
          <div class="field-group">
            <label class="field-label" for="set-pts-victory">Pontos por vitória</label>
            <input
              type="number"
              inputmode="numeric"
              id="set-pts-victory"
              class="input"
              min="1"
              max="10"
              value="${settings.pointsPerWin}"
            />
          </div>
        </div>

        <label class="toggle-row">
          <div>
            <div style="font-weight:700;font-size:0.9rem;">Vai a 2 no empate</div>
            <div style="font-size:0.76rem;color:var(--text-muted);">
              Exige 2 pontos de diferença se empatar em ${settings.pointsToWin - 1} × ${settings.pointsToWin - 1}
            </div>
          </div>
          <input type="checkbox" id="set-win-by-two" ${settings.winByTwo ? 'checked' : ''} />
        </label>

        <button type="submit" class="btn btn-primary">Salvar Regras</button>
      </form>

      <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;">

      <div class="modal-actions">
        <button type="button" id="export-json-btn" class="btn btn-secondary">
          Exportar JSON
        </button>
        <button type="button" id="import-json-btn" class="btn btn-secondary">
          Importar JSON
        </button>
        <input type="file" id="import-json-input" accept="application/json,.json" hidden />
      </div>

      <div class="modal-actions-single">
        <button type="button" id="reset-matches-btn" class="btn btn-danger-outline">
          Zerar Partidas do Campeonato
        </button>
        <div id="reset-confirm-box" style="display:none;padding:10px;border-radius:10px;background:var(--loss-soft);border:1px solid #fecaca;">
          <div style="font-size:0.84rem;font-weight:700;color:var(--loss);margin-bottom:8px;">
            Isso apaga todas as ${state.matches.length} partidas (os jogadores permanecem). Confirmar?
          </div>
          <div class="modal-actions">
            <button type="button" id="cancel-reset-btn" class="btn btn-sm btn-secondary">Cancelar</button>
            <button type="button" id="confirm-reset-btn" class="btn btn-sm btn-danger">Zerar Agora</button>
          </div>
        </div>
      </div>
    `,
  );

  modalRoot.querySelector('#settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const res = await api.updateSettings({
        championshipName: modalRoot.querySelector('#set-champ-name').value.trim(),
        pointsToWin: Number(modalRoot.querySelector('#set-points-win').value),
        pointsPerWin: Number(modalRoot.querySelector('#set-pts-victory').value),
        winByTwo: modalRoot.querySelector('#set-win-by-two').checked,
      });
      onSuccess(res.state);
      onToast('Regras atualizadas!');
      close();
    } catch (error) {
      onToast(error.message, true);
    }
  });

  modalRoot.querySelector('#export-json-btn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pingpong-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('Backup JSON baixado.');
  });

  const importBtn = modalRoot.querySelector('#import-json-btn');
  const importInput = modalRoot.querySelector('#import-json-input');
  importBtn.addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.importSnapshot(parsed);
      onSuccess(res.state);
      onToast(`Importado: ${res.importedPlayers} jogadores e ${res.importedMatches} partidas!`);
      close();
    } catch (error) {
      onToast(error.message || 'Falha ao importar JSON.', true);
    }
  });

  const resetBtn = modalRoot.querySelector('#reset-matches-btn');
  const confirmBox = modalRoot.querySelector('#reset-confirm-box');
  resetBtn.addEventListener('click', () => {
    confirmBox.style.display = 'block';
  });
  modalRoot.querySelector('#cancel-reset-btn').addEventListener('click', () => {
    confirmBox.style.display = 'none';
  });
  modalRoot.querySelector('#confirm-reset-btn').addEventListener('click', async () => {
    try {
      const res = await api.resetMatches();
      onSuccess(res.state);
      onToast('Partidas zeradas.');
      close();
    } catch (error) {
      onToast(error.message, true);
    }
  });
}
