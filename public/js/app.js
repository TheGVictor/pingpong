import { api } from './api.js';
import {
  createFlashCardsController,
  createMarqueeController,
} from './components/liveFeed.js';
import {
  openConfirmDeleteMatchModal,
  openConfirmDeletePlayerModal,
  openFactsModal,
  openMatchModal,
  openPlayerHistoryModal,
  openPlayerModal,
  openSettingsModal,
  openStandingsModal,
} from './components/modals.js';
import { renderProfilesView } from './components/profilesView.js';
import { generateChampionshipFacts } from './facts.js';
import { escapeHtml, getShortName } from './format.js';
import { createRealtimeSync } from './realtimeSync.js';

const mainContent = document.getElementById('main-content');
const marqueeSlot = document.getElementById('live-marquee-slot');
const flashcardsSlot = document.getElementById('flashcards-slot');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toast-root');
const headerTitle = document.getElementById('header-title');
const rulesBadgeBtn = document.getElementById('rules-badge-btn');

let appState = null;
let currentFacts = [];
let activeModal = null;
let lastSyncStatus = null;

function showToast(message, isError = false) {
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'is-error' : ''}`;
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

function updateHeader() {
  if (!appState) return;
  const { settings } = appState;
  headerTitle.textContent = settings.championshipName;
  rulesBadgeBtn.textContent = `1 set • ${settings.pointsToWin} pts • Vitória = ${settings.pointsPerWin} pts${
    settings.winByTwo ? ' • Vai a 2' : ''
  }`;
}

function renderLiveFeeds({ jumpToFresh = false } = {}) {
  if (!appState) return;
  currentFacts = generateChampionshipFacts(appState);

  marqueeSlot.hidden = false;
  marqueeCtrl.render(currentFacts);

  flashcardsSlot.hidden = false;
  flashCardsCtrl.update({
    container: flashcardsSlot,
    nextFacts: currentFacts,
    jumpToFresh,
  });
}

function renderApp({ jumpToFresh = false } = {}) {
  updateHeader();
  if (!appState) return;

  renderLiveFeeds({ jumpToFresh });

  renderProfilesView({
    container: mainContent,
    state: appState,
    onOpenPlayerHistory: handleOpenPlayerHistory,
    onOpenNewPlayer: () => handleOpenPlayerModal(null),
    onOpenMatchModal: (opts) => handleOpenMatchModal(opts),
  });
}

function applyNewState(nextState, { isLocalMutation = true } = {}) {
  const prevMatchCount = appState?.matches?.length ?? 0;
  appState = nextState;

  if (isLocalMutation) {
    realtimeSync.markLocalMutation(nextState?.revision);
  }
  if (nextState?.realtime) {
    realtimeSync.updateConfig(nextState.realtime);
  }

  renderApp({ jumpToFresh: (nextState?.matches?.length ?? 0) > prevMatchCount });
}

function describeRemoteChange(prevState, nextState) {
  if (!prevState || !nextState) return '🔄 Atualizado ao vivo!';

  const prevMatchIds = new Set((prevState.matches || []).map((m) => m.id));
  const addedMatch = (nextState.matches || []).find((m) => !prevMatchIds.has(m.id));
  if (addedMatch) {
    return `🏓 Ao vivo: ${getShortName(addedMatch.player1Name)} ${addedMatch.score1} × ${addedMatch.score2} ${getShortName(addedMatch.player2Name)}`;
  }
  return '🔄 Placar e perfis atualizados ao vivo!';
}

function refreshOpenDisplayModal() {
  if (!activeModal || modalRoot.hidden || !appState) return;

  if (activeModal.type === 'standings') {
    handleOpenStandings({ preserveModal: true });
  } else if (activeModal.type === 'history') {
    if (appState.players.some((p) => p.id === activeModal.playerId)) {
      const currentFilter = modalRoot.querySelector('#history-opp-filter')?.value || '';
      handleOpenPlayerHistory(activeModal.playerId, currentFilter);
    } else {
      activeModal = null;
      modalRoot.hidden = true;
      modalRoot.innerHTML = '';
    }
  } else if (activeModal.type === 'facts') {
    handleOpenAllFacts(currentFacts);
  }
}

function handleRemoteState(nextState, { fromRemote } = {}) {
  const prevState = appState;
  const prevMatchCount = prevState?.matches?.length ?? 0;
  appState = nextState;
  renderApp({ jumpToFresh: (nextState?.matches?.length ?? 0) > prevMatchCount });
  refreshOpenDisplayModal();

  if (fromRemote) {
    showToast(describeRemoteChange(prevState, nextState));
  }
}

const marqueeCtrl = createMarqueeController({
  container: marqueeSlot,
  onSelectFact: (fact) => {
    if (fact?.focusPlayerId && appState?.players?.some((p) => p.id === fact.focusPlayerId)) {
      handleOpenPlayerHistory(fact.focusPlayerId);
    } else {
      handleOpenAllFacts(currentFacts);
    }
  },
  onOpenAllFacts: (facts) => handleOpenAllFacts(facts),
});

const flashCardsCtrl = createFlashCardsController({
  onOpenPlayer: (playerId) => handleOpenPlayerHistory(playerId),
  onOpenAllFacts: (facts) => handleOpenAllFacts(facts),
  isPaused: () => activeModal !== null,
});

const realtimeSync = createRealtimeSync({
  getRevision: () => appState?.revision || '',
  getStorageMode: () => appState?.storageMode || '',
  onRemoteState: handleRemoteState,
  onStatusChange: (statusInfo) => {
    lastSyncStatus = statusInfo;
    marqueeCtrl.setStatus(statusInfo);
  },
});

function clearModalStateIfCurrent(marker) {
  if (activeModal === marker) {
    activeModal = null;
  }
}

function handleOpenAllFacts(facts = currentFacts) {
  if (!appState) return;
  const marker = { type: 'facts' };
  activeModal = marker;
  openFactsModal({
    modalRoot,
    facts,
    onOpenPlayerHistory: handleOpenPlayerHistory,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleOpenStandings() {
  if (!appState) return;
  const marker = { type: 'standings' };
  activeModal = marker;
  openStandingsModal({
    modalRoot,
    state: appState,
    onOpenPlayerHistory: handleOpenPlayerHistory,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleOpenMatchModal(options = {}, returnToPlayerId = null) {
  if (!appState) return;
  const marker = { type: 'form' };
  activeModal = marker;
  openMatchModal({
    modalRoot,
    state: appState,
    options,
    onSuccess: (nextState) => {
      applyNewState(nextState, { isLocalMutation: true });
      if (returnToPlayerId) {
        handleOpenPlayerHistory(returnToPlayerId);
      }
    },
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleOpenPlayerModal(player = null, returnToPlayerId = null) {
  if (!appState) return;
  const marker = { type: 'form' };
  activeModal = marker;
  openPlayerModal({
    modalRoot,
    player,
    state: appState,
    onSuccess: (nextState) => {
      applyNewState(nextState, { isLocalMutation: true });
      if (returnToPlayerId && nextState.players.some((p) => p.id === returnToPlayerId)) {
        handleOpenPlayerHistory(returnToPlayerId);
      }
    },
    onDeleteRequest: (targetPlayer) => {
      const confirmMarker = { type: 'form' };
      activeModal = confirmMarker;
      openConfirmDeletePlayerModal({
        modalRoot,
        player: targetPlayer,
        onSuccess: (nextState) => applyNewState(nextState, { isLocalMutation: true }),
        onToast: showToast,
        onClose: () => clearModalStateIfCurrent(confirmMarker),
      });
    },
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleOpenPlayerHistory(playerId, initialOpponentFilter = '') {
  if (!appState) return;
  const marker = { type: 'history', playerId };
  activeModal = marker;
  openPlayerHistoryModal({
    modalRoot,
    playerId,
    state: appState,
    initialOpponentFilter,
    onPlayWithPlayer: (p1Id) => handleOpenMatchModal({ player1Id: p1Id }, playerId),
    onEditPlayer: (player) => handleOpenPlayerModal(player, playerId),
    onEditMatch: (match) => handleOpenMatchModal({ match }, playerId),
    onDeleteMatch: (match) => {
      const confirmMarker = { type: 'form' };
      activeModal = confirmMarker;
      openConfirmDeleteMatchModal({
        modalRoot,
        match,
        onSuccess: (nextState) => {
          applyNewState(nextState, { isLocalMutation: true });
          handleOpenPlayerHistory(playerId);
        },
        onToast: showToast,
        onClose: () => clearModalStateIfCurrent(confirmMarker),
      });
    },
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

document.getElementById('mobile-fab-match').addEventListener('click', () => handleOpenMatchModal());
document.getElementById('desktop-new-match-btn').addEventListener('click', () => handleOpenMatchModal());
document.getElementById('open-standings-btn').addEventListener('click', handleOpenStandings);

const openSettings = () => {
  if (!appState) return;
  const marker = { type: 'form' };
  activeModal = marker;
  openSettingsModal({
    modalRoot,
    state: appState,
    realtimeStatus: lastSyncStatus,
    onSuccess: (nextState) => applyNewState(nextState, { isLocalMutation: true }),
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(marker),
  });
};

document.getElementById('open-settings-btn').addEventListener('click', openSettings);
rulesBadgeBtn.addEventListener('click', openSettings);

async function bootstrap() {
  try {
    appState = await api.getState();
    renderApp();
    realtimeSync.start(appState.realtime || null);

    if (
      appState.storageMode === 'browser' &&
      appState.serverDiagnostics &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      showToast('Variáveis do banco não detectadas na Vercel — veja ⚙ Configurações.', true);
    }
  } catch (error) {
    marqueeSlot.hidden = true;
    flashcardsSlot.hidden = true;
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
