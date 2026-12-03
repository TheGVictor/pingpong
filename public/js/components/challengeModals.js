import { api } from '../api.js';
import { escapeHtml, getShortName, renderAvatar } from '../format.js';
import { createModalHost } from './modalHost.js';

export function openChallengeModal({
  modalRoot,
  state,
  currentUser = null,
  presetChallengedId = null,
  onSuccess,
  onToast,
  onClose,
}) {
  const activePlayers = (state.players || []).filter((p) => p.active);

  if (activePlayers.length < 2) {
    const { close } = createModalHost(
      modalRoot,
      'Jogadores insuficientes',
      `
        <p style="margin:0;color:var(--text-secondary);">
          É necessário ter pelo menos 2 jogadores ativos para lançar um desafio.
        </p>
        <button type="button" id="close-ch-only" class="btn btn-primary">Entendi</button>
      `,
      { onClose },
    );
    modalRoot.querySelector('#close-ch-only').addEventListener('click', close);
    return;
  }

  const linkedId = currentUser?.linkedPlayerId ? Number(currentUser.linkedPlayerId) : null;
  let challengerId =
    linkedId && activePlayers.some((p) => p.id === linkedId) && linkedId !== presetChallengedId
      ? linkedId
      : activePlayers.find((p) => p.id !== presetChallengedId)?.id || activePlayers[0].id;

  let challengedId =
    presetChallengedId && activePlayers.some((p) => p.id === presetChallengedId)
      ? presetChallengedId
      : activePlayers.find((p) => p.id !== challengerId)?.id || activePlayers[1].id;

  let activeSlot = presetChallengedId ? 1 : 2;

  const { close } = createModalHost(
    modalRoot,
    '⚔️ Lançar Desafio (X1)',
    `
      <form id="challenge-form" style="display:flex;flex-direction:column;gap:14px;">
        <p style="margin:0;font-size:0.84rem;color:var(--text-secondary);">
          O desafio fica visível para todo mundo na tela principal com alerta até a partida acontecer!
        </p>

        <div class="duel-slots">
          <button type="button" id="ch-slot-1" class="duel-slot">
            <span id="ch-avatar-1"></span>
            <span class="duel-slot-meta">
              <span class="duel-slot-label">Desafiante</span>
              <span class="duel-slot-name" id="ch-name-1"></span>
            </span>
          </button>

          <button type="button" id="ch-swap-btn" class="swap-btn" aria-label="Inverter" title="Inverter">⇄</button>

          <button type="button" id="ch-slot-2" class="duel-slot">
            <span id="ch-avatar-2"></span>
            <span class="duel-slot-meta">
              <span class="duel-slot-label">Desafiado</span>
              <span class="duel-slot-name" id="ch-name-2"></span>
            </span>
          </button>
        </div>

        <div id="ch-picker-area"></div>

        <div class="field-group">
          <label class="field-label" for="ch-message">Recado / Aposta (opcional)</label>
          <input
            type="text"
            id="ch-message"
            class="input"
            maxlength="120"
            placeholder="Ex.: Vale o café da tarde! Hoje você não escapa!"
          />
        </div>

        <div class="modal-actions">
          <button type="button" id="ch-cancel-btn" class="btn btn-secondary">Cancelar</button>
          <button type="submit" id="ch-submit-btn" class="btn btn-accent">
            ⚔️ Enviar Desafio
          </button>
        </div>
      </form>
    `,
    { onClose },
  );

  const slot1Btn = modalRoot.querySelector('#ch-slot-1');
  const slot2Btn = modalRoot.querySelector('#ch-slot-2');
  const pickerArea = modalRoot.querySelector('#ch-picker-area');
  const submitBtn = modalRoot.querySelector('#ch-submit-btn');

  const getPlayer = (id) => activePlayers.find((p) => p.id === Number(id)) || activePlayers[0];

  const syncAll = () => {
    const p1 = getPlayer(challengerId);
    const p2 = getPlayer(challengedId);
    slot1Btn.classList.toggle('is-picking', activeSlot === 1);
    slot2Btn.classList.toggle('is-picking', activeSlot === 2);
    modalRoot.querySelector('#ch-avatar-1').innerHTML = renderAvatar(p1, 'avatar-sm');
    modalRoot.querySelector('#ch-avatar-2').innerHTML = renderAvatar(p2, 'avatar-sm');
    modalRoot.querySelector('#ch-name-1').textContent = getShortName(p1.name);
    modalRoot.querySelector('#ch-name-2').textContent = getShortName(p2.name);

    pickerArea.innerHTML = `
      <div class="player-chips">
        ${activePlayers
          .map((p) => {
            const cls = p.id === challengerId ? 'is-p1' : p.id === challengedId ? 'is-p2' : '';
            return `
              <button type="button" class="player-chip ${cls}" data-ch-pick="${p.id}">
                <span class="player-chip-dot" style="background:${p.color}"></span>
                <span>${escapeHtml(getShortName(p.name))}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;

    pickerArea.querySelectorAll('[data-ch-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = Number(btn.dataset.chPick);
        if (activeSlot === 1) {
          if (picked === challengedId) challengedId = challengerId;
          challengerId = picked;
          activeSlot = 2;
        } else {
          if (picked === challengerId) challengerId = challengedId;
          challengedId = picked;
          activeSlot = 1;
        }
        syncAll();
      });
    });
  };

  slot1Btn.addEventListener('click', () => {
    activeSlot = 1;
    syncAll();
  });
  slot2Btn.addEventListener('click', () => {
    activeSlot = 2;
    syncAll();
  });

  modalRoot.querySelector('#ch-swap-btn').addEventListener('click', () => {
    const tmp = challengerId;
    challengerId = challengedId;
    challengedId = tmp;
    syncAll();
  });

  modalRoot.querySelector('#ch-cancel-btn').addEventListener('click', close);

  modalRoot.querySelector('#challenge-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    submitBtn.disabled = true;
    try {
      const message = modalRoot.querySelector('#ch-message').value.trim();
      const res = await api.createChallenge({ challengerId, challengedId, message });
      close();
      onSuccess?.(res.state);
      const p1 = getPlayer(challengerId);
      const p2 = getPlayer(challengedId);
      onToast?.(`⚔️ Desafio lançado: ${getShortName(p1.name)} vs ${getShortName(p2.name)}!`);
    } catch (error) {
      onToast?.(error.message, true);
      submitBtn.disabled = false;
    }
  });

  syncAll();
}
