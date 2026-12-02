import { api } from './api.js';
import { escapeHtml } from './format.js';
import { renderMatchesView } from './components/matchesView.js';
import {
  openConfirmDeleteMatchModal,
  openConfirmDeletePlayerModal,
  openMatchModal,
  openPlayerDetailModal,
  openPlayerModal,
  openSettingsModal,
} from './components/modals.js';
import { renderPlayersView } from './components/playersView.js';
import { renderStandingsView } from './components/standingsView.js';

const mainContent = document.getElementById('main-content');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toast-root');
const headerTitle = document.getElementById('header-title');
const rulesBadgeBtn = document.getElementById('rules-badge-btn');

let appState = null;
const uiState = {
  activeTab: 'standings',
  matchesSubtab: 'history',
  historyFilterPlayer1: '',
  historyFilterPlayer2: '',
  h2hPlayerA: '',
  h2hPlayerB: '',
  playerSearch: '',
};

function showToast(message, isError = false) {
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'is-error' : ''}`;
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3000);
}

function updateHeaderAndNav() {
  if (appState) {
    const { settings } = appState;
    headerTitle.textContent = settings.championshipName;
    rulesBadgeBtn.textContent = `1 set • ${settings.pointsToWin} pts • Vitória = ${settings.pointsPerWin} pts${
      settings.winByTwo ? ' • Vai a 2' : ''
    }`;
  }

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === uiState.activeTab);
  });
}

function applyNewState(nextState) {
  appState = nextState;
  renderApp();
}

function handleOpenMatchModal(options = {}) {
  if (!appState) return;
  openMatchModal({
    modalRoot,
    state: appState,
    options,
    onSuccess: applyNewState,
    onToast: showToast,
  });
}

function handleOpenPlayerDetail(playerId) {
  if (!appState) return;
  openPlayerDetailModal({
    modalRoot,
    playerId,
    state: appState,
    onPlayAgainst: (p1Id, p2Id) => handleOpenMatchModal({ player1Id: p1Id, player2Id: p2Id }),
    onEditPlayer: (player) =>
      openPlayerModal({
        modalRoot,
        player,
        state: appState,
        onSuccess: applyNewState,
        onToast: showToast,
      }),
  });
}

function renderApp() {
  updateHeaderAndNav();
  if (!appState) return;

  if (uiState.activeTab === 'standings') {
    renderStandingsView({
      container: mainContent,
      state: appState,
      onOpenPlayerDetail: handleOpenPlayerDetail,
      onOpenMatchModal: handleOpenMatchModal,
    });
  } else if (uiState.activeTab === 'matches') {
    renderMatchesView({
      container: mainContent,
      state: appState,
      uiState,
      onSubtabChange: (subtab) => {
        uiState.matchesSubtab = subtab;
        renderApp();
      },
      onFilterChange: (patch) => {
        Object.assign(uiState, patch);
        renderApp();
      },
      onOpenMatchModal: handleOpenMatchModal,
      onOpenDeleteMatch: (match) =>
        openConfirmDeleteMatchModal({
          modalRoot,
          match,
          onSuccess: applyNewState,
          onToast: showToast,
        }),
    });
  } else {
    renderPlayersView({
      container: mainContent,
      state: appState,
      uiState,
      onSearchChange: (value) => {
        uiState.playerSearch = value;
      },
      onQuickAddPlayer: async (name) => {
        try {
          const res = await api.createPlayer({ name });
          applyNewState(res.state);
          showToast(`${res.player.name} adicionado!`);
        } catch (error) {
          showToast(error.message, true);
        }
      },
      onOpenNewPlayer: () =>
        openPlayerModal({
          modalRoot,
          state: appState,
          onSuccess: applyNewState,
          onToast: showToast,
        }),
      onOpenEditPlayer: (player) =>
        openPlayerModal({
          modalRoot,
          player,
          state: appState,
          onSuccess: applyNewState,
          onToast: showToast,
        }),
      onOpenDeletePlayer: (player) =>
        openConfirmDeletePlayerModal({
          modalRoot,
          player,
          onSuccess: applyNewState,
          onToast: showToast,
        }),
      onOpenPlayerDetail: handleOpenPlayerDetail,
    });
  }
}

document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.activeTab = btn.dataset.tab;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  });
});

document.getElementById('mobile-fab-match').addEventListener('click', () => handleOpenMatchModal());
document.getElementById('desktop-new-match-btn').addEventListener('click', () => handleOpenMatchModal());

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
  } catch (error) {
    mainContent.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <strong>Não foi possível carregar o campeonato</strong>
          ${escapeHtml(error.message)}
        </div>
      </div>
    `;
  }
}

bootstrap();
