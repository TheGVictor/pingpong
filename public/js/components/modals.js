import { api } from '../api.js';
import {
  computeHeadToHeadComparison,
  getLatestSoloWinnerId,
  getMatchPointBreakdown,
  getMatchScoreAward,
} from '../domain.js';
import {
  AVATAR_COLORS,
  escapeHtml,
  evaluateMatchPreview,
  formatAddedTimestamp,
  formatDateTime,
  formatDiff,
  getFirstName,
  getShortName,
  renderAvatar,
} from '../format.js';
import { createModalHost } from './modalHost.js';
import { openPhotoCropModal, openPhotoViewerModal } from './photoCropper.js';

function toLocalDateTimeValue(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function openMatchModal({ modalRoot, state, options = {}, onSuccess, onToast, onClose }) {
  const { match = null, player1Id: presetP1, player2Id: presetP2 } = options;
  const selectablePlayers = state.players
    .filter((p) => (match ? p.active || p.id === match.player1Id || p.id === match.player2Id : p.active))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));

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
      { onClose },
    );
    modalRoot.querySelector('#close-only-btn').addEventListener('click', close);
    return;
  }

  const keptWinnerId =
    !match && !presetP1 && !presetP2
      ? getLatestSoloWinnerId(state.matches, selectablePlayers)
      : null;

  let player1Id = match ? match.player1Id : presetP1 || keptWinnerId || selectablePlayers[0].id;
  const hasValidPresetP2 =
    presetP2 && presetP2 !== player1Id && selectablePlayers.some((p) => p.id === presetP2);
  let player2Id = match
    ? match.player2Id
    : hasValidPresetP2
      ? presetP2
      : keptWinnerId
        ? null
        : selectablePlayers.find((p) => p.id !== player1Id)?.id || selectablePlayers[1].id;

  let activeSlot = keptWinnerId ? 2 : 1;
  let score1Raw = match ? String(match.score1) : '';
  let score2Raw = match ? String(match.score2) : '';
  let currentSettings = { ...state.settings };
  const useChipsPicker = selectablePlayers.length <= 14;

  const { close } = createModalHost(
    modalRoot,
    match ? 'Editar Partida' : 'Registrar Partida',
    `
      <form id="match-entry-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="duel-slots">
          <button type="button" id="slot-btn-1" class="duel-slot is-picking">
            <span id="slot-avatar-1"></span>
            <span class="duel-slot-meta">
              <span class="duel-slot-label" id="slot-label-1">Jogador 1</span>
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

        <div class="simple-score-board">
          <div class="simple-score-grid">
            <div class="simple-score-col">
              <label class="simple-score-name" for="score-input-1" id="score-label-1"></label>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                max="99"
                id="score-input-1"
                class="simple-score-input tabular"
                placeholder="0"
                value="${escapeHtml(score1Raw)}"
              />
            </div>

            <span class="simple-score-x" aria-hidden="true">×</span>

            <div class="simple-score-col">
              <label class="simple-score-name" for="score-input-2" id="score-label-2"></label>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                max="99"
                id="score-input-2"
                class="simple-score-input tabular"
                placeholder="0"
                value="${escapeHtml(score2Raw)}"
              />
            </div>
          </div>
          <div class="simple-score-hint" id="simple-rule-hint"></div>
        </div>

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
          <button type="submit" id="save-match-btn" class="btn btn-accent" disabled>
            ${match ? 'Salvar Alterações' : 'Salvar Placar'}
          </button>
        </div>
      </form>
    `,
    { onClose },
  );

  const formEl = modalRoot.querySelector('#match-entry-form');
  const slotBtn1 = modalRoot.querySelector('#slot-btn-1');
  const slotBtn2 = modalRoot.querySelector('#slot-btn-2');
  const slotAvatar1 = modalRoot.querySelector('#slot-avatar-1');
  const slotAvatar2 = modalRoot.querySelector('#slot-avatar-2');
  const slotLabel1 = modalRoot.querySelector('#slot-label-1');
  const slotName1 = modalRoot.querySelector('#slot-name-1');
  const slotName2 = modalRoot.querySelector('#slot-name-2');
  const pickerArea = modalRoot.querySelector('#player-picker-area');
  const scoreLabel1 = modalRoot.querySelector('#score-label-1');
  const scoreLabel2 = modalRoot.querySelector('#score-label-2');
  const scoreInput1 = modalRoot.querySelector('#score-input-1');
  const scoreInput2 = modalRoot.querySelector('#score-input-2');
  const ruleHint = modalRoot.querySelector('#simple-rule-hint');
  const statusBanner = modalRoot.querySelector('#match-status-banner');
  const saveBtn = modalRoot.querySelector('#save-match-btn');

  const getPlayer = (id) =>
    id ? selectablePlayers.find((p) => p.id === Number(id)) || null : null;

  const parseScore = (raw) => {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isInteger(num) && num >= 0 ? num : Number.NaN;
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
            activeSlot = player1Id ? 2 : 1;
          }
          syncAll();
        });
      });
    } else {
      const optionsHtml = [
        '<option value="" disabled>Escolher...</option>',
        ...selectablePlayers.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`),
      ].join('');
      pickerArea.innerHTML = `
        <div class="filter-row">
          <select id="fallback-p1" class="select">${optionsHtml}</select>
          <select id="fallback-p2" class="select">${optionsHtml}</select>
        </div>
      `;
      const sel1 = pickerArea.querySelector('#fallback-p1');
      const sel2 = pickerArea.querySelector('#fallback-p2');
      sel1.value = player1Id ? String(player1Id) : '';
      sel2.value = player2Id ? String(player2Id) : '';
      sel1.addEventListener('change', () => {
        player1Id = sel1.value ? Number(sel1.value) : null;
        syncAll();
      });
      sel2.addEventListener('change', () => {
        player2Id = sel2.value ? Number(sel2.value) : null;
        syncAll();
      });
    }
  };

  const isActiveChallengePair = () => {
    if (match) return Boolean(match.isChallenge);
    if (!player1Id || !player2Id) return false;
    return (state.challenges || []).some(
      (c) =>
        c.status === 'open' &&
        c.acceptanceStatus === 'accepted' &&
        ((c.challengerId === player1Id && c.challengedId === player2Id) ||
          (c.challengerId === player2Id && c.challengedId === player1Id)),
    );
  };

  const syncStatusBanner = () => {
    const p1 = getPlayer(player1Id);
    const p2 = getPlayer(player2Id);
    const s1 = parseScore(score1Raw);
    const s2 = parseScore(score2Raw);

    if (!p1 || !p2) {
      statusBanner.className = 'rule-status-banner is-warn';
      statusBanner.textContent =
        keptWinnerId && p1 && !p2
          ? `🏆 ${getShortName(p1.name)} mantido! Escolha quem enfrenta no Jogador 2 e digite o placar.`
          : 'Selecione os dois jogadores e digite o placar da partida.';
      saveBtn.disabled = true;
      saveBtn.textContent = match ? 'Salvar Alterações' : 'Salvar Placar';
      return;
    }

    const isChallenge = isActiveChallengePair();

    if (s1 === null || s2 === null) {
      statusBanner.className = 'rule-status-banner is-warn';
      statusBanner.textContent = isChallenge
        ? '⚔️ Desafio aceito! Vitória +5 pts • Derrota -1 pt — digite o placar.'
        : `Digite os pontos de cada jogador (partida até ${currentSettings.pointsToWin} pontos).`;
      saveBtn.disabled = true;
      saveBtn.textContent = match ? 'Salvar Alterações' : 'Salvar Placar';
      return;
    }

    const check = evaluateMatchPreview({
      player1Id,
      player2Id,
      score1: s1,
      score2: s2,
      settings: currentSettings,
    });

    if (check.valid) {
      const winner = check.winnerId === p1.id ? p1 : p2;
      const { isDeuce, winnerPoints, loserPoints } = getMatchScoreAward(s1, s2, currentSettings, {
        isChallenge,
      });
      const lossNote = isChallenge
        ? ` • perdedor ${loserPoints} pt${Math.abs(loserPoints) > 1 ? 's' : ''}`
        : loserPoints > 0
          ? isDeuce && loserPoints > (currentSettings.pointsPerParticipation ?? 1)
            ? ` • perdedor +${loserPoints} pts (jogo duro!)`
            : ` • perdedor +${loserPoints} pt${loserPoints > 1 ? 's' : ''}`
          : '';
      statusBanner.className = 'rule-status-banner is-ok';
      statusBanner.innerHTML = `<span><strong>${escapeHtml(winner.name)}</strong> ${isChallenge ? 'venceu o desafio por' : 'venceu por'} <strong>${s1} × ${s2}</strong> (+${winnerPoints} pts${lossNote})</span>`;
      saveBtn.disabled = false;
      saveBtn.textContent = match ? `Salvar (${s1} × ${s2})` : `Salvar Placar • ${s1} × ${s2}`;
    } else if (
      check.code === 'RULE_MISMATCH_WIN_BY_TWO' ||
      check.code === 'RULE_MISMATCH_DIRECT_SEVEN'
    ) {
      const nextWinByTwo = check.code === 'RULE_MISMATCH_WIN_BY_TWO';
      const btnText = nextWinByTwo
        ? `Ativar "Vai a 2" e liberar ${s1} × ${s2}`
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
          syncLabelsAndStatus();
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
        check.code === 'WIN_BY_TWO_REQUIRED' ||
        check.code === 'TIE_NOT_ALLOWED' ||
        check.code === 'INVALID_SCORE';
      statusBanner.className = `rule-status-banner ${isError ? 'is-error' : 'is-warn'}`;
      statusBanner.textContent = check.message;
      saveBtn.disabled = true;
      saveBtn.textContent = match ? 'Salvar Alterações' : 'Salvar Placar';
    }
  };

  const syncLabelsAndStatus = () => {
    const p1 = getPlayer(player1Id);
    const p2 = getPlayer(player2Id);

    slotBtn1.classList.toggle('is-picking', activeSlot === 1);
    slotBtn2.classList.toggle('is-picking', activeSlot === 2);
    slotBtn1.classList.toggle('is-empty', !p1);
    slotBtn2.classList.toggle('is-empty', !p2);
    if (slotLabel1) {
      slotLabel1.textContent =
        keptWinnerId && player1Id === keptWinnerId ? 'Jogador 1 • 🏆 Vencedor' : 'Jogador 1';
    }
    slotAvatar1.innerHTML = p1
      ? renderAvatar(p1, 'avatar-sm')
      : '<span class="avatar avatar-sm avatar-placeholder">?</span>';
    slotAvatar2.innerHTML = p2
      ? renderAvatar(p2, 'avatar-sm')
      : '<span class="avatar avatar-sm avatar-placeholder">?</span>';
    slotName1.textContent = p1 ? getShortName(p1.name) : 'Escolher...';
    slotName2.textContent = p2 ? getShortName(p2.name) : 'Escolher...';
    scoreLabel1.textContent = p1 ? getShortName(p1.name) : 'Jogador 1';
    scoreLabel2.textContent = p2 ? getShortName(p2.name) : 'Jogador 2';
    const { winPoints, lossPoints, overtimeLossPoints } = getMatchPointBreakdown(currentSettings);
    const deuceAt = Number(currentSettings.pointsToWin || 7) - 1;
    const ptsLabel =
      overtimeLossPoints > lossPoints
        ? `V +${winPoints} / ${deuceAt}×${deuceAt}+ +${overtimeLossPoints} / D +${lossPoints}`
        : lossPoints > 0
          ? `V +${winPoints} pts / J +${lossPoints} pt`
          : `Vitória = ${winPoints} pts`;
    ruleHint.textContent = `Partida até ${currentSettings.pointsToWin} pts • ${
      currentSettings.winByTwo ? 'Vai a 2 no empate' : 'Direto'
    } • ${ptsLabel}`;

    syncStatusBanner();
  };

  const syncAll = () => {
    renderPlayerPicker();
    syncLabelsAndStatus();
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
    const tmpS = score1Raw;
    score1Raw = score2Raw;
    score2Raw = tmpS;
    scoreInput1.value = score1Raw;
    scoreInput2.value = score2Raw;
    syncAll();
  });

  scoreInput1.addEventListener('input', () => {
    score1Raw = scoreInput1.value;
    syncStatusBanner();
  });
  scoreInput2.addEventListener('input', () => {
    score2Raw = scoreInput2.value;
    syncStatusBanner();
  });

  modalRoot.querySelector('#cancel-match-btn').addEventListener('click', close);

  formEl.addEventListener('submit', async (event) => {
    event.preventDefault();
    const s1 = parseScore(score1Raw);
    const s2 = parseScore(score2Raw);
    if (!player1Id || !player2Id || s1 === null || s2 === null) return;

    const playedAtInput = modalRoot.querySelector('#match-played-at').value;
    const payload = {
      player1Id,
      player2Id,
      score1: s1,
      score2: s2,
      notes: modalRoot.querySelector('#match-notes').value.trim(),
      playedAt: playedAtInput ? new Date(playedAtInput).toISOString() : undefined,
    };

    saveBtn.disabled = true;
    try {
      const res = match
        ? await api.updateMatch(match.id, payload)
        : await api.createMatch(payload);
      close();
      onSuccess(res.state);
      onToast(match ? 'Partida atualizada!' : 'Placar salvo!');
    } catch (error) {
      onToast(error.message, true);
      syncStatusBanner();
    }
  });

  syncAll();
}

export function openPlayerModal({
  modalRoot,
  cropModalRoot,
  player = null,
  state,
  onSuccess,
  onDeleteRequest,
  onToast,
  onClose,
}) {
  let selectedColor =
    player?.color || AVATAR_COLORS[state.players.length % AVATAR_COLORS.length];
  let photoUrl = player?.photoUrl || '';

  const { close } = createModalHost(
    modalRoot,
    player ? 'Editar Jogador' : 'Novo Jogador',
    `
      <form id="player-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="photo-upload-row">
          <label for="player-photo-file" class="avatar-edit-trigger" title="Escolher e dimensionar foto">
            <span id="player-photo-preview"></span>
            <span class="avatar-cam-badge" aria-hidden="true">📷</span>
          </label>
          <div class="photo-upload-actions">
            <label for="player-photo-file" class="btn btn-sm btn-secondary">
              Escolher foto
            </label>
            <input type="file" id="player-photo-file" accept="image/*" hidden />
            <button
              type="button"
              id="resize-photo-btn"
              class="btn btn-sm btn-secondary"
              style="${photoUrl ? '' : 'display:none;'}"
            >
              Dimensionar
            </button>
            <button
              type="button"
              id="remove-photo-btn"
              class="btn btn-sm btn-danger-outline"
              style="${photoUrl ? '' : 'display:none;'}"
            >
              Remover foto
            </button>
          </div>
        </div>

        <details>
          <summary style="font-size:0.78rem;font-weight:700;color:var(--text-muted);cursor:pointer;">
            Ou colar link da foto (URL)
          </summary>
          <div class="field-group" style="margin-top:8px;">
            <input
              type="url"
              id="player-photo-url"
              class="input"
              placeholder="https://..."
              value="${photoUrl.startsWith('http') ? escapeHtml(photoUrl) : ''}"
            />
          </div>
        </details>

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
          <span class="field-label">Cor do avatar (quando sem foto)</span>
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

        ${
          player
            ? `
              <button type="button" id="delete-player-modal-btn" class="btn btn-danger-outline" style="width:100%;">
                Excluir Jogador
              </button>
            `
            : ''
        }
      </form>
    `,
    { onClose },
  );

  const previewEl = modalRoot.querySelector('#player-photo-preview');
  const fileInput = modalRoot.querySelector('#player-photo-file');
  const resizePhotoBtn = modalRoot.querySelector('#resize-photo-btn');
  const removePhotoBtn = modalRoot.querySelector('#remove-photo-btn');
  const photoUrlInput = modalRoot.querySelector('#player-photo-url');
  const nameInput = modalRoot.querySelector('#player-name-input');
  const form = modalRoot.querySelector('#player-form');
  const errBox = modalRoot.querySelector('#player-form-error');
  const saveBtn = modalRoot.querySelector('#save-player-btn');

  const syncPreview = () => {
    previewEl.innerHTML = renderAvatar(
      {
        name: nameInput.value.trim() || player?.name || 'Jogador',
        color: selectedColor,
        photoUrl,
      },
      'avatar-xl',
    );
    resizePhotoBtn.style.display = photoUrl ? '' : 'none';
    removePhotoBtn.style.display = photoUrl ? '' : 'none';
  };

  syncPreview();
  nameInput.addEventListener('input', syncPreview);

  const openCropWithSource = (src) => {
    openPhotoCropModal({
      modalRoot: cropModalRoot || modalRoot,
      source: src,
      onToast,
      onConfirm: (croppedDataUrl) => {
        photoUrl = croppedDataUrl;
        photoUrlInput.value = '';
        syncPreview();
      },
    });
  };

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    openCropWithSource(file);
  });

  resizePhotoBtn.addEventListener('click', () => {
    if (photoUrl) openCropWithSource(photoUrl);
  });

  photoUrlInput.addEventListener('input', () => {
    photoUrl = photoUrlInput.value.trim();
    syncPreview();
  });

  removePhotoBtn.addEventListener('click', () => {
    photoUrl = '';
    fileInput.value = '';
    photoUrlInput.value = '';
    syncPreview();
  });

  modalRoot.querySelector('#color-swatches').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-color]');
    if (!btn) return;
    selectedColor = btn.dataset.color;
    modalRoot.querySelectorAll('.swatch-btn').forEach((el) => {
      el.classList.toggle('is-selected', el.dataset.color === selectedColor);
    });
    syncPreview();
  });

  modalRoot.querySelector('#cancel-player-btn').addEventListener('click', close);

  const deleteBtn = modalRoot.querySelector('#delete-player-modal-btn');
  if (deleteBtn && onDeleteRequest) {
    deleteBtn.addEventListener('click', () => {
      close();
      onDeleteRequest(player);
    });
  }

  nameInput.focus();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errBox.style.display = 'none';
    saveBtn.disabled = true;

    const payload = {
      name: nameInput.value.trim(),
      nickname: modalRoot.querySelector('#player-nick-input').value.trim(),
      color: selectedColor,
      photoUrl,
    };
    if (player) {
      payload.active = modalRoot.querySelector('#player-active-check').checked;
    }

    try {
      const res = player
        ? await api.updatePlayer(player.id, payload)
        : await api.createPlayer(payload);
      close();
      onSuccess(res.state);
      onToast(player ? 'Perfil atualizado!' : 'Jogador adicionado!');
    } catch (error) {
      errBox.textContent = error.message;
      errBox.style.display = 'block';
      saveBtn.disabled = false;
    }
  });
}

export function openConfirmDeletePlayerModal({ modalRoot, player, onSuccess, onToast, onClose }) {
  const warningText =
    player.played > 0
      ? `Atenção: ${player.name} participou de ${player.played} partida(s). Excluir o jogador também removerá essas partidas e recalculará os resultados.`
      : `Tem certeza que deseja excluir ${player.name}?`;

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
    { onClose },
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

export function openConfirmDeleteMatchModal({ modalRoot, match, onSuccess, onToast, onClose }) {
  const { close } = createModalHost(
    modalRoot,
    'Excluir Jogo',
    `
      <p style="margin:0;color:var(--text-secondary);font-size:0.92rem;">
        Remover o jogo <strong>${escapeHtml(match.player1Name)} ${match.score1} × ${match.score2} ${escapeHtml(match.player2Name)}</strong>?
      </p>
      <div class="modal-actions">
        <button type="button" id="cancel-del-match" class="btn btn-secondary">Cancelar</button>
        <button type="button" id="confirm-del-match" class="btn btn-danger">Excluir</button>
      </div>
    `,
    { onClose },
  );

  modalRoot.querySelector('#cancel-del-match').addEventListener('click', close);
  modalRoot.querySelector('#confirm-del-match').addEventListener('click', async (event) => {
    event.target.disabled = true;
    try {
      const res = await api.deleteMatch(match.id);
      close();
      onSuccess(res.state);
      onToast('Jogo excluído.');
    } catch (error) {
      onToast(error.message, true);
      event.target.disabled = false;
    }
  });
}

function getComparisonHighlightClasses(valA, valB, { lowerIsBetter = false } = {}) {
  if (valA === null || valB === null) {
    if (valA !== null) return ['is-leading', ''];
    if (valB !== null) return ['', 'is-leading'];
    return ['', ''];
  }
  if (valA === valB) return ['', ''];
  const aLeads = lowerIsBetter ? valA < valB : valA > valB;
  return aLeads ? ['is-leading', ''] : ['', 'is-leading'];
}

function renderHistoryTopStats({ kpiStripEl, bannerEl, player, opponent, comparison, standing, onClear }) {
  if (opponent && comparison) {
    const a = comparison.playerA;
    bannerEl.hidden = false;
    bannerEl.innerHTML = `
      <span>Confronto direto vs <strong>${escapeHtml(getShortName(opponent.name))}</strong></span>
      <button type="button" id="history-clear-filter-btn" class="history-clear-filter-btn">Ver todos</button>
    `;
    bannerEl.querySelector('#history-clear-filter-btn')?.addEventListener('click', onClear);

    kpiStripEl.innerHTML = `
      <div class="kpi-box is-filtered">
        <span class="kpi-value tabular">${a.h2hWinRate}%</span>
        <span class="kpi-label">Vitórias vs ${escapeHtml(getFirstName(opponent.name))}</span>
      </div>
      <div class="kpi-box is-filtered">
        <span class="kpi-value tabular">${a.h2hWins}V - ${a.h2hLosses}D</span>
        <span class="kpi-label">${comparison.totalMatches} ${comparison.totalMatches === 1 ? 'duelo' : 'duelos'}</span>
      </div>
      <div class="kpi-box is-filtered">
        <span class="kpi-value tabular">${formatDiff(a.h2hPointDiff)}</span>
        <span class="kpi-label">Saldo (${a.h2hPointsFor}:${a.h2hPointsAgainst})</span>
      </div>
    `;
    return;
  }

  bannerEl.hidden = true;
  bannerEl.innerHTML = '';
  kpiStripEl.innerHTML = `
    <div class="kpi-box">
      <span class="kpi-value tabular">${standing?.winRate ?? 0}%</span>
      <span class="kpi-label">Vitórias</span>
    </div>
    <div class="kpi-box">
      <span class="kpi-value tabular">${standing?.wins ?? 0}V - ${standing?.losses ?? 0}D</span>
      <span class="kpi-label">${standing?.played ?? 0} jogo${(standing?.played ?? 0) === 1 ? '' : 's'}</span>
    </div>
    <div class="kpi-box">
      <span class="kpi-value tabular">${standing ? formatDiff(standing.pointDiff) : 0}</span>
      <span class="kpi-label">Saldo (${standing?.pointsFor ?? 0}:${standing?.pointsAgainst ?? 0})</span>
    </div>
  `;
}

function renderComparisonTable({ slotEl, player, opponent, comparison }) {
  if (!opponent || !comparison || comparison.totalMatches === 0) {
    slotEl.hidden = true;
    slotEl.innerHTML = '';
    return;
  }

  const a = comparison.playerA;
  const b = comparison.playerB;
  const rows = [
    {
      label: 'Vitórias no duelo',
      textA: `${a.h2hWins} (${a.h2hWinRate}%)`,
      textB: `${b.h2hWins} (${b.h2hWinRate}%)`,
      classes: getComparisonHighlightClasses(a.h2hWins, b.h2hWins),
    },
    {
      label: 'Pontos no duelo',
      textA: `${a.h2hPointsFor}`,
      textB: `${b.h2hPointsFor}`,
      classes: getComparisonHighlightClasses(a.h2hPointsFor, b.h2hPointsFor),
    },
    {
      label: 'Saldo no duelo',
      textA: formatDiff(a.h2hPointDiff),
      textB: formatDiff(b.h2hPointDiff),
      classes: getComparisonHighlightClasses(a.h2hPointDiff, b.h2hPointDiff),
    },
    {
      label: 'Média pts/duelo',
      textA: a.h2hAvgPoints.toFixed(1),
      textB: b.h2hAvgPoints.toFixed(1),
      classes: getComparisonHighlightClasses(a.h2hAvgPoints, b.h2hAvgPoints),
    },
    {
      label: 'Maior vitória',
      textA: a.h2hBestWin ? `${a.h2hBestWin.scoreFor} × ${a.h2hBestWin.scoreAgainst}` : '—',
      textB: b.h2hBestWin ? `${b.h2hBestWin.scoreFor} × ${b.h2hBestWin.scoreAgainst}` : '—',
      classes: getComparisonHighlightClasses(
        a.h2hBestWin ? a.h2hBestWin.margin : null,
        b.h2hBestWin ? b.h2hBestWin.margin : null,
      ),
    },
    {
      label: 'Ranking geral',
      textA: a.rank ? `${a.rank}º (${a.championshipPoints} pts)` : '—',
      textB: b.rank ? `${b.rank}º (${b.championshipPoints} pts)` : '—',
      classes: getComparisonHighlightClasses(a.rank, b.rank, { lowerIsBetter: true }),
    },
    {
      label: 'Aproveit. geral',
      textA: `${a.overallWinRate}% (${a.overallWins}V-${a.overallLosses}D)`,
      textB: `${b.overallWinRate}% (${b.overallWins}V-${b.overallLosses}D)`,
      classes: getComparisonHighlightClasses(a.overallWinRate, b.overallWinRate),
    },
    {
      label: 'Saldo geral',
      textA: formatDiff(a.overallPointDiff),
      textB: formatDiff(b.overallPointDiff),
      classes: getComparisonHighlightClasses(a.overallPointDiff, b.overallPointDiff),
    },
  ];

  const streakLeader =
    comparison.streakWinnerId === player.id ? getFirstName(player.name) : getFirstName(opponent.name);

  slotEl.hidden = false;
  slotEl.innerHTML = `
    <div class="comparison-card">
      <div class="comparison-card-header">
        <span>Comparativo no confronto e geral</span>
        <span class="comparison-card-count tabular">${comparison.totalMatches} ${comparison.totalMatches === 1 ? 'duelo' : 'duelos'}</span>
      </div>
      <div class="comparison-table-wrap">
        <table class="comparison-table">
          <thead>
            <tr>
              <th class="col-metric">Critério</th>
              <th class="col-side">
                <div class="comparison-player-head">
                  ${renderAvatar(player, 'avatar-xs')}
                  <span>${escapeHtml(getShortName(player.name))}</span>
                </div>
              </th>
              <th class="col-side">
                <div class="comparison-player-head">
                  ${renderAvatar(opponent, 'avatar-xs')}
                  <span>${escapeHtml(getShortName(opponent.name))}</span>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (row) => `
                  <tr>
                    <td class="col-metric">${escapeHtml(row.label)}</td>
                    <td class="col-side tabular ${row.classes[0]}">${escapeHtml(row.textA)}</td>
                    <td class="col-side tabular ${row.classes[1]}">${escapeHtml(row.textB)}</td>
                  </tr>
                `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
      ${
        comparison.streakCount > 0
          ? `<div class="comparison-card-foot">Sequência atual no duelo: <strong>${escapeHtml(streakLeader)}</strong> (${comparison.streakCount} vitória${comparison.streakCount === 1 ? '' : 's'} seguida${comparison.streakCount === 1 ? '' : 's'})</div>`
          : ''
      }
    </div>
  `;
}

/**
 * Player Profile Modal showing full match history + CRUD actions.
 */
export function openPlayerHistoryModal({
  modalRoot,
  cropModalRoot,
  playerId,
  state,
  initialOpponentFilter = '',
  onPlayWithPlayer,
  onChallengePlayer,
  onEditMatch,
  onDeleteMatch,
  onPhotoUpdated,
  onToast,
  onClose,
}) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return;

  const standing = state.standings.find((s) => s.playerId === playerId);
  const playersById = new Map(state.players.map((p) => [p.id, p]));
  const playerMatches = state.matches.filter(
    (m) => m.player1Id === playerId || m.player2Id === playerId,
  );

  const opponentMap = new Map();
  for (const m of playerMatches) {
    const oppId = m.player1Id === playerId ? m.player2Id : m.player1Id;
    const opp = playersById.get(oppId);
    if (opp && !opponentMap.has(oppId)) {
      opponentMap.set(oppId, opp.name);
    }
  }
  const opponents = [...opponentMap.entries()].sort((a, b) =>
    a[1].localeCompare(b[1], 'pt-BR', { sensitivity: 'base' }),
  );

  let opponentFilter = opponentMap.has(Number(initialOpponentFilter))
    ? String(initialOpponentFilter)
    : '';

  const avatarTriggerHtml = player.photoUrl
    ? `
      <button type="button" id="history-avatar-toggle-btn" class="avatar-edit-trigger" title="Ampliar, trocar ou dimensionar foto">
        ${renderAvatar(player, 'avatar-xl')}
        <span class="avatar-cam-badge" aria-hidden="true">📷</span>
      </button>
    `
    : `
      <label for="history-avatar-file" class="avatar-edit-trigger" title="Adicionar e dimensionar foto">
        ${renderAvatar(player, 'avatar-xl')}
        <span class="avatar-cam-badge" aria-hidden="true">📷</span>
      </label>
    `;

  const { close } = createModalHost(
    modalRoot,
    'Perfil e Histórico',
    `
      <div class="profile-modal-hero">
        ${avatarTriggerHtml}
        <input type="file" id="history-avatar-file" accept="image/*" hidden />
        <div class="profile-modal-title">
          <div class="profile-modal-name">${escapeHtml(player.name)}</div>
          <div class="profile-modal-meta">
            ${player.nickname ? `"${escapeHtml(player.nickname)}" • ` : ''}
            ${standing ? `${standing.rank}º lugar • ${standing.championshipPoints} pts` : 'Sem jogos'}
          </div>
          <div class="history-avatar-hint">${
            player.photoUrl
              ? 'Toque na foto para ampliar ou editar'
              : 'Toque na bolinha para adicionar foto'
          }</div>
        </div>
      </div>

      <div id="history-filter-banner" class="history-filter-banner" hidden></div>
      <div id="history-kpi-strip" class="kpi-strip"></div>

      <div class="modal-actions">
        <button type="button" id="profile-new-match-btn" class="btn btn-accent">+ Novo Jogo</button>
        <button type="button" id="profile-challenge-btn" class="btn btn-secondary">⚔️ Desafiar</button>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <h3 id="history-section-title" class="card-title">Histórico de Jogos (${playerMatches.length})</h3>
        ${
          opponents.length >= 1
            ? `
              <select id="history-opp-filter" aria-label="Filtrar por adversário" class="select" style="width:auto;min-height:36px;padding:4px 10px;font-size:0.82rem;">
                <option value="">Todos adversários</option>
                ${opponents
                  .map(
                    ([id, name]) =>
                      `<option value="${id}" ${String(id) === opponentFilter ? 'selected' : ''}>${escapeHtml(getShortName(name))}</option>`,
                  )
                  .join('')}
              </select>
            `
            : ''
        }
      </div>

      <div id="history-comparison-slot" hidden></div>
      <div id="player-history-list" class="history-list"></div>
    `,
    { onClose },
  );

  const kpiStripEl = modalRoot.querySelector('#history-kpi-strip');
  const filterBannerEl = modalRoot.querySelector('#history-filter-banner');
  const sectionTitleEl = modalRoot.querySelector('#history-section-title');
  const comparisonSlotEl = modalRoot.querySelector('#history-comparison-slot');
  const historyListEl = modalRoot.querySelector('#player-history-list');
  const filterSelect = modalRoot.querySelector('#history-opp-filter');

  const clearOpponentFilter = () => {
    opponentFilter = '';
    if (filterSelect) filterSelect.value = '';
    renderFilteredView();
  };

  const renderFilteredView = () => {
    const filterId = Number(opponentFilter);
    const selectedOpponent = filterId ? playersById.get(filterId) : null;
    const filtered = filterId
      ? playerMatches.filter(
          (m) => m.player1Id === filterId || m.player2Id === filterId,
        )
      : playerMatches;

    const comparison = selectedOpponent
      ? computeHeadToHeadComparison(playerId, selectedOpponent.id, {
          standings: state.standings,
          matches: state.matches,
        })
      : null;

    sectionTitleEl.textContent = selectedOpponent
      ? `Jogos vs ${getShortName(selectedOpponent.name)} (${filtered.length})`
      : `Histórico de Jogos (${filtered.length})`;

    renderHistoryTopStats({
      kpiStripEl,
      bannerEl: filterBannerEl,
      player,
      opponent: selectedOpponent,
      comparison,
      standing,
      onClear: clearOpponentFilter,
    });

    renderComparisonTable({
      slotEl: comparisonSlotEl,
      player,
      opponent: selectedOpponent,
      comparison,
    });

    if (filtered.length === 0) {
      historyListEl.innerHTML = `
        <div class="empty-state" style="padding:20px 12px;">
          <strong>Nenhum jogo registrado ainda</strong>
          Toque em "+ Novo Jogo" acima para lançar a primeira partida.
        </div>
      `;
      return;
    }

    historyListEl.innerHTML = filtered
      .map((m) => {
        const isP1 = m.player1Id === playerId;
        const myScore = isP1 ? m.score1 : m.score2;
        const oppScore = isP1 ? m.score2 : m.score1;
        const oppId = isP1 ? m.player2Id : m.player1Id;
        const opp = playersById.get(oppId) || {
          name: isP1 ? m.player2Name : m.player1Name,
          color: isP1 ? m.player2Color : m.player1Color,
          photoUrl: isP1 ? m.player2PhotoUrl : m.player1PhotoUrl,
        };
        const won = myScore > oppScore;
        const authorName = m.addedByName ? getFirstName(m.addedByName) : '';
        const addedStamp = formatAddedTimestamp(m.createdAt || m.playedAt);
        const addedLine = authorName
          ? `Adicionado por ${authorName}, ${addedStamp}`
          : addedStamp
            ? `Adicionado ${addedStamp}`
            : '';

        const isChallengeMatch = Boolean(m.isChallenge);
        const { isDeuce, winnerPoints, loserPoints } = getMatchScoreAward(
          myScore,
          oppScore,
          state.settings,
          { isChallenge: isChallengeMatch },
        );
        const { lossPoints } = getMatchPointBreakdown(state.settings);
        const resultLabel = isChallengeMatch
          ? won
            ? `⚔️ Vitória no Desafio (+${winnerPoints} pts)`
            : `⚔️ Derrota no Desafio (${loserPoints} pt${Math.abs(loserPoints) > 1 ? 's' : ''})`
          : won
            ? `Vitória (+${winnerPoints} pts)`
            : loserPoints > 0
              ? isDeuce && loserPoints > lossPoints
                ? `Derrota • jogo duro (+${loserPoints} pts)`
                : `Derrota (+${loserPoints} pt${loserPoints > 1 ? 's' : ''})`
              : 'Derrota';

        return `
          <div class="history-match-row">
            <div class="history-match-left">
              ${renderAvatar(opp, 'avatar-sm')}
              <div class="history-match-info">
                <div class="history-match-opp">vs ${escapeHtml(opp.name)}</div>
                <div class="history-match-sub">
                  <span class="${won ? 'diff-pos' : 'diff-neg'}">${resultLabel}</span>
                  • ${escapeHtml(formatDateTime(m.playedAt))}
                  ${m.notes ? `• ${escapeHtml(m.notes)}` : ''}
                </div>
                ${addedLine ? `<div class="history-match-added">${escapeHtml(addedLine)}</div>` : ''}
              </div>
            </div>

            <div class="history-match-right">
              <span class="history-score-pill ${won ? 'is-win' : 'is-loss'} tabular">
                ${myScore} × ${oppScore}
              </span>
              <div class="history-row-actions">
                <button
                  type="button"
                  class="icon-btn-tiny"
                  data-edit-match="${m.id}"
                  aria-label="Editar partida"
                  title="Editar placar"
                >
                  ✎
                </button>
                <button
                  type="button"
                  class="icon-btn-tiny is-danger"
                  data-delete-match="${m.id}"
                  aria-label="Excluir partida"
                  title="Excluir partida"
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    historyListEl.querySelectorAll('[data-edit-match]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const match = state.matches.find((m) => m.id === Number(btn.dataset.editMatch));
        if (match) {
          close();
          onEditMatch(match, opponentFilter);
        }
      });
    });

    historyListEl.querySelectorAll('[data-delete-match]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const match = state.matches.find((m) => m.id === Number(btn.dataset.deleteMatch));
        if (match) {
          close();
          onDeleteMatch(match, opponentFilter);
        }
      });
    });
  };

  renderFilteredView();

  if (filterSelect) {
    filterSelect.addEventListener('change', () => {
      opponentFilter = filterSelect.value;
      renderFilteredView();
    });
  }

  const historyAvatarFile = modalRoot.querySelector('#history-avatar-file');
  const historyAvatarToggle = modalRoot.querySelector('#history-avatar-toggle-btn');

  const saveCroppedPlayerPhoto = async (nextPhotoUrl) => {
    try {
      const res = await api.updatePlayer(player.id, { photoUrl: nextPhotoUrl });
      onToast?.(nextPhotoUrl ? 'Foto atualizada!' : 'Foto removida.');
      onPhotoUpdated?.(res.state, opponentFilter);
    } catch (error) {
      onToast?.(error.message, true);
    }
  };

  if (historyAvatarToggle) {
    historyAvatarToggle.addEventListener('click', () => {
      openPhotoViewerModal({
        modalRoot: cropModalRoot || modalRoot,
        player,
        subtitle: standing ? `${standing.rank}º lugar • ${standing.winRate}% vitórias` : '',
        onSavePhoto: saveCroppedPlayerPhoto,
        onDeletePhoto: async (photoId) => {
          try {
            const res = await api.deletePlayerPhoto(player.id, photoId);
            onToast?.('Foto excluída.');
            onPhotoUpdated?.(res.state, opponentFilter);
            return res.state?.players?.find((p) => p.id === player.id) || null;
          } catch (error) {
            onToast?.(error.message, true);
            return null;
          }
        },
        onToast,
      });
    });
  }

  if (historyAvatarFile) {
    historyAvatarFile.addEventListener('change', () => {
      const file = historyAvatarFile.files?.[0];
      historyAvatarFile.value = '';
      if (!file) return;
      openPhotoCropModal({
        modalRoot: cropModalRoot || modalRoot,
        source: file,
        onToast,
        onConfirm: saveCroppedPlayerPhoto,
      });
    });
  }

  modalRoot.querySelector('#profile-new-match-btn').addEventListener('click', () => {
    close();
    onPlayWithPlayer(playerId, opponentFilter ? Number(opponentFilter) : undefined);
  });

  modalRoot.querySelector('#profile-challenge-btn')?.addEventListener('click', () => {
    close();
    onChallengePlayer?.(playerId);
  });
}

/**
 * Informational modal explaining both the fair points system and X1 Challenge rules in separate tabs.
 */
export function openScoringInfoModal({
  modalRoot,
  state,
  initialTab = 'scoring',
  onOpenSettings,
  onClose,
}) {
  const settings = state?.settings || {};
  const target = Number(settings.pointsToWin ?? 7);
  const deuceScore = target - 1;
  const {
    winBonus,
    overtimeLossBonus,
    winPoints,
    lossPoints,
    overtimeLossPoints,
    challengeWinPoints,
    challengeLossPoints,
  } = getMatchPointBreakdown(settings);

  const exActiveWins = 6;
  const exActiveLosses = 4;
  const exActivePts = exActiveWins * winPoints + exActiveLosses * lossPoints;
  const exShortWins = 3;
  const exShortPts = exShortWins * winPoints;
  const exLossOnlyPts = 10 * lossPoints;
  const hasOvertimeBonus = overtimeLossBonus > 0;
  let activeTab = initialTab === 'challenge' ? 'challenge' : 'scoring';

  const renderScoringTab = () => `
    <div class="${hasOvertimeBonus ? 'scoring-info-grid-3' : 'scoring-info-grid'}">
      <div class="scoring-info-pill is-win">
        <span class="scoring-info-pts tabular">+${winPoints} pt${winPoints === 1 ? '' : 's'}</span>
        <strong class="scoring-info-title">Vitória</strong>
        <span class="scoring-info-sub">
          ${
            lossPoints > 0
              ? `${lossPoints} jogo + ${winBonus} bônus`
              : 'Vitória na partida'
          }
        </span>
      </div>

      ${
        hasOvertimeBonus
          ? `
            <div class="scoring-info-pill is-deuce">
              <span class="scoring-info-pts tabular">+${overtimeLossPoints} pt${overtimeLossPoints === 1 ? '' : 's'}</span>
              <strong class="scoring-info-title">Derrota ${deuceScore}×${deuceScore}+</strong>
              <span class="scoring-info-sub">Jogo duro (subiu!)</span>
            </div>
          `
          : ''
      }

      <div class="scoring-info-pill is-play">
        <span class="scoring-info-pts tabular">+${lossPoints} pt${lossPoints === 1 ? '' : 's'}</span>
        <strong class="scoring-info-title">${hasOvertimeBonus ? 'Derrota comum' : lossPoints > 0 ? 'Derrota (Jogou)' : 'Derrota'}</strong>
        <span class="scoring-info-sub">
          ${lossPoints > 0 ? 'Só por jogar' : 'Sem ponto'}
        </span>
      </div>
    </div>

    <div class="scoring-info-section">
      <h3 class="card-title">Por que esse sistema é mais justo?</h3>
      <p class="scoring-info-text">
        Quem joga bastante e vence fica à frente de quem só jogou 3 partidas para proteger 100%. E se o jogo foi apertado até <strong>${deuceScore}×${deuceScore}</strong> (ex.: <strong>15×13</strong> ou <strong>8×6</strong>), o derrotado ganha <strong>+${overtimeLossPoints} pts</strong> em vez de +${lossPoints} pt — diferente de perder de ${target}×0!
      </p>

      <div class="scoring-example-list">
        <div class="scoring-example-row is-top">
          <div>
            <strong>10 jogos • 6V - 4D</strong>
            <span>60% de vitórias</span>
          </div>
          <span class="pts-pill tabular">${exActivePts} pts</span>
        </div>
        <div class="scoring-example-row">
          <div>
            <strong>3 jogos • 3V - 0D</strong>
            <span>100% de vitórias</span>
          </div>
          <span class="pts-pill tabular">${exShortPts} pts</span>
        </div>
        ${
          hasOvertimeBonus
            ? `
              <div class="scoring-example-row is-deuce-ex">
                <div>
                  <strong>Derrota apertada (ex.: 15×13 ou 8×6)</strong>
                  <span>Chegou em ${deuceScore}×${deuceScore} e vendeu caro</span>
                </div>
                <span class="pts-pill tabular">+${overtimeLossPoints} pts</span>
              </div>
            `
            : ''
        }
        ${
          lossPoints > 0
            ? `
              <div class="scoring-example-row is-muted">
                <div>
                  <strong>Derrota comum (ex.: ${target}×0) / 0V - 10D</strong>
                  <span>+${lossPoints} pt por jogo (10D = ${exLossOnlyPts} pts)</span>
                </div>
                <span class="pts-pill tabular">+${lossPoints} pt</span>
              </div>
            `
            : ''
        }
      </div>
    </div>

    <div class="scoring-info-section">
      <h3 class="card-title">Critérios de Desempate e Regras</h3>
      <ol class="scoring-rules-list">
        <li><strong>1º Pontos (PTS)</strong> — vale tanto no <strong>Individual (X1)</strong> quanto no <strong>Modo Dupla</strong>.</li>
        <li><strong>2º Mais Vitórias (V)</strong> — em empate de pontos, quem venceu mais fica na frente.</li>
        <li><strong>3º Confronto Direto</strong> — resultado entre os empatados (no X1).</li>
        <li><strong>4º Saldo de Pontos (SP)</strong> e depois <strong>Pontos Pró</strong>.</li>
        <li><strong>Regra da mesa:</strong> 1 set até <strong>${escapeHtml(target)} pontos</strong> (${settings.winByTwo ? 'vai a 2 no empate' : 'placar direto'}). No <strong>Desafio X1</strong> vale regra especial (veja a aba <strong>⚔️ Desafio</strong>).</li>
      </ol>
    </div>
  `;

  const renderChallengeTab = () => `
    <div class="scoring-info-grid">
      <div class="scoring-info-pill is-win">
        <span class="scoring-info-pts tabular">+${challengeWinPoints} pts</span>
        <strong class="scoring-info-title">Se ganhar</strong>
        <span class="scoring-info-sub">Vitória no desafio aceito</span>
      </div>

      <div class="scoring-info-pill is-loss">
        <span class="scoring-info-pts tabular">${challengeLossPoints} pt</span>
        <strong class="scoring-info-title">Se perder</strong>
        <span class="scoring-info-sub">Perde 1 ponto na tabela</span>
      </div>
    </div>

    <div class="scoring-info-section">
      <h3 class="card-title">Desafiante vs Desafiado</h3>
      <p class="scoring-info-text">
        No modo <strong>Desafio (X1)</strong> a disputa vale mais — e o risco também é real! Antes de ir para a mesa, o jogador desafiado decide se topa o confronto.
      </p>

      <ol class="scoring-rules-list">
        <li><strong>Desafiante lança o desafio:</strong> escolhe o <strong>Desafiado</strong> e envia o desafio (com recado ou aposta opcional).</li>
        <li><strong>Aceitar ou negar:</strong> somente o <strong>Desafiado</strong> pode <strong>Aceitar</strong> ou <strong>Negar</strong> o desafio. Se negar, nada muda na tabela.</li>
        <li><strong>Valendo +${challengeWinPoints} / ${challengeLossPoints} pt:</strong> depois de aceito, quem ganhar a partida leva <strong>+${challengeWinPoints} pts</strong> e quem perder sofre <strong>${challengeLossPoints} pt</strong> na classificação (mesmo se subir no ${deuceScore}×${deuceScore}+).</li>
        <li><strong>Palpites da galera:</strong> enquanto o desafio estiver aberto, todo mundo pode votar em quem acha que vai levar a melhor!</li>
      </ol>

      <div class="scoring-example-list">
        <div class="scoring-example-row is-top">
          <div>
            <strong>Vitória no desafio aceito</strong>
            <span>Recompensa maior que o jogo comum (+${winPoints} pts)</span>
          </div>
          <span class="pts-pill tabular">+${challengeWinPoints} pts</span>
        </div>
        <div class="scoring-example-row is-loss-ex">
          <div>
            <strong>Derrota no desafio aceito</strong>
            <span>Desconta 1 ponto direto da sua pontuação</span>
          </div>
          <span class="pts-pill tabular">${challengeLossPoints} pt</span>
        </div>
        <div class="scoring-example-row is-muted">
          <div>
            <strong>Desafio negado ou cancelado</strong>
            <span>Sem jogo, sem bônus e sem desconto</span>
          </div>
          <span class="pts-pill tabular">0 pt</span>
        </div>
      </div>
    </div>
  `;

  const renderBody = () => `
    <div class="segmented" role="tablist" aria-label="Tópicos de ajuda">
      <button
        type="button"
        class="segmented-btn ${activeTab === 'scoring' ? 'is-active' : ''}"
        data-info-tab="scoring"
        role="tab"
        aria-selected="${activeTab === 'scoring'}"
      >
        📊 Pontuação
      </button>
      <button
        type="button"
        class="segmented-btn ${activeTab === 'challenge' ? 'is-active' : ''}"
        data-info-tab="challenge"
        role="tab"
        aria-selected="${activeTab === 'challenge'}"
      >
        ⚔️ Desafio
      </button>
    </div>

    ${activeTab === 'challenge' ? renderChallengeTab() : renderScoringTab()}

    <div class="${onOpenSettings ? 'modal-actions' : 'modal-actions-single'}">
      ${
        onOpenSettings
          ? '<button type="button" id="scoring-info-settings-btn" class="btn btn-secondary">Ajustar Regras</button>'
          : ''
      }
      <button type="button" id="scoring-info-close-btn" class="btn btn-primary">Entendi</button>
    </div>
  `;

  const { close } = createModalHost(modalRoot, 'Como Funciona', renderBody(), { onClose });

  const wireEvents = () => {
    modalRoot.querySelectorAll('[data-info-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.infoTab === 'challenge' ? 'challenge' : 'scoring';
        if (nextTab === activeTab) return;
        activeTab = nextTab;
        const bodyEl = modalRoot.querySelector('.modal-body');
        if (bodyEl) {
          bodyEl.innerHTML = renderBody();
          wireEvents();
        }
      });
    });

    modalRoot.querySelector('#scoring-info-close-btn')?.addEventListener('click', close);
    modalRoot.querySelector('#scoring-info-settings-btn')?.addEventListener('click', () => {
      close();
      onOpenSettings?.();
    });
  };

  wireEvents();
}

export function openStandingsModal({
  modalRoot,
  state,
  initialMode = 'singles',
  onOpenPlayerHistory,
  onClose,
}) {
  let mode = initialMode === 'doubles' ? 'doubles' : 'singles';

  const renderBody = () => {
    const isDoubles = mode === 'doubles';
    const standings = isDoubles ? state.doublesStandings || [] : state.standings || [];
    const hasMatches = isDoubles
      ? (state.doublesMatches || []).length > 0
      : (state.matches || []).length > 0;
    const { settings } = state;

    const rowsHtml = standings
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
                <span class="player-cell-name">${escapeHtml(row.name)}</span>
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
      .join('');

    const { winPoints, lossPoints, overtimeLossPoints, overtimeLossBonus } =
      getMatchPointBreakdown(settings);
    const deuceAt = Number(settings.pointsToWin || 7) - 1;

    return `
      <div class="segmented" style="margin-bottom:12px;">
        <button type="button" class="segmented-btn ${!isDoubles ? 'is-active' : ''}" data-standings-mode="singles">
          Individual (X1)
        </button>
        <button type="button" class="segmented-btn ${isDoubles ? 'is-active' : ''}" data-standings-mode="doubles">
          Individual (Duplas)
        </button>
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
            ${rowsHtml}
          </tbody>
        </table>
      </div>
      <div class="tiebreak-card" style="padding:8px 0 0;display:flex;flex-direction:column;gap:4px;">
        <div>
          <strong>Pontuação justa:</strong>
          Vitória = <strong>+${winPoints} pts</strong>${
            overtimeLossBonus > 0
              ? ` • Derrota no ${deuceAt}×${deuceAt}+ = <strong>+${overtimeLossPoints} pts</strong>`
              : ''
          }${
            lossPoints > 0
              ? ` • Derrota comum = <strong>+${lossPoints} pt${lossPoints > 1 ? 's' : ''}</strong>.`
              : '.'
          }
        </div>
        <div>
          <strong>Regras & Desempate:</strong> 1 set até <strong>${settings.pointsToWin} pts</strong> (${settings.winByTwo ? 'vai a 2' : 'direto'}) • Pontos → Vitórias → ${isDoubles ? '' : 'Confronto Direto → '}Saldo de Pontos → Pontos Pró.
        </div>
      </div>
    `;
  };

  const { close } = createModalHost(modalRoot, 'Tabela do Campeonato', renderBody(), { onClose });

  const wireEvents = () => {
    modalRoot.querySelectorAll('[data-standings-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = btn.dataset.standingsMode;
        const bodyEl = modalRoot.querySelector('.modal-body');
        if (bodyEl) {
          bodyEl.innerHTML = renderBody();
          wireEvents();
        }
      });
    });

    modalRoot.querySelectorAll('[data-player-detail]').forEach((rowEl) => {
      rowEl.addEventListener('click', () => {
        const id = Number(rowEl.dataset.playerDetail);
        close();
        onOpenPlayerHistory(id);
      });
    });
  };

  wireEvents();
}

export function openFactsModal({ modalRoot, facts = [], onOpenPlayerHistory, onClose }) {
  const cardsHtml =
    facts.length === 0
      ? `
        <div class="empty-state">
          <strong>Nenhum fato ainda</strong>
          Registre partidas para gerar curiosidades e estatísticas divertidas.
        </div>
      `
      : `
        <div class="facts-modal-list">
          ${facts
            .map(
              (fact) => `
                <div class="fact-modal-card tone-${escapeHtml(fact.tone || 'news')}">
                  <div class="fact-modal-top">
                    <span class="flashcard-tag">
                      <span aria-hidden="true">${escapeHtml(fact.emoji)}</span>
                      <span>${escapeHtml(fact.category)}</span>
                    </span>
                    <span class="fact-modal-headline">${escapeHtml(fact.headline)}</span>
                  </div>
                  <p class="fact-modal-text">${escapeHtml(fact.text)}</p>
                  ${
                    fact.focusPlayerId
                      ? `<button type="button" class="fact-modal-link" data-fact-player="${fact.focusPlayerId}">Ver perfil e jogos ›</button>`
                      : ''
                  }
                </div>
              `,
            )
            .join('')}
        </div>
      `;

  const { close } = createModalHost(
    modalRoot,
    `Fatos & Resenha (${facts.length})`,
    cardsHtml,
    { onClose },
  );

  modalRoot.querySelectorAll('[data-fact-player]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.factPlayer);
      close();
      onOpenPlayerHistory?.(id);
    });
  });
}

function getStorageModeCopy(mode, diagnostics = null, realtimeStatus = null) {
  const syncSummary = realtimeStatus?.label
    ? ` Sync: ${realtimeStatus.label} (${realtimeStatus.detail || ''})`
    : '';
  if (mode === 'supabase') {
    const wsTip =
      realtimeStatus?.transport === 'poll'
        ? ' Dica: adicione SUPABASE_PUBLISHABLE_KEY na Vercel para acelerar ainda mais via WebSocket.'
        : '';
    return {
      label: 'Nuvem Sincronizada (Supabase Postgres)',
      desc: `Todos os celulares compartilham o mesmo banco em tempo real.${syncSummary}${wsTip}`,
    };
  }
  if (mode === 'cloud') {
    return {
      label: 'Nuvem Sincronizada (Upstash Redis / Vercel KV)',
      desc: `Todos os celulares acessando o link compartilham os mesmos resultados.${syncSummary}`,
    };
  }
  if (mode === 'sqlite') {
    return {
      label: 'Banco Local (SQLite)',
      desc: `Dados salvos em data/pingpong.db.${syncSummary}`,
    };
  }
  if (diagnostics) {
    const missing = [];
    if (!diagnostics.hasSupabaseUrl) missing.push('SUPABASE_URL');
    if (!diagnostics.hasSupabaseSecretKey) missing.push('SUPABASE_SECRET_KEY');
    return {
      label: 'Salvo neste navegador (LocalStorage)',
      desc:
        missing.length > 0
          ? `Variável(is) não detectada(s) na Vercel: ${missing.join(', ')}. Adicione em Settings → Environment Variables e faça Redeploy.`
          : 'Configure SUPABASE_URL e SUPABASE_SECRET_KEY na Vercel e faça Redeploy.',
    };
  }
  return {
    label: 'Salvo neste navegador (LocalStorage)',
    desc: 'Para sincronizar entre vários celulares na Vercel, configure SUPABASE_URL e SUPABASE_SECRET_KEY nas variáveis de ambiente da Vercel e faça redeploy.',
  };
}

export function openSettingsModal({
  modalRoot,
  state,
  realtimeStatus = null,
  onSuccess,
  onToast,
  onClose,
}) {
  const { settings } = state;
  const storageInfo = getStorageModeCopy(state.storageMode, state.serverDiagnostics, realtimeStatus);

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
            <label class="field-label" for="set-pts-victory">Bônus vitória</label>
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

        <div class="filter-row">
          <div class="field-group">
            <label class="field-label" for="set-pts-participation">Pts por jogar</label>
            <input
              type="number"
              inputmode="numeric"
              id="set-pts-participation"
              class="input"
              min="0"
              max="5"
              value="${settings.pointsPerParticipation ?? 1}"
            />
          </div>
          <div class="field-group">
            <label class="field-label" for="set-pts-overtime-loss">Bônus derrota ${settings.pointsToWin - 1}×${settings.pointsToWin - 1}+</label>
            <input
              type="number"
              inputmode="numeric"
              id="set-pts-overtime-loss"
              class="input"
              min="0"
              max="3"
              value="${settings.overtimeLossBonus ?? 1}"
            />
          </div>
        </div>

        <div id="set-pts-preview" style="font-size:0.78rem;color:var(--primary);font-weight:600;background:var(--primary-soft);padding:8px 10px;border-radius:10px;"></div>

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
    { onClose },
  );

  const pointsWinInput = modalRoot.querySelector('#set-points-win');
  const ptsParticipationInput = modalRoot.querySelector('#set-pts-participation');
  const ptsOvertimeInput = modalRoot.querySelector('#set-pts-overtime-loss');
  const ptsVictoryInput = modalRoot.querySelector('#set-pts-victory');
  const ptsPreviewEl = modalRoot.querySelector('#set-pts-preview');
  const syncPtsPreview = () => {
    const target = Number(pointsWinInput?.value || 7);
    const base = Math.max(0, Number(ptsParticipationInput?.value || 0));
    const bonus = Math.max(1, Number(ptsVictoryInput?.value || 1));
    const otBonus = Math.max(0, Number(ptsOvertimeInput?.value || 0));
    const winTotal = base + bonus;
    const otTotal = base + otBonus;
    ptsPreviewEl.textContent =
      otBonus > 0
        ? `Ativo: Vitória = +${winTotal} pts • Derrota ${target - 1}×${target - 1}+ = +${otTotal} pts • Derrota comum = +${base} pt${base === 1 ? '' : 's'}.`
        : base > 0
          ? `Ativo: Vitória = +${winTotal} pts • Derrota = +${base} pt${base === 1 ? '' : 's'}.`
          : `Ativo: apenas o vencedor pontua (+${winTotal} pts por vitória).`;
  };
  syncPtsPreview();
  pointsWinInput?.addEventListener('input', syncPtsPreview);
  ptsParticipationInput?.addEventListener('input', syncPtsPreview);
  ptsOvertimeInput?.addEventListener('input', syncPtsPreview);
  ptsVictoryInput?.addEventListener('input', syncPtsPreview);

  modalRoot.querySelector('#settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const res = await api.updateSettings({
        championshipName: modalRoot.querySelector('#set-champ-name').value.trim(),
        pointsToWin: Number(pointsWinInput.value),
        pointsPerParticipation: Number(ptsParticipationInput.value),
        overtimeLossBonus: Number(ptsOvertimeInput.value),
        pointsPerWin: Number(ptsVictoryInput.value),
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
    const exportPayload = {
      exportedAt: new Date().toISOString(),
      version: 2,
      settings: state.settings,
      players: state.players,
      matches: state.matches,
      doublesMatches: state.doublesMatches || [],
      challenges: state.challenges || [],
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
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
    importBtn.disabled = true;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.importSnapshot(parsed);
      onSuccess(res.state);
      onToast(`Importado: ${res.importedPlayers} jogadores e ${res.importedMatches} partidas!`);
      close();
    } catch (error) {
      onToast(error.message || 'Falha ao importar JSON.', true);
    } finally {
      importInput.value = '';
      importBtn.disabled = false;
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
