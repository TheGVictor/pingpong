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
  const activePlayers = (state.players || [])
    .filter((p) => p.active)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));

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
          O desafiado decide se aceita ou nega o desafio. Se aceitar, o confronto vale pontuação especial!
        </p>
        <div class="challenge-stakes-note">
          <span>Desafiante vs Desafiado</span>
          <span>Vitória <strong>+5 pts</strong> • Derrota <strong>-1 pt</strong></span>
        </div>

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

export function openChallengeBetModal({
  modalRoot,
  challenge,
  currentUser = null,
  onSuccess,
  onToast,
  onClose,
}) {
  if (!challenge) return;
  const voterKey = currentUser?.id ? `user:${currentUser.id}` : 'local:anon';
  const myVote = challenge.betsByUser?.[voterKey] ?? null;

  const c1 = {
    id: challenge.challengerId,
    name: challenge.challengerName,
    color: challenge.challengerColor,
    photoUrl: challenge.challengerPhotoUrl,
  };
  const c2 = {
    id: challenge.challengedId,
    name: challenge.challengedName,
    color: challenge.challengedColor,
    photoUrl: challenge.challengedPhotoUrl,
  };

  const v1 = challenge.voters1 || [];
  const v2 = challenge.voters2 || [];

  const { close } = createModalHost(
    modalRoot,
    '🎯 Aposte no Vencedor',
    `
      <p style="margin:0;font-size:0.84rem;color:var(--text-secondary);">
        Escolha quem você acha que vai ganhar esse X1. Você pode mudar seu palpite até o jogo acontecer!
      </p>

      <div class="bet-options-grid">
        <button type="button" class="bet-option-card ${myVote === c1.id ? 'is-voted' : ''}" data-bet-winner="${c1.id}">
          ${renderAvatar(c1, 'avatar-lg')}
          <div class="bet-option-name">${escapeHtml(getShortName(c1.name))}</div>
          <div class="bet-option-count tabular">${v1.length} voto${v1.length === 1 ? '' : 's'}</div>
          ${myVote === c1.id ? '<span class="bet-my-tag">Seu palpite</span>' : ''}
        </button>

        <div class="bet-vs-badge" aria-hidden="true">×</div>

        <button type="button" class="bet-option-card ${myVote === c2.id ? 'is-voted' : ''}" data-bet-winner="${c2.id}">
          ${renderAvatar(c2, 'avatar-lg')}
          <div class="bet-option-name">${escapeHtml(getShortName(c2.name))}</div>
          <div class="bet-option-count tabular">${v2.length} voto${v2.length === 1 ? '' : 's'}</div>
          ${myVote === c2.id ? '<span class="bet-my-tag">Seu palpite</span>' : ''}
        </button>
      </div>

      ${
        v1.length > 0 || v2.length > 0
          ? `
            <div class="bet-voters-summary">
              <div><strong>${escapeHtml(getShortName(c1.name))}:</strong> ${v1.length > 0 ? escapeHtml(v1.map(getShortName).join(', ')) : 'ninguém ainda'}</div>
              <div><strong>${escapeHtml(getShortName(c2.name))}:</strong> ${v2.length > 0 ? escapeHtml(v2.map(getShortName).join(', ')) : 'ninguém ainda'}</div>
            </div>
          `
          : ''
      }

      <div class="modal-actions-single">
        <button type="button" id="bet-close-btn" class="btn btn-secondary">Fechar</button>
      </div>
    `,
    { onClose },
  );

  modalRoot.querySelector('#bet-close-btn').addEventListener('click', close);

  modalRoot.querySelectorAll('[data-bet-winner]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const winnerId = Number(btn.dataset.betWinner);
      modalRoot.querySelectorAll('[data-bet-winner]').forEach((b) => {
        b.disabled = true;
      });
      try {
        const res = await api.betOnChallenge(challenge.id, winnerId);
        close();
        onSuccess?.(res.state);
        const chosenName = winnerId === c1.id ? c1.name : c2.name;
        onToast?.(`🎯 Palpite registrado em ${getShortName(chosenName)}!`);
      } catch (error) {
        onToast?.(error.message, true);
        modalRoot.querySelectorAll('[data-bet-winner]').forEach((b) => {
          b.disabled = false;
        });
      }
    });
  });
}
