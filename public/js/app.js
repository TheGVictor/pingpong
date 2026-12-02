import { api } from './api.js';
import {
  openConfirmDeleteMatchModal,
  openConfirmDeletePlayerModal,
  openMatchModal,
  openPlayerHistoryModal,
  openPlayerModal,
  openSettingsModal,
  openStandingsModal,
} from './components/modals.js';
import { renderProfilesView } from './components/profilesView.js';
import { escapeHtml } from './format.js';

const mainContent = document.getElementById('main-content');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toast-root');
const headerTitle = document.getElementById('header-title');
const rulesBadgeBtn = document.getElementById('rules-badge-btn');

let appState = null;

function showToast(message, isError = false) {
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'is-error' : ''}`;
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3000);
}

function updateHeader() {
  if (!appState) return;
  const { settings } = appState;
  headerTitle.textContent = settings.championshipName;
  rulesBadgeBtn.textContent = `1 set • ${settings.pointsToWin} pts • Vitória = ${settings.pointsPerWin} pts${
    settings.winByTwo ? ' • Vai a 2' : ''
  }`;
}

function applyNewState(nextState) {
  appState = nextState;
  renderApp();
}

function handleOpenMatchModal(options = {}, returnToPlayerId = null) {
  if (!appState) return;
  openMatchModal({
    modalRoot,
    state: appState,
    options,
    onSuccess: (nextState) => {
      applyNewState(nextState);
      if (returnToPlayerId) {
        handleOpenPlayerHistory(returnToPlayerId);
      }
    },
    onToast: showToast,
  });
}

function handleOpenPlayerModal(player = null, returnToPlayerId = null) {
  if (!appState) return;
  openPlayerModal({
    modalRoot,
    player,
    state: appState,
    onSuccess: (nextState) => {
      applyNewState(nextState);
      if (returnToPlayerId && nextState.players.some((p) => p.id === returnToPlayerId)) {
        handleOpenPlayerHistory(returnToPlayerId);
      }
    },
    onDeleteRequest: (targetPlayer) =>
      openConfirmDeletePlayerModal({
        modalRoot,
        player: targetPlayer,
        onSuccess: applyNewState,
        onToast: showToast,
      }),
    onToast: showToast,
  });
}

function handleOpenPlayerHistory(playerId) {
  if (!appState) return;
  openPlayerHistoryModal({
    modalRoot,
    playerId,
    state: appState,
    onPlayWithPlayer: (p1Id) => handleOpenMatchModal({ player1Id: p1Id }, playerId),
    onEditPlayer: (player) => handleOpenPlayerModal(player, playerId),
    onEditMatch: (match) => handleOpenMatchModal({ match }, playerId),
    onDeleteMatch: (match) =>
      openConfirmDeleteMatchModal({
        modalRoot,
        match,
        onSuccess: (nextState) => {
          applyNewState(nextState);
          handleOpenPlayerHistory(playerId);
        },
        onToast: showToast,
      }),
  });
}

function renderApp() {
  updateHeader();
  if (!appState) return;

  renderProfilesView({
    container: mainContent,
    state: appState,
    onOpenPlayerHistory: handleOpenPlayerHistory,
    onOpenNewPlayer: () => handleOpenPlayerModal(null),
    onOpenMatchModal: (opts) => handleOpenMatchModal(opts),
  });
}

document.getElementById('mobile-fab-match').addEventListener('click', () => handleOpenMatchModal());
document.getElementById('desktop-new-match-btn').addEventListener('click', () => handleOpenMatchModal());

document.getElementById('open-standings-btn').addEventListener('click', () => {
  if (!appState) return;
  openStandingsModal({
    modalRoot,
    state: appState,
    onOpenPlayerHistory: handleOpenPlayerHistory,
  });
});

const openSettings = () => {
  if (!appState) return;
  openSettingsModal({
    modalRoot,
    state: appState,
    onSuccess: applyNewState,
    onToast: showToast,
  });
};

document.getElementById('open-settings-btn').addEventListener('click', openSettings);
rulesBadgeBtn.addEventListener('click', openSettings);

async function bootstrap() {
  try {
    appState = await api.getState();
    renderApp();
    if (
      appState.storageMode === 'browser' &&
      appState.serverDiagnostics &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      showToast('Variáveis do banco não detectadas na Vercel — veja ⚙ Configurações.', true);
    }
  } catch (error) {
    mainContent.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <strong>Erro ao conectar ao banco de dados</strong>
          <p style="margin:6px 0 14px;">${escapeHtml(error.message)}</p>
          <button type="button" id="retry-bootstrap-btn" class="btn btn-primary">Tentar novamente</button>
        </div>
      </div>
    `;
    const retryBtn = document.getElementById('retry-bootstrap-btn');
    if (retryBtn) {
      retryBtn.addEventListener('click', bootstrap);
    }
  }
}

bootstrap();
