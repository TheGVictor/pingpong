import { api } from './api.js';
import {
  openAuthEntryModal,
  openMyProfileModal,
} from './components/authModals.js';
import {
  openChallengeBetModal,
  openChallengeModal,
  openIncomingChallengeModal,
} from './components/challengeModals.js';
import {
  openConfirmDeleteDoublesMatchModal,
  openDoublesMatchModal,
  openDoublesTeamModal,
} from './components/doublesModals.js';
import { renderDoublesView } from './components/doublesView.js';
import { renderEditionsView } from './components/editionsView.js';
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
  openScoringInfoModal,
  openSettingsModal,
  openStandingsModal,
} from './components/modals.js';
import { openPhotoViewerModal } from './components/photoCropper.js';
import { renderPeriodBar } from './components/periodBar.js';
import { renderProfilesView } from './components/profilesView.js';
import {
  openRetrospectiveModal,
  openTop3WinnerModal,
} from './components/seasonModals.js';
import { generateChampionshipFacts, generateDoublesFacts } from './facts.js';
import { escapeHtml, getShortName, renderAvatar } from './format.js';
import { buildFilteredViewState, PLAYER_SORT_OPTIONS } from './periodFilter.js';
import { createRealtimeSync } from './realtimeSync.js';

const mainContent = document.getElementById('main-content');
const marqueeSlot = document.getElementById('live-marquee-slot');
const flashcardsSlot = document.getElementById('flashcards-slot');
const modalRoot = document.getElementById('modal-root');
const cropModalRoot = document.getElementById('crop-modal-root');
const toastRoot = document.getElementById('toast-root');
const headerTitle = document.getElementById('header-title');
const rulesBadgeBtn = document.getElementById('rules-badge-btn');
const myProfileBtn = document.getElementById('open-my-profile-btn');
const modeSinglesBtn = document.getElementById('mode-btn-singles');
const modeDoublesBtn = document.getElementById('mode-btn-doubles');
const modeEditionsBtn = document.getElementById('mode-btn-editions');
const mobileFabBtn = document.getElementById('mobile-fab-match');
const mobileFabLabel = document.getElementById('mobile-fab-label');
const desktopNewMatchBtn = document.getElementById('desktop-new-match-btn');

const SEEN_TOP3_STORAGE_PREFIX = 'pingpong:seen_top3:v1:';
const seenTop3Memory = new Set();

let appState = null;
let currentUser = null;
let currentFacts = [];
let activeModal = null;
let lastSyncStatus = null;
let lastHeaderSignature = '';
let lastFeedAppState = null;
let lastFeedsKey = '';
let activeMode = 'singles';
let periodFilter = { period: 'global', offset: 0 };
let playerSortMode = 'points';
let challengesCollapsed = true;
const homePhotoPreviewIndex = new Map();
const snoozedChallengeIds = new Set();
let doublesUiState = {
  doublesSubTab: 'teams',
  doublesSearch: '',
  doublesSelectedPlayerId: null,
};
let editionsUiState = {
  selectedEditionId: null,
  subTab: 'ranking',
  matchFilter: 'all',
  searchQuery: '',
  loadedEditions: new Map(),
  loadingId: null,
  error: '',
  retryTick: 0,
};

function renderUserProfileButton() {
  if (!myProfileBtn) return;
  if (!currentUser) {
    myProfileBtn.title = 'Entrar / Meu Perfil';
    myProfileBtn.innerHTML = `
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/>
        <circle cx="12" cy="7" r="4"/>
      </svg>
    `;
    return;
  }

  const linkedPlayer = appState?.players?.find((p) => p.id === Number(currentUser.linkedPlayerId));
  const photoUrl = currentUser.photoUrl || linkedPlayer?.photoUrl || '';
  const color = linkedPlayer?.color || '#f97316';

  myProfileBtn.title = `Meu Perfil (${currentUser.name})`;
  myProfileBtn.innerHTML = renderAvatar(
    { name: currentUser.name, color, photoUrl },
    'avatar-sm',
  );
}

function syncUserWithPlayers(players = []) {
  if (!currentUser || !currentUser.linkedPlayerId) {
    renderUserProfileButton();
    return;
  }
  const linked = players.find((p) => p.id === Number(currentUser.linkedPlayerId));
  if (linked && linked.photoUrl && linked.photoUrl !== currentUser.photoUrl) {
    currentUser = { ...currentUser, photoUrl: linked.photoUrl };
  }
  renderUserProfileButton();
}

function showToast(message, isError = false) {
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'is-error' : ''}`;
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

function isSeasonFrozen() {
  return Boolean(appState?.season?.isFrozen);
}

function getTop3SeenStorageKey() {
  const edNum = Number(appState?.season?.currentEdition) || 1;
  const userKey = String(currentUser?.email || currentUser?.id || 'guest').toLowerCase();
  return `${SEEN_TOP3_STORAGE_PREFIX}${edNum}:${userKey}`;
}

function hasSeenTop3Popup() {
  const key = getTop3SeenStorageKey();
  if (seenTop3Memory.has(key)) return true;
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function markTop3PopupSeen() {
  const key = getTop3SeenStorageKey();
  seenTop3Memory.add(key);
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // Ignore storage quota/restrictions cleanly.
  }
}

function maybeShowTop3Popup() {
  if (!appState || !currentUser || !isSeasonFrozen()) return false;
  if (activeModal && !modalRoot.hidden) return false;
  const hasPlayers = (appState.standings || []).some((s) => s.played > 0);
  if (!hasPlayers) return false;
  if (hasSeenTop3Popup()) return false;

  markTop3PopupSeen();
  const marker = { type: 'top3' };
  activeModal = marker;
  openTop3WinnerModal({
    modalRoot,
    state: appState,
    currentUser,
    onOpenRetrospective: (targetId) => handleOpenRetrospective(appState, targetId),
    onOpenPlayerHistory: (pid) => handleOpenPlayerHistory(pid),
    onClose: () => {
      clearModalStateIfCurrent(marker);
    },
  });
  return true;
}

function updateHeader() {
  if (!appState) return;
  const { settings } = appState;
  const isFrozen = isSeasonFrozen();
  const target = Number(settings.pointsToWin ?? 7);
  const participation = Number(settings.pointsPerParticipation ?? 1);
  const overtimeLossBonus = Number(settings.overtimeLossBonus ?? 1);
  const winTotal = Number(settings.pointsPerWin ?? 3) + participation;
  const deuceTotal = participation + overtimeLossBonus;
  const headerSig = `${settings.championshipName}|${target}|${winTotal}|${participation}|${deuceTotal}|${Boolean(settings.winByTwo)}|${isFrozen}|${appState.season?.currentEditionLabel || ''}`;
  if (headerSig === lastHeaderSignature) return;
  lastHeaderSignature = headerSig;

  document.body.classList.toggle('is-season-frozen', isFrozen);
  headerTitle.textContent = settings.championshipName;
  if (isFrozen) {
    rulesBadgeBtn.textContent = `❄️ ${appState.season?.currentEditionLabel || '1ª Edição'} encerrada • Volta 04/01`;
    return;
  }

  const ptsCopy =
    overtimeLossBonus > 0
      ? `V +${winTotal} • ${target - 1}×${target - 1}+ +${deuceTotal} • D +${participation}`
      : participation > 0
        ? `Vitória +${winTotal} / Jogo +${participation}`
        : `Vitória = ${winTotal} pts`;
  rulesBadgeBtn.textContent = `1 set • ${settings.pointsToWin} pts • ${ptsCopy}${
    settings.winByTwo ? ' • Vai a 2' : ''
  }`;
}

function renderLiveFeeds({ jumpToFresh = false, viewState = appState, bounds = null } = {}) {
  if (!viewState) return;
  if (activeMode === 'editions') {
    flashcardsSlot.hidden = true;
    marqueeSlot.hidden = false;
    return;
  }
  const nextFeedsKey = `${activeMode}|${bounds?.period || 'global'}:${bounds?.startMs ?? ''}:${bounds?.endMs ?? ''}|${viewState.revision || ''}`;
  if (!jumpToFresh && lastFeedAppState === appState && lastFeedsKey === nextFeedsKey) {
    flashcardsSlot.hidden = false;
    marqueeSlot.hidden = false;
    return;
  }
  lastFeedAppState = appState;
  lastFeedsKey = nextFeedsKey;

  currentFacts =
    activeMode === 'doubles'
      ? generateDoublesFacts(viewState, bounds)
      : generateChampionshipFacts(viewState, bounds);

  marqueeSlot.hidden = false;
  marqueeCtrl.render(currentFacts);

  flashcardsSlot.hidden = false;
  flashCardsCtrl.update({
    container: flashcardsSlot,
    nextFacts: currentFacts,
    jumpToFresh,
  });
}

function updateModeControls() {
  const isFrozen = isSeasonFrozen();
  const hideNewMatch = isFrozen || activeMode === 'editions';
  modeSinglesBtn?.classList.toggle('is-active', activeMode === 'singles');
  modeDoublesBtn?.classList.toggle('is-active', activeMode === 'doubles');
  modeEditionsBtn?.classList.toggle('is-active', activeMode === 'editions');
  if (mobileFabBtn) {
    mobileFabBtn.hidden = hideNewMatch;
  }
  if (mobileFabLabel) {
    mobileFabLabel.textContent = activeMode === 'doubles' ? 'Dupla' : 'Placar';
  }
  if (desktopNewMatchBtn) {
    desktopNewMatchBtn.hidden = hideNewMatch;
    desktopNewMatchBtn.textContent = activeMode === 'doubles' ? '+ Dupla' : '+ Placar';
  }
}

async function ensureEditionLoaded(editionId) {
  const id = Number(editionId);
  if (!id || editionsUiState.loadedEditions.has(id) || editionsUiState.loadingId === id) {
    return;
  }
  editionsUiState.loadingId = id;
  editionsUiState.error = '';
  try {
    const res = await api.getEditionById(id);
    if (res?.edition) {
      editionsUiState.loadedEditions.set(id, res.edition);
    }
  } catch (error) {
    editionsUiState.error = error.message || 'Erro ao carregar edição arquivada.';
  } finally {
    if (editionsUiState.loadingId === id) {
      editionsUiState.loadingId = null;
    }
    if (activeMode === 'editions') {
      renderApp();
    }
  }
}

function renderApp({ jumpToFresh = false } = {}) {
  updateHeader();
  updateModeControls();
  if (!appState) return;

  const { viewState, bounds } = buildFilteredViewState(appState, periodFilter);

  renderLiveFeeds({ jumpToFresh, viewState, bounds });

  const mountPeriodBar = (includeSortOptions = false) => {
    const slot = mainContent.querySelector('#period-filter-slot');
    if (!slot) return;
    renderPeriodBar({
      container: slot,
      bounds,
      sortOptions: includeSortOptions ? PLAYER_SORT_OPTIONS : null,
      sortMode: playerSortMode,
      onSelectSort: (nextSort) => {
        playerSortMode = nextSort;
        renderApp();
      },
      onSelectPeriod: (nextPeriod) => {
        if (nextPeriod === periodFilter.period && nextPeriod !== 'global') {
          periodFilter = { period: 'global', offset: 0 };
        } else {
          periodFilter = { period: nextPeriod, offset: 0 };
        }
        renderApp({ jumpToFresh: true });
      },
      onStepOffset: (delta) => {
        if (periodFilter.period === 'global') return;
        const nextOffset = Math.min(0, periodFilter.offset + delta);
        if (nextOffset === periodFilter.offset) return;
        periodFilter = { ...periodFilter, offset: nextOffset };
        renderApp({ jumpToFresh: true });
      },
    });
  };

  if (activeMode === 'editions') {
    const editions = appState.editions || [];
    const selectedId =
      editions.some((e) => Number(e.id) === Number(editionsUiState.selectedEditionId))
        ? Number(editionsUiState.selectedEditionId)
        : Number(editions[0]?.id || 0);
    if (selectedId && !editionsUiState.selectedEditionId) {
      editionsUiState.selectedEditionId = selectedId;
    }
    renderEditionsView({
      container: mainContent,
      state: appState,
      uiState: editionsUiState,
      currentUser,
      onUiStateChange: (patch) => {
        const active = document.activeElement;
        const preserveSearch = active?.id === 'edition-matches-search';
        const selStart = preserveSearch ? active.selectionStart : null;
        const selEnd = preserveSearch ? active.selectionEnd : null;
        editionsUiState = { ...editionsUiState, ...patch };
        renderApp();
        if (preserveSearch) {
          const nextInput = mainContent.querySelector('#edition-matches-search');
          if (nextInput) {
            nextInput.focus({ preventScroll: true });
            if (typeof selStart === 'number' && typeof selEnd === 'number') {
              nextInput.setSelectionRange(selStart, selEnd);
            }
          }
        }
      },
      onOpenEditionRetrospective: (editionState, editionLabel) =>
        handleOpenRetrospective(editionState, null, editionLabel),
      onOpenArchivedPlayerHistory: (editionState, pid) => {
        const marker = { type: 'archivedHistory' };
        activeModal = marker;
        openPlayerHistoryModal({
          modalRoot,
          cropModalRoot,
          playerId: pid,
          state: editionState,
          readOnly: true,
          onOpenRetrospective: (targetId) =>
            handleOpenRetrospective(editionState, targetId, editionState.label),
          onToast: showToast,
          onClose: () => clearModalStateIfCurrent(marker),
        });
      },
      onOpenArchivedTeamModal: (editionState, teamKey) => {
        const marker = { type: 'archivedTeam' };
        activeModal = marker;
        openDoublesTeamModal({
          modalRoot,
          teamKey,
          state: editionState,
          readOnly: true,
          onClose: () => clearModalStateIfCurrent(marker),
        });
      },
    });
    if (selectedId && !editionsUiState.loadedEditions.has(selectedId) && !editionsUiState.error) {
      ensureEditionLoaded(selectedId);
    }
    return;
  }

  if (activeMode === 'doubles') {
    renderDoublesView({
      container: mainContent,
      state: viewState,
      uiState: doublesUiState,
      onUiStateChange: (patch) => {
        const active = document.activeElement;
        const preserveSearchFocus = active?.id === 'doubles-player-search';
        const selStart = preserveSearchFocus ? active.selectionStart : null;
        const selEnd = preserveSearchFocus ? active.selectionEnd : null;
        doublesUiState = { ...doublesUiState, ...patch };
        renderApp();
        if (preserveSearchFocus) {
          const nextInput = mainContent.querySelector('#doubles-player-search');
          if (nextInput) {
            nextInput.focus({ preventScroll: true });
            if (typeof selStart === 'number' && typeof selEnd === 'number') {
              nextInput.setSelectionRange(selStart, selEnd);
            }
          }
        }
      },
      onOpenNewDoublesMatch: (opts) => handleOpenDoublesMatchModal(opts),
      onOpenTeamModal: (teamKey) => handleOpenDoublesTeamModal(teamKey),
      onEditDoublesMatch: (match, returnTeamKey = null) =>
        handleOpenDoublesMatchModal({ match }, returnTeamKey),
      onDeleteDoublesMatch: (match, returnTeamKey = null) =>
        handleDeleteDoublesMatch(match, returnTeamKey),
      onOpenRetrospective: () => handleOpenRetrospective(appState),
    });
    mountPeriodBar(false);
    return;
  }

  renderProfilesView({
    container: mainContent,
    state: viewState,
    currentUser,
    challengesCollapsed,
    onToggleChallenges: () => {
      challengesCollapsed = !challengesCollapsed;
      renderApp();
    },
    sortMode: playerSortMode,
    photoPreviewIndexMap: homePhotoPreviewIndex,
    onStepPlayerPhoto: (playerId, delta) => {
      const player = appState?.players?.find((p) => p.id === playerId);
      const total = player?.photoHistory?.length || 0;
      if (total <= 1) return;
      const current = homePhotoPreviewIndex.get(playerId) ?? 0;
      const next = ((current + delta) % total + total) % total;
      homePhotoPreviewIndex.set(playerId, next);
      renderApp();
    },
    onOpenPlayerHistory: handleOpenPlayerHistory,
    onExpandPlayerPhoto: handleExpandPlayerPhoto,
    onOpenNewPlayer: () => handleOpenPlayerModal(null),
    onOpenMatchModal: (opts) => handleOpenMatchModal(opts),
    onOpenChallengeModal: (presetChallengedId) => handleOpenChallengeModal(presetChallengedId),
    onAcceptChallenge: handleAcceptChallenge,
    onDeclineChallenge: handleDeclineChallenge,
    onBetChallenge: (challenge) => handleOpenChallengeBetModal(challenge),
    onCancelChallenge: handleCancelChallenge,
    onDeleteChallenge: handleDeleteChallenge,
    onOpenChallengeInfo: () => openScoringInfo('challenge'),
    onOpenRetrospective: () => handleOpenRetrospective(appState),
    onOpenStandings: handleOpenStandings,
    onOpenEditionsTab: () => {
      activeMode = 'editions';
      renderApp();
    },
  });
  mountPeriodBar(true);
}

function handleExpandPlayerPhoto(playerId) {
  if (!appState) return;
  const player = appState.players.find((p) => p.id === playerId);
  if (!player) return;
  const standing = appState.standings.find((s) => s.playerId === playerId);
  const initialIndex = homePhotoPreviewIndex.get(playerId) ?? 0;

  openPhotoViewerModal({
    modalRoot: cropModalRoot,
    player,
    readOnly: false,
    initialIndex,
    subtitle:
      standing && standing.played > 0
        ? `${standing.rank}º lugar • ${standing.wins}V - ${standing.losses}D (${standing.winRate}%)`
        : 'Sem jogos ainda',
    onToast: showToast,
    onSavePhoto: async (nextPhotoUrl) => {
      try {
        const res = await api.updatePlayer(player.id, { photoUrl: nextPhotoUrl });
        homePhotoPreviewIndex.delete(player.id);
        applyNewState(res.state, { isLocalMutation: true });
        syncUserWithPlayers(res.state?.players || []);
        showToast(nextPhotoUrl ? 'Foto atualizada!' : 'Foto removida.');
      } catch (error) {
        showToast(error.message, true);
      }
    },
    onDeletePhoto: async (photoId) => {
      try {
        const res = await api.deletePlayerPhoto(player.id, photoId);
        homePhotoPreviewIndex.delete(player.id);
        applyNewState(res.state, { isLocalMutation: true });
        syncUserWithPlayers(res.state?.players || []);
        showToast('Foto excluída.');
        return res.state?.players?.find((p) => p.id === player.id) || null;
      } catch (error) {
        showToast(error.message, true);
        return null;
      }
    },
    onOpenHistory: () => handleOpenPlayerHistory(playerId),
  });
}

function applyNewState(nextState, { isLocalMutation = true } = {}) {
  const prevMatchCount =
    (appState?.matches?.length ?? 0) + (appState?.doublesMatches?.length ?? 0);
  appState = nextState;

  if (isLocalMutation) {
    realtimeSync.markLocalMutation(nextState?.revision);
  }
  if (nextState?.realtime) {
    realtimeSync.updateConfig(nextState.realtime);
  }

  const nextMatchCount =
    (nextState?.matches?.length ?? 0) + (nextState?.doublesMatches?.length ?? 0);
  renderApp({ jumpToFresh: nextMatchCount > prevMatchCount });
}

function describeRemoteChange(prevState, nextState) {
  if (!prevState || !nextState) return '🔄 Atualizado ao vivo!';

  const prevChallengeMap = new Map((prevState.challenges || []).map((c) => [c.id, c]));
  const acceptedChallenge = (nextState.challenges || []).find((c) => {
    const prev = prevChallengeMap.get(c.id);
    return prev && prev.acceptanceStatus !== 'accepted' && c.acceptanceStatus === 'accepted';
  });
  if (acceptedChallenge) {
    return `🔥 DESAFIO ACEITO: ${getShortName(acceptedChallenge.challengedName)} aceitou enfrentar ${getShortName(acceptedChallenge.challengerName)} (+5 / -1 pt)!`;
  }

  const declinedChallenge = (nextState.challenges || []).find((c) => {
    const prev = prevChallengeMap.get(c.id);
    return prev && prev.status === 'open' && c.status === 'declined';
  });
  if (declinedChallenge) {
    return `🙅 Desafio recusado: ${getShortName(declinedChallenge.challengedName)} negou o desafio de ${getShortName(declinedChallenge.challengerName)}.`;
  }

  const newChallenge = (nextState.challenges || []).find(
    (c) => c.status === 'open' && !prevChallengeMap.has(c.id),
  );
  if (newChallenge) {
    return `⚔️ DESAFIO LANÇADO: ${getShortName(newChallenge.challengerName)} desafiou ${getShortName(newChallenge.challengedName)}!`;
  }

  const prevDoublesMap = new Map((prevState.doublesMatches || []).map((m) => [m.id, m]));
  const addedDoubles = (nextState.doublesMatches || []).find((m) => !prevDoublesMap.has(m.id));
  if (addedDoubles) {
    return `👥 Duplas ao vivo: ${getShortName(addedDoubles.team1Player1Name)} & ${getShortName(addedDoubles.team1Player2Name)} ${addedDoubles.score1} × ${addedDoubles.score2} ${getShortName(addedDoubles.team2Player1Name)} & ${getShortName(addedDoubles.team2Player2Name)}`;
  }

  const prevMatchMap = new Map((prevState.matches || []).map((m) => [m.id, m]));
  const addedMatch = (nextState.matches || []).find((m) => !prevMatchMap.has(m.id));
  if (addedMatch) {
    return `🏓 Ao vivo: ${getShortName(addedMatch.player1Name)} ${addedMatch.score1} × ${addedMatch.score2} ${getShortName(addedMatch.player2Name)}`;
  }

  const updatedMatch = (nextState.matches || []).find((m) => {
    const prev = prevMatchMap.get(m.id);
    return prev && (prev.score1 !== m.score1 || prev.score2 !== m.score2);
  });
  if (updatedMatch) {
    return `✏️ Placar ajustado: ${getShortName(updatedMatch.player1Name)} ${updatedMatch.score1} × ${updatedMatch.score2} ${getShortName(updatedMatch.player2Name)}`;
  }

  const prevPlayerIds = new Set((prevState.players || []).map((p) => p.id));
  const addedPlayer = (nextState.players || []).find((p) => !prevPlayerIds.has(p.id));
  if (addedPlayer) {
    return `👤 Novo jogador: ${getShortName(addedPlayer.name)}`;
  }

  return '🔄 Placar e perfis atualizados ao vivo!';
}

function refreshOpenDisplayModal() {
  if (!activeModal || modalRoot.hidden || !appState) return;

  if (activeModal.type === 'standings') {
    handleOpenStandings({ preserveModal: true });
  } else if (activeModal.type === 'doublesTeam') {
    if ((appState.doublesTeams || []).some((t) => t.teamKey === activeModal.teamKey)) {
      handleOpenDoublesTeamModal(activeModal.teamKey);
    } else {
      modalRoot.querySelector('#modal-close-btn')?.click();
    }
  } else if (activeModal.type === 'history') {
    if (appState.players.some((p) => p.id === activeModal.playerId)) {
      const currentFilter = modalRoot.querySelector('#history-opp-filter')?.value || '';
      handleOpenPlayerHistory(activeModal.playerId, currentFilter);
    } else {
      modalRoot.querySelector('#modal-close-btn')?.click();
    }
  } else if (activeModal.type === 'facts') {
    handleOpenAllFacts(currentFacts);
  }
}

function handleRemoteState(nextState, { fromRemote } = {}) {
  const prevState = appState;
  const prevMatchCount =
    (prevState?.matches?.length ?? 0) + (prevState?.doublesMatches?.length ?? 0);
  appState = nextState;
  syncUserWithPlayers(nextState?.players || []);
  const nextMatchCount =
    (nextState?.matches?.length ?? 0) + (nextState?.doublesMatches?.length ?? 0);
  renderApp({ jumpToFresh: nextMatchCount > prevMatchCount });
  refreshOpenDisplayModal();

  if (fromRemote) {
    showToast(describeRemoteChange(prevState, nextState));
    maybePromptIncomingChallenge();
  }
}

const marqueeCtrl = createMarqueeController({
  container: marqueeSlot,
  onSelectFact: (fact) => {
    if (fact?.focusTeamKey && appState?.doublesTeams?.some((t) => t.teamKey === fact.focusTeamKey)) {
      handleOpenDoublesTeamModal(fact.focusTeamKey);
    } else if (fact?.focusPlayerId && appState?.players?.some((p) => p.id === fact.focusPlayerId)) {
      handleOpenPlayerHistory(fact.focusPlayerId);
    } else {
      handleOpenAllFacts(currentFacts);
    }
  },
  onOpenAllFacts: (facts) => handleOpenAllFacts(facts),
});

const flashCardsCtrl = createFlashCardsController({
  onOpenPlayer: (playerId, fact) => {
    if (fact?.focusTeamKey && appState?.doublesTeams?.some((t) => t.teamKey === fact.focusTeamKey)) {
      handleOpenDoublesTeamModal(fact.focusTeamKey);
    } else {
      handleOpenPlayerHistory(playerId);
    }
  },
  onOpenAllFacts: (facts) => handleOpenAllFacts(facts),
  isPaused: () => activeModal !== null,
});

const realtimeSync = createRealtimeSync({
  getRevision: () => appState?.revision || '',
  getStorageMode: () => appState?.storageMode || '',
  onRemoteState: handleRemoteState,
  onStatusChange: (statusInfo) => {
    lastSyncStatus = statusInfo;
    marqueeCtrl.setStatus(
      isSeasonFrozen()
        ? {
            ...statusInfo,
            status: 'reconnecting',
            label: '❄️ Volta 04/01',
            detail: 'Temporada encerrada e congelada até 04/01/2027.',
          }
        : statusInfo,
    );
  },
});

function clearModalStateIfCurrent(marker) {
  if (activeModal === marker) {
    activeModal = null;
  }
}

function handleOpenRetrospective(sourceState = appState, initialPlayerId = null, editionLabel = '') {
  if (!sourceState) return;
  const marker = { type: 'retrospective' };
  activeModal = marker;
  openRetrospectiveModal({
    modalRoot,
    state: sourceState,
    currentUser,
    initialPlayerId,
    editionLabel: editionLabel || sourceState?.season?.currentEditionLabel || '1ª Edição',
    onOpenPlayerHistory: (pid) => {
      if (sourceState === appState) {
        handleOpenPlayerHistory(pid);
      } else {
        const subMarker = { type: 'archivedHistory' };
        activeModal = subMarker;
        openPlayerHistoryModal({
          modalRoot,
          cropModalRoot,
          playerId: pid,
          state: sourceState,
          readOnly: true,
          onToast: showToast,
          onClose: () => clearModalStateIfCurrent(subMarker),
        });
      }
    },
    onClose: () => clearModalStateIfCurrent(marker),
  });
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
  const { viewState, bounds } = buildFilteredViewState(appState, periodFilter);
  const marker = { type: 'standings' };
  activeModal = marker;
  openStandingsModal({
    modalRoot,
    state: viewState,
    periodLabel: bounds.period !== 'global' ? bounds.label : '',
    initialMode: activeMode,
    onOpenPlayerHistory: handleOpenPlayerHistory,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleOpenDoublesMatchModal(options = {}, returnTeamKey = null) {
  if (!appState) return;
  const marker = { type: 'form' };
  activeModal = marker;
  openDoublesMatchModal({
    modalRoot,
    state: appState,
    options,
    onSuccess: (nextState) => {
      applyNewState(nextState, { isLocalMutation: true });
      if (returnTeamKey) {
        handleOpenDoublesTeamModal(returnTeamKey);
      }
    },
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleDeleteDoublesMatch(match, returnTeamKey = null) {
  if (!appState) return;
  const confirmMarker = { type: 'form' };
  activeModal = confirmMarker;
  openConfirmDeleteDoublesMatchModal({
    modalRoot,
    match,
    onSuccess: (nextState) => {
      applyNewState(nextState, { isLocalMutation: true });
      if (
        returnTeamKey &&
        (nextState.doublesTeams || []).some((t) => t.teamKey === returnTeamKey)
      ) {
        handleOpenDoublesTeamModal(returnTeamKey);
      }
    },
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(confirmMarker),
  });
}

function handleOpenDoublesTeamModal(teamKey) {
  if (!appState) return;
  const marker = { type: 'doublesTeam', teamKey };
  activeModal = marker;
  openDoublesTeamModal({
    modalRoot,
    teamKey,
    state: appState,
    onPlayMatch: (pair) => handleOpenDoublesMatchModal({ team1: pair }, teamKey),
    onEditMatch: (match, rk) => handleOpenDoublesMatchModal({ match }, rk),
    onDeleteMatch: (match, rk) => handleDeleteDoublesMatch(match, rk),
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleOpenChallengeModal(presetChallengedId = null) {
  if (!appState) return;
  const marker = { type: 'form' };
  activeModal = marker;
  openChallengeModal({
    modalRoot,
    state: appState,
    currentUser,
    presetChallengedId,
    onSuccess: (nextState) => applyNewState(nextState, { isLocalMutation: true }),
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleOpenChallengeBetModal(challenge) {
  if (!appState || !challenge) return;
  const marker = { type: 'form' };
  activeModal = marker;
  openChallengeBetModal({
    modalRoot,
    challenge,
    currentUser,
    onSuccess: (nextState) => applyNewState(nextState, { isLocalMutation: true }),
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

async function handleAcceptChallenge(challengeId) {
  try {
    const res = await api.acceptChallenge(challengeId);
    applyNewState(res.state, { isLocalMutation: true });
    showToast('🔥 Desafio aceito! Vale +5 pts na vitória e -1 pt na derrota.');
  } catch (error) {
    showToast(error.message, true);
    throw error;
  }
}

async function handleDeclineChallenge(challengeId) {
  try {
    const res = await api.declineChallenge(challengeId);
    applyNewState(res.state, { isLocalMutation: true });
    showToast('🙅 Desafio recusado — nenhum ponto alterado.');
  } catch (error) {
    showToast(error.message, true);
    throw error;
  }
}

async function handleCancelChallenge(challengeId) {
  try {
    const res = await api.cancelChallenge(challengeId);
    applyNewState(res.state, { isLocalMutation: true });
    showToast('Desafio cancelado.');
  } catch (error) {
    showToast(error.message, true);
  }
}

async function handleDeleteChallenge(challengeId) {
  try {
    const res = await api.deleteChallenge(challengeId);
    applyNewState(res.state, { isLocalMutation: true });
    showToast('🗑️ Desafio excluído.');
  } catch (error) {
    showToast(error.message, true);
  }
}

function maybePromptIncomingChallenge() {
  if (!appState || !currentUser?.linkedPlayerId) return;
  if (activeModal && !modalRoot.hidden) return;

  const myPlayerId = Number(currentUser.linkedPlayerId);
  const nextPending = (appState.challenges || []).find(
    (c) =>
      c.status === 'open' &&
      c.acceptanceStatus !== 'accepted' &&
      Number(c.challengedId) === myPlayerId &&
      !snoozedChallengeIds.has(c.id),
  );
  if (!nextPending) return;

  const marker = { type: 'incomingChallenge', challengeId: nextPending.id };
  activeModal = marker;
  openIncomingChallengeModal({
    modalRoot,
    challenge: nextPending,
    onAccept: async (id) => {
      await handleAcceptChallenge(id);
    },
    onDecline: async (id) => {
      await handleDeclineChallenge(id);
    },
    onLater: (id) => {
      snoozedChallengeIds.add(id);
      showToast('Você pode responder depois pelo card de Desafios.');
    },
    onClose: () => {
      clearModalStateIfCurrent(marker);
      setTimeout(maybePromptIncomingChallenge, 80);
    },
  });
}

function handleOpenMatchModal(options = {}, returnToPlayerId = null, returnOpponentFilter = '') {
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
        handleOpenPlayerHistory(returnToPlayerId, returnOpponentFilter);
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
    cropModalRoot,
    player,
    state: appState,
    onSuccess: (nextState) => {
      applyNewState(nextState, { isLocalMutation: true });
      syncUserWithPlayers(nextState?.players || []);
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
    cropModalRoot,
    playerId,
    state: appState,
    initialOpponentFilter,
    readOnly: isSeasonFrozen(),
    photoReadOnly: false,
    onOpenRetrospective: (pid) => handleOpenRetrospective(appState, pid),
    onChallengePlayer: (pId) => handleOpenChallengeModal(pId),
    onPlayWithPlayer: (p1Id, p2Id) =>
      handleOpenMatchModal(
        { player1Id: p1Id, player2Id: p2Id },
        playerId,
        p2Id ? String(p2Id) : '',
      ),
    onEditMatch: (match, filterVal) => handleOpenMatchModal({ match }, playerId, filterVal || ''),
    onPhotoUpdated: (nextState, filterVal) => {
      applyNewState(nextState, { isLocalMutation: true });
      syncUserWithPlayers(nextState?.players || []);
      handleOpenPlayerHistory(playerId, filterVal);
    },
    onDeleteMatch: (match, filterVal) => {
      const confirmMarker = { type: 'form' };
      activeModal = confirmMarker;
      openConfirmDeleteMatchModal({
        modalRoot,
        match,
        onSuccess: (nextState) => {
          applyNewState(nextState, { isLocalMutation: true });
          handleOpenPlayerHistory(playerId, filterVal || '');
        },
        onToast: showToast,
        onClose: () => clearModalStateIfCurrent(confirmMarker),
      });
    },
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

function handleOpenAuthEntry() {
  if (activeModal?.type === 'auth') return;
  const marker = { type: 'auth' };
  activeModal = marker;
  openAuthEntryModal({
    modalRoot,
    onSuccess: (res) => {
      clearModalStateIfCurrent(marker);
      currentUser = res.user;
      if (res.state) {
        applyNewState(res.state, { isLocalMutation: false });
      }
      renderUserProfileButton();
      if (!maybeShowTop3Popup()) {
        maybePromptIncomingChallenge();
      }
    },
    onToast: showToast,
  });
}

window.addEventListener('pingpong:auth-required', () => {
  currentUser = null;
  renderUserProfileButton();
  handleOpenAuthEntry();
});

function handleOpenMyProfile() {
  if (!appState) return;
  if (!currentUser) {
    handleOpenAuthEntry();
    return;
  }
  const marker = { type: 'form' };
  activeModal = marker;
  openMyProfileModal({
    modalRoot,
    cropModalRoot,
    user: currentUser,
    state: appState,
    onUserUpdated: (res) => {
      currentUser = res.user;
      if (res.state) {
        applyNewState(res.state, { isLocalMutation: true });
      }
      renderUserProfileButton();
    },
    onLogout: () => {
      currentUser = null;
      renderUserProfileButton();
      handleOpenAuthEntry();
    },
    onToast: showToast,
    onClose: () => clearModalStateIfCurrent(marker),
  });
}

const handlePrimaryNewMatch = () => {
  if (isSeasonFrozen()) {
    showToast('Temporada encerrada! Novo campeonato começa em 04/01/2027.');
    return;
  }
  if (activeMode === 'doubles') handleOpenDoublesMatchModal();
  else handleOpenMatchModal();
};

document.getElementById('mobile-fab-match').addEventListener('click', handlePrimaryNewMatch);
desktopNewMatchBtn.addEventListener('click', handlePrimaryNewMatch);
modeSinglesBtn?.addEventListener('click', () => {
  if (activeMode === 'singles') return;
  activeMode = 'singles';
  renderApp();
});
modeDoublesBtn?.addEventListener('click', () => {
  if (activeMode === 'doubles') return;
  activeMode = 'doubles';
  renderApp();
});
modeEditionsBtn?.addEventListener('click', () => {
  if (activeMode === 'editions') return;
  activeMode = 'editions';
  renderApp();
});
document.getElementById('open-standings-btn').addEventListener('click', handleOpenStandings);
if (myProfileBtn) {
  myProfileBtn.addEventListener('click', handleOpenMyProfile);
}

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

const openScoringInfo = (initialTab = 'scoring') => {
  if (!appState) return;
  const marker = { type: 'info' };
  activeModal = marker;
  openScoringInfoModal({
    modalRoot,
    state: appState,
    initialTab: initialTab === 'challenge' ? 'challenge' : 'scoring',
    onOpenSettings: openSettings,
    onClose: () => clearModalStateIfCurrent(marker),
  });
};

document
  .getElementById('open-scoring-info-btn')
  ?.addEventListener('click', () => openScoringInfo('scoring'));
document.getElementById('open-settings-btn').addEventListener('click', openSettings);
rulesBadgeBtn.addEventListener('click', openSettings);

async function bootstrap() {
  try {
    const authPromise = api.getAuthMe().catch(() => ({ user: null }));
    try {
      appState = await api.getState();
    } catch (firstErr) {
      appState = await api.getState().catch(() => {
        throw firstErr;
      });
    }
    const authRes = await authPromise;
    currentUser = authRes?.user || null;

    renderApp();
    syncUserWithPlayers(appState?.players || []);
    realtimeSync.start(appState.realtime || null);

    if (!currentUser) {
      handleOpenAuthEntry();
    } else {
      if (!maybeShowTop3Popup() && currentUser.linkedPlayerId) {
        maybePromptIncomingChallenge();
      }
    }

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

if (typeof window !== 'undefined') {
  window.__pingpongAppBooted = true;
}

bootstrap();
