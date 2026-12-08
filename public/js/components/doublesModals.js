import { api } from '../api.js';
import {
  computeDoublesTeamRivalries,
  DEFAULT_SETTINGS,
  getLatestDoublesWinnerIds,
  getMatchPointBreakdown,
  getMatchScoreAward,
  getTeamKey,
  validateDoublesMatchInput,
} from '../domain.js';
import {
  escapeHtml,
  formatAddedTimestamp,
  formatDateTime,
  formatDiff,
  getFirstName,
  getShortName,
  renderAvatar,
} from '../format.js';
import { createModalHost } from './modalHost.js';

function toLocalDateTimeValue(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function renderDoublesAvatars(p1, p2, sizeClass = 'avatar-sm') {
  return `
    <span class="doubles-avatar-pair">
      ${renderAvatar(p1, sizeClass)}
      ${renderAvatar(p2, sizeClass)}
    </span>
  `;
}

export function openDoublesMatchModal({
  modalRoot,
  state,
  options = {},
  onSuccess,
  onToast,
  onClose,
}) {
  const { match = null, team1 = null, team2 = null } = options;
  const usedIds = new Set(
    match
      ? [
          match.team1Player1Id,
          match.team1Player2Id,
          match.team2Player1Id,
          match.team2Player2Id,
        ]
      : [],
  );
  const selectablePlayers = state.players
    .filter((p) => p.active || usedIds.has(p.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));

  if (selectablePlayers.length < 4) {
    const { close } = createModalHost(
      modalRoot,
      'Jogadores insuficientes',
      `
        <p style="margin:0;color:var(--text-secondary);">
          São necessários pelo menos 4 jogadores ativos para registrar uma partida de duplas.
        </p>
        <button type="button" id="close-doubles-only-btn" class="btn btn-primary">Entendi</button>
      `,
      { onClose },
    );
    modalRoot.querySelector('#close-doubles-only-btn').addEventListener('click', close);
    return;
  }

  const pickUniqueSlot = (preferredId, taken) => {
    if (preferredId && !taken.has(preferredId) && selectablePlayers.some((p) => p.id === preferredId)) {
      taken.add(preferredId);
      return preferredId;
    }
    const fallback = selectablePlayers.find((p) => !taken.has(p.id)) || selectablePlayers[0];
    taken.add(fallback.id);
    return fallback.id;
  };

  const keptWinningDuo =
    !match && !team1 && !team2
      ? getLatestDoublesWinnerIds(state.doublesMatches, selectablePlayers)
      : null;

  let slots;
  if (match) {
    slots = [
      match.team1Player1Id,
      match.team1Player2Id,
      match.team2Player1Id,
      match.team2Player2Id,
    ];
  } else if (keptWinningDuo) {
    slots = [keptWinningDuo[0], keptWinningDuo[1], null, null];
  } else {
    const takenIds = new Set();
    slots = [
      pickUniqueSlot(team1?.[0], takenIds),
      pickUniqueSlot(team1?.[1], takenIds),
      pickUniqueSlot(team2?.[0], takenIds),
      pickUniqueSlot(team2?.[1], takenIds),
    ];
  }

  let activeSlotIdx = keptWinningDuo ? 2 : 0;
  let score1Raw = match ? String(match.score1) : '';
  let score2Raw = match ? String(match.score2) : '';
  let currentSettings = { ...(state.settings || DEFAULT_SETTINGS) };
  const useChipsPicker = selectablePlayers.length <= 16;
  const teamNamesMap = state.teamNames || {};
  let team1NameEdited = false;
  let team2NameEdited = false;
  let team1NameVal =
    slots[0] && slots[1] ? teamNamesMap[getTeamKey(slots[0], slots[1])] || '' : '';
  let team2NameVal =
    slots[2] && slots[3] ? teamNamesMap[getTeamKey(slots[2], slots[3])] || '' : '';

  const { close } = createModalHost(
    modalRoot,
    match ? 'Editar Partida de Duplas' : 'Registrar Partida de Duplas',
    `
      <form id="doubles-entry-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="doubles-teams-slots">
          <div class="doubles-team-box is-t1">
            <div class="doubles-team-box-header">
              <span class="doubles-team-box-title">Dupla A</span>
              <input
                type="text"
                id="dteam-name-1"
                class="doubles-team-name-input"
                maxlength="40"
                placeholder="Nome da dupla (opcional)"
                value="${escapeHtml(team1NameVal)}"
              />
            </div>
            <div class="doubles-team-pair-btns">
              <button type="button" class="duel-slot is-picking" data-dslot="0">
                <span id="dslot-avatar-0"></span>
                <span class="duel-slot-meta">
                  <span class="duel-slot-label">#1</span>
                  <span class="duel-slot-name" id="dslot-name-0"></span>
                </span>
              </button>
              <button type="button" class="duel-slot" data-dslot="1">
                <span id="dslot-avatar-1"></span>
                <span class="duel-slot-meta">
                  <span class="duel-slot-label">#2</span>
                  <span class="duel-slot-name" id="dslot-name-1"></span>
                </span>
              </button>
            </div>
          </div>

          <button type="button" id="swap-doubles-btn" class="swap-btn" aria-label="Inverter duplas" title="Inverter lados">⇄</button>

          <div class="doubles-team-box is-t2">
            <div class="doubles-team-box-header">
              <span class="doubles-team-box-title">Dupla B</span>
              <input
                type="text"
                id="dteam-name-2"
                class="doubles-team-name-input"
                maxlength="40"
                placeholder="Nome da dupla (opcional)"
                value="${escapeHtml(team2NameVal)}"
              />
            </div>
            <div class="doubles-team-pair-btns">
              <button type="button" class="duel-slot" data-dslot="2">
                <span id="dslot-avatar-2"></span>
                <span class="duel-slot-meta">
                  <span class="duel-slot-label">#3</span>
                  <span class="duel-slot-name" id="dslot-name-2"></span>
                </span>
              </button>
              <button type="button" class="duel-slot" data-dslot="3">
                <span id="dslot-avatar-3"></span>
                <span class="duel-slot-meta">
                  <span class="duel-slot-label">#4</span>
                  <span class="duel-slot-name" id="dslot-name-3"></span>
                </span>
              </button>
            </div>
          </div>
        </div>

        <div id="doubles-picker-area"></div>

        <div class="simple-score-board">
          <div class="simple-score-grid">
            <div class="simple-score-col">
              <label class="simple-score-name" for="dscore-input-1" id="dscore-label-1"></label>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                max="99"
                id="dscore-input-1"
                class="simple-score-input tabular"
                placeholder="0"
                value="${escapeHtml(score1Raw)}"
              />
            </div>

            <span class="simple-score-x" aria-hidden="true">×</span>

            <div class="simple-score-col">
              <label class="simple-score-name" for="dscore-input-2" id="dscore-label-2"></label>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                max="99"
                id="dscore-input-2"
                class="simple-score-input tabular"
                placeholder="0"
                value="${escapeHtml(score2Raw)}"
              />
            </div>
          </div>
          <div class="simple-score-hint" id="doubles-rule-hint"></div>
        </div>

        <div id="doubles-status-banner" class="rule-status-banner is-warn"></div>

        <div class="modal-actions">
          <button type="button" id="cancel-doubles-btn" class="btn btn-secondary">Cancelar</button>
          <button type="submit" id="save-doubles-btn" class="btn btn-accent" disabled>
            ${match ? 'Salvar Alterações' : 'Salvar Placar'}
          </button>
        </div>
      </form>
    `,
    { onClose },
  );

  const formEl = modalRoot.querySelector('#doubles-entry-form');
  const pickerArea = modalRoot.querySelector('#doubles-picker-area');
  const scoreLabel1 = modalRoot.querySelector('#dscore-label-1');
  const scoreLabel2 = modalRoot.querySelector('#dscore-label-2');
  const scoreInput1 = modalRoot.querySelector('#dscore-input-1');
  const scoreInput2 = modalRoot.querySelector('#dscore-input-2');
  const ruleHint = modalRoot.querySelector('#doubles-rule-hint');
  const statusBanner = modalRoot.querySelector('#doubles-status-banner');
  const saveBtn = modalRoot.querySelector('#save-doubles-btn');
  const teamNameInput1 = modalRoot.querySelector('#dteam-name-1');
  const teamNameInput2 = modalRoot.querySelector('#dteam-name-2');
  const teamBoxTitle1 = modalRoot.querySelector('.doubles-team-box.is-t1 .doubles-team-box-title');

  const getPlayer = (id) =>
    id ? selectablePlayers.find((p) => p.id === Number(id)) || null : null;

  const parseScore = (raw) => {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isInteger(num) && num >= 0 ? num : Number.NaN;
  };

  const renderPicker = () => {
    if (useChipsPicker) {
      pickerArea.innerHTML = `
        <div class="player-chips" aria-label="Escolha os 4 jogadores">
          ${selectablePlayers
            .map((p) => {
              const idx = slots.indexOf(p.id);
              const cls = idx === 0 || idx === 1 ? 'is-p1' : idx === 2 || idx === 3 ? 'is-p2' : '';
              const badge =
                idx === 0 || idx === 1 ? 'A' : idx === 2 || idx === 3 ? 'B' : '';
              return `
                <button type="button" class="player-chip ${cls}" data-pick-dplayer="${p.id}">
                  <span class="player-chip-dot" style="background:${p.color}"></span>
                  <span>${escapeHtml(getShortName(p.name))}</span>
                  ${badge ? `<span class="chip-team-tag">${badge}</span>` : ''}
                </button>
              `;
            })
            .join('')}
        </div>
      `;

      pickerArea.querySelectorAll('[data-pick-dplayer]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pickedId = Number(btn.dataset.pickDplayer);
          const existingIdx = slots.indexOf(pickedId);
          if (existingIdx !== -1 && existingIdx !== activeSlotIdx) {
            slots[existingIdx] = slots[activeSlotIdx];
          }
          slots[activeSlotIdx] = pickedId;
          const nextEmptyAfter = slots.findIndex((id, idx) => idx > activeSlotIdx && !id);
          const anyEmpty = slots.findIndex((id) => !id);
          activeSlotIdx =
            nextEmptyAfter !== -1
              ? nextEmptyAfter
              : anyEmpty !== -1
                ? anyEmpty
                : (activeSlotIdx + 1) % 4;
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
          <select id="dfallback-0" class="select">${optionsHtml}</select>
          <select id="dfallback-1" class="select">${optionsHtml}</select>
          <select id="dfallback-2" class="select">${optionsHtml}</select>
          <select id="dfallback-3" class="select">${optionsHtml}</select>
        </div>
      `;
      for (let i = 0; i < 4; i += 1) {
        const sel = pickerArea.querySelector(`#dfallback-${i}`);
        sel.value = slots[i] ? String(slots[i]) : '';
        sel.addEventListener('change', () => {
          slots[i] = sel.value ? Number(sel.value) : null;
          syncAll();
        });
      }
    }
  };

  const syncStatusBanner = () => {
    const p1 = getPlayer(slots[0]);
    const p2 = getPlayer(slots[1]);
    const p3 = getPlayer(slots[2]);
    const p4 = getPlayer(slots[3]);
    const s1 = parseScore(score1Raw);
    const s2 = parseScore(score2Raw);

    if (!p1 || !p2 || !p3 || !p4) {
      statusBanner.className = 'rule-status-banner is-warn';
      statusBanner.textContent =
        keptWinningDuo && p1 && p2
          ? `🏆 ${teamNameVal1OrDefault()} mantida! Selecione os 2 adversários na Dupla B e digite o placar.`
          : 'Selecione os 4 jogadores (2 em cada dupla) e digite o placar.';
      saveBtn.disabled = true;
      saveBtn.textContent = match ? 'Salvar Alterações' : 'Salvar Placar';
      return;
    }

    if (s1 === null || s2 === null) {
      statusBanner.className = 'rule-status-banner is-warn';
      statusBanner.textContent = `Digite os pontos de cada dupla (até ${currentSettings.pointsToWin} pontos).`;
      saveBtn.disabled = true;
      saveBtn.textContent = match ? 'Salvar Alterações' : 'Salvar Placar';
      return;
    }

    const check = validateDoublesMatchInput({
      team1Player1Id: slots[0],
      team1Player2Id: slots[1],
      team2Player1Id: slots[2],
      team2Player2Id: slots[3],
      score1: s1,
      score2: s2,
      settings: currentSettings,
    });

    if (check.valid) {
      const winNames =
        check.winningTeam === 1
          ? teamNameVal1OrDefault()
          : teamNameVal2OrDefault();
      const { isDeuce, winnerPoints, loserPoints } = getMatchScoreAward(s1, s2, currentSettings);
      const lossNote =
        loserPoints > 0
          ? isDeuce && loserPoints > (currentSettings.pointsPerParticipation ?? 1)
            ? ` • perdedores +${loserPoints} pts (jogo duro!)`
            : ` • perdedores +${loserPoints} pt${loserPoints > 1 ? 's' : ''}`
          : '';
      statusBanner.className = 'rule-status-banner is-ok';
      statusBanner.innerHTML = `<span><strong>${escapeHtml(winNames)}</strong> venceram por <strong>${s1} × ${s2}</strong> (+${winnerPoints} pts cada${lossNote})</span>`;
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
        <button type="button" id="dtoggle-rule-inline-btn" class="btn btn-sm btn-primary">${escapeHtml(btnText)}</button>
      `;
      statusBanner.querySelector('#dtoggle-rule-inline-btn').addEventListener('click', async () => {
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
        check.code === 'DUPLICATE_PLAYER' ||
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

  const teamNameVal1OrDefault = () => {
    const custom = teamNameInput1?.value.trim();
    if (custom) return custom;
    const p1 = getPlayer(slots[0]);
    const p2 = getPlayer(slots[1]);
    if (!p1 || !p2) return 'Dupla A';
    return `${getFirstName(p1.name)} & ${getFirstName(p2.name)}`;
  };

  const teamNameVal2OrDefault = () => {
    const custom = teamNameInput2?.value.trim();
    if (custom) return custom;
    const p3 = getPlayer(slots[2]);
    const p4 = getPlayer(slots[3]);
    if (!p3 || !p4) return 'Dupla B';
    return `${getFirstName(p3.name)} & ${getFirstName(p4.name)}`;
  };

  const syncLabelsAndStatus = () => {
    modalRoot.querySelectorAll('[data-dslot]').forEach((btn) => {
      const idx = Number(btn.dataset.dslot);
      btn.classList.toggle('is-picking', idx === activeSlotIdx);
      const p = getPlayer(slots[idx]);
      btn.classList.toggle('is-empty', !p);
      modalRoot.querySelector(`#dslot-avatar-${idx}`).innerHTML = p
        ? renderAvatar(p, 'avatar-sm')
        : '<span class="avatar avatar-sm avatar-placeholder">?</span>';
      modalRoot.querySelector(`#dslot-name-${idx}`).textContent = p
        ? getShortName(p.name)
        : 'Escolher...';
    });

    if (teamBoxTitle1) {
      const hasKeptDuo =
        keptWinningDuo && slots[0] === keptWinningDuo[0] && slots[1] === keptWinningDuo[1];
      teamBoxTitle1.textContent = hasKeptDuo ? 'Dupla A • 🏆 Vencedora' : 'Dupla A';
    }

    if (!team1NameEdited && teamNameInput1) {
      team1NameVal =
        slots[0] && slots[1] ? teamNamesMap[getTeamKey(slots[0], slots[1])] || '' : '';
      teamNameInput1.value = team1NameVal;
    }
    if (!team2NameEdited && teamNameInput2) {
      team2NameVal =
        slots[2] && slots[3] ? teamNamesMap[getTeamKey(slots[2], slots[3])] || '' : '';
      teamNameInput2.value = team2NameVal;
    }

    const { winPoints, lossPoints, overtimeLossPoints } = getMatchPointBreakdown(currentSettings);
    const deuceAt = Number(currentSettings.pointsToWin || 7) - 1;
    const ptsLabel =
      overtimeLossPoints > lossPoints
        ? `V +${winPoints} / ${deuceAt}×${deuceAt}+ +${overtimeLossPoints} / D +${lossPoints}`
        : lossPoints > 0
          ? `V +${winPoints} pts / J +${lossPoints} pt`
          : `Vitória = ${winPoints} pts`;
    scoreLabel1.textContent = teamNameVal1OrDefault();
    scoreLabel2.textContent = teamNameVal2OrDefault();
    ruleHint.textContent = `Partida até ${currentSettings.pointsToWin} pts • ${
      currentSettings.winByTwo ? 'Vai a 2 no empate' : 'Direto'
    } • ${ptsLabel}`;

    syncStatusBanner();
  };

  const syncAll = () => {
    renderPicker();
    syncLabelsAndStatus();
  };

  modalRoot.querySelectorAll('[data-dslot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeSlotIdx = Number(btn.dataset.dslot);
      syncAll();
    });
  });

  modalRoot.querySelector('#swap-doubles-btn').addEventListener('click', () => {
    slots = [slots[2], slots[3], slots[0], slots[1]];
    const tmpS = score1Raw;
    score1Raw = score2Raw;
    score2Raw = tmpS;
    scoreInput1.value = score1Raw;
    scoreInput2.value = score2Raw;
    const tmpN = teamNameInput1.value;
    teamNameInput1.value = teamNameInput2.value;
    teamNameInput2.value = tmpN;
    const tmpE = team1NameEdited;
    team1NameEdited = team2NameEdited;
    team2NameEdited = tmpE;
    syncAll();
  });

  teamNameInput1?.addEventListener('input', () => {
    team1NameEdited = true;
    scoreLabel1.textContent = teamNameVal1OrDefault();
    syncStatusBanner();
  });
  teamNameInput2?.addEventListener('input', () => {
    team2NameEdited = true;
    scoreLabel2.textContent = teamNameVal2OrDefault();
    syncStatusBanner();
  });

  scoreInput1.addEventListener('input', () => {
    score1Raw = scoreInput1.value;
    syncStatusBanner();
  });
  scoreInput2.addEventListener('input', () => {
    score2Raw = scoreInput2.value;
    syncStatusBanner();
  });

  modalRoot.querySelector('#cancel-doubles-btn').addEventListener('click', close);

  formEl.addEventListener('submit', async (event) => {
    event.preventDefault();
    const s1 = parseScore(score1Raw);
    const s2 = parseScore(score2Raw);
    if (slots.some((id) => !id) || s1 === null || s2 === null) return;

    const rawT1Name = teamNameInput1 ? teamNameInput1.value.trim() : '';
    const rawT2Name = teamNameInput2 ? teamNameInput2.value.trim() : '';
    const existingT1Name =
      slots[0] && slots[1] ? teamNamesMap[getTeamKey(slots[0], slots[1])] || '' : '';
    const existingT2Name =
      slots[2] && slots[3] ? teamNamesMap[getTeamKey(slots[2], slots[3])] || '' : '';

    const payload = {
      team1Player1Id: slots[0],
      team1Player2Id: slots[1],
      team2Player1Id: slots[2],
      team2Player2Id: slots[3],
      score1: s1,
      score2: s2,
      ...(rawT1Name !== existingT1Name ? { team1Name: rawT1Name } : {}),
      ...(rawT2Name !== existingT2Name ? { team2Name: rawT2Name } : {}),
    };

    saveBtn.disabled = true;
    try {
      const res = match
        ? await api.updateDoublesMatch(match.id, payload)
        : await api.createDoublesMatch(payload);
      close();
      onSuccess(res.state);
      onToast(match ? 'Partida de duplas atualizada!' : 'Placar de duplas salvo!');
    } catch (error) {
      onToast(error.message, true);
      syncStatusBanner();
    }
  });

  syncAll();
}

export function openConfirmDeleteDoublesMatchModal({
  modalRoot,
  match,
  onSuccess,
  onToast,
  onClose,
}) {
  const t1 = `${getShortName(match.team1Player1Name)} & ${getShortName(match.team1Player2Name)}`;
  const t2 = `${getShortName(match.team2Player1Name)} & ${getShortName(match.team2Player2Name)}`;

  const { close } = createModalHost(
    modalRoot,
    'Excluir Partida de Duplas',
    `
      <p style="margin:0;color:var(--text-secondary);">
        Tem certeza que deseja excluir o placar
        <strong>${escapeHtml(t1)} ${match.score1} × ${match.score2} ${escapeHtml(t2)}</strong>?
      </p>
      <div class="modal-actions">
        <button type="button" id="cancel-del-dmatch" class="btn btn-secondary">Voltar</button>
        <button type="button" id="confirm-del-dmatch" class="btn btn-danger">Excluir</button>
      </div>
    `,
    { onClose },
  );

  modalRoot.querySelector('#cancel-del-dmatch').addEventListener('click', close);
  modalRoot.querySelector('#confirm-del-dmatch').addEventListener('click', async () => {
    try {
      const res = await api.deleteDoublesMatch(match.id);
      close();
      onSuccess(res.state);
      onToast('Partida de duplas removida.');
    } catch (error) {
      onToast(error.message, true);
    }
  });
}

export function openDoublesTeamModal({
  modalRoot,
  teamKey,
  state,
  onPlayMatch,
  onEditMatch,
  onDeleteMatch,
  onClose,
}) {
  const team = (state.doublesTeams || []).find((t) => t.teamKey === teamKey);
  if (!team) return;

  const playersById = new Map(state.players.map((p) => [p.id, p]));
  const p1 = playersById.get(team.player1Id) || {
    id: team.player1Id,
    name: team.player1Name,
    color: team.player1Color,
    photoUrl: team.player1PhotoUrl,
  };
  const p2 = playersById.get(team.player2Id) || {
    id: team.player2Id,
    name: team.player2Name,
    color: team.player2Color,
    photoUrl: team.player2PhotoUrl,
  };

  const rivalries = computeDoublesTeamRivalries(
    teamKey,
    state.doublesMatches || [],
    state.doublesTeams || [],
  );

  const chem = team.chemistry || {
    emoji: '🤝',
    label: 'Equilibrada',
    tone: 'neutral',
    delta: 0,
    description: '',
  };

  const renderRivalriesHtml = () => {
    if (rivalries.length === 0) {
      return `
        <div class="empty-state" style="padding:18px 12px;">
          <strong>Nenhum confronto registrado</strong>
        </div>
      `;
    }

    return rivalries
      .map((riv, idx) => {
        const opp = riv.opponentTeam;
        const oppP1 = opp
          ? {
              name: opp.player1Name,
              color: opp.player1Color,
              photoUrl: opp.player1PhotoUrl,
            }
          : { name: 'Dupla', color: '#64748b' };
        const oppP2 = opp
          ? {
              name: opp.player2Name,
              color: opp.player2Color,
              photoUrl: opp.player2PhotoUrl,
            }
          : { name: '?', color: '#64748b' };
        const oppLabel = opp
          ? opp.customName || `${getShortName(opp.player1Name)} & ${getShortName(opp.player2Name)}`
          : riv.opponentTeamKey;

        const isLeading = riv.wins > riv.losses;
        const isTrailing = riv.wins < riv.losses;
        const scoreCls = isLeading ? 'is-leading' : isTrailing ? 'is-trailing' : 'is-tied';

        const matchesHtml = riv.matches
          .map((m) => {
            const authorName = m.addedByName ? getFirstName(m.addedByName) : '';
            const addedStamp = formatAddedTimestamp(m.createdAt || m.playedAt);
            const addedLine = authorName
              ? `Adicionado por ${authorName}, ${addedStamp}`
              : addedStamp
                ? `Adicionado ${addedStamp}`
                : '';

            const { isDeuce, winnerPoints, loserPoints } = getMatchScoreAward(
              m.myScore,
              m.oppScore,
              state.settings,
            );
            const { lossPoints } = getMatchPointBreakdown(state.settings);
            const resultText = m.won
              ? `Vitória (+${winnerPoints} pts)`
              : loserPoints > 0
                ? isDeuce && loserPoints > lossPoints
                  ? `Derrota • jogo duro (+${loserPoints} pts)`
                  : `Derrota (+${loserPoints} pt${loserPoints > 1 ? 's' : ''})`
                : 'Derrota';

            return `
              <div class="history-match-row rivalry-submatch-row">
                <div class="history-match-left">
                  <div class="history-match-info">
                    <div class="history-match-sub">
                      <span class="${m.won ? 'diff-pos' : 'diff-neg'}" style="font-weight:700;">
                        ${resultText}
                      </span>
                      • ${escapeHtml(formatDateTime(m.playedAt))}
                      ${m.notes ? `• ${escapeHtml(m.notes)}` : ''}
                    </div>
                    ${addedLine ? `<div class="history-match-added">${escapeHtml(addedLine)}</div>` : ''}
                  </div>
                </div>
                <div class="history-match-right">
                  <span class="history-score-pill ${m.won ? 'is-win' : 'is-loss'} tabular">
                    ${m.myScore} × ${m.oppScore}
                  </span>
                  <div class="history-row-actions">
                    <button
                      type="button"
                      class="icon-btn-tiny"
                      data-edit-dmatch="${m.id}"
                      aria-label="Editar partida"
                      title="Editar placar"
                    >✎</button>
                    <button
                      type="button"
                      class="icon-btn-tiny is-danger"
                      data-delete-dmatch="${m.id}"
                      aria-label="Excluir partida"
                      title="Excluir partida"
                    >✕</button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

        return `
          <details class="rivalry-accordion" ${idx === 0 ? 'open' : ''}>
            <summary class="rivalry-summary-row">
              <div class="rivalry-opp-side">
                ${renderDoublesAvatars(oppP1, oppP2, 'avatar-sm')}
                <div class="rivalry-opp-meta">
                  <div class="rivalry-opp-name">vs ${escapeHtml(oppLabel)}</div>
                  <div class="rivalry-opp-sub tabular">
                    ${riv.totalMatches} jogo${riv.totalMatches > 1 ? 's' : ''} • Saldo ${formatDiff(riv.pointDiff)} pts
                  </div>
                </div>
              </div>
              <div class="rivalry-score-badge ${scoreCls} tabular">
                <span>${riv.wins} × ${riv.losses}</span>
                <span class="rivalry-chevron" aria-hidden="true">▾</span>
              </div>
            </summary>
            <div class="rivalry-matches-drawer">
              ${matchesHtml}
            </div>
          </details>
        `;
      })
      .join('');
  };

  const { close } = createModalHost(
    modalRoot,
    'Detalhes da Dupla',
    `
      <div class="profile-modal-hero">
        ${renderDoublesAvatars(p1, p2, 'avatar-lg')}
        <div class="profile-modal-title">
          <div class="profile-modal-name">
            ${escapeHtml(
              team.customName || `${getShortName(p1.name)} & ${getShortName(p2.name)}`,
            )}
          </div>
          <div class="profile-modal-meta">
            ${
              team.customName
                ? `${escapeHtml(getShortName(p1.name))} & ${escapeHtml(getShortName(p2.name))} • `
                : ''
            }${team.played} jogo${team.played === 1 ? '' : 's'} juntos • ${team.wins}V - ${team.losses}D
          </div>
        </div>
      </div>

      <div class="chemistry-card tone-${escapeHtml(chem.tone)}">
        <div class="chemistry-card-top">
          <span class="chemistry-badge tone-${escapeHtml(chem.tone)}">
            <span>${escapeHtml(chem.emoji)}</span>
            <span>Química: ${escapeHtml(chem.label)}</span>
          </span>
          <span class="chemistry-delta tabular">
            ${team.played >= 2 ? `${chem.delta >= 0 ? '+' : ''}${chem.delta}% vs média` : 'Em teste'}
          </span>
        </div>
        <div class="chemistry-card-desc">
          ${escapeHtml(chem.description)}
          ${
            team.played >= 2
              ? ` (Dupla: <strong>${team.winRate}%</strong> • Média individual: <strong>${team.avgPartnerWinRate}%</strong>)`
              : ''
          }
        </div>
      </div>

      <div class="kpi-strip">
        <div class="kpi-box">
          <span class="kpi-value tabular">${team.winRate}%</span>
          <span class="kpi-label">Vitórias</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-value tabular">${team.wins}V - ${team.losses}D</span>
          <span class="kpi-label">Placar geral</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-value tabular">${formatDiff(team.pointDiff)}</span>
          <span class="kpi-label">Saldo (${team.pointsFor}:${team.pointsAgainst})</span>
        </div>
      </div>

      <div class="modal-actions-single">
        <button type="button" id="team-new-match-btn" class="btn btn-accent">
          + Novo Jogo com essa Dupla
        </button>
      </div>

      <div>
        <h3 class="card-title" style="margin-bottom:4px;">Confrontos contra outras duplas (${rivalries.length})</h3>
        <p class="card-subtitle" style="margin-bottom:10px;">
          Toque em um confronto (ex.: 6 × 1) para ver os placares de cada partida
        </p>
        <div class="rivalries-list">
          ${renderRivalriesHtml()}
        </div>
      </div>
    `,
    { onClose },
  );

  modalRoot.querySelector('#team-new-match-btn').addEventListener('click', () => {
    close();
    onPlayMatch?.([team.player1Id, team.player2Id]);
  });

  modalRoot.querySelectorAll('[data-edit-dmatch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const match = (state.doublesMatches || []).find(
        (m) => m.id === Number(btn.dataset.editDmatch),
      );
      if (match) {
        close();
        onEditMatch?.(match, teamKey);
      }
    });
  });

  modalRoot.querySelectorAll('[data-delete-dmatch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const match = (state.doublesMatches || []).find(
        (m) => m.id === Number(btn.dataset.deleteDmatch),
      );
      if (match) {
        close();
        onDeleteMatch?.(match, teamKey);
      }
    });
  });
}
