import { createBrowserStore } from './browserRepo.js';

const TOKEN_STORAGE_KEY = 'pingpong:session_token:v1';

let useBrowserFallback = false;
let serverDiagnostics = null;
const browserStore = createBrowserStore();

function readStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function saveStoredToken(token) {
  try {
    if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 12000;

async function requestJson(url, options = {}) {
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, headers: extraHeaders, ...fetchOptions } = options;
  const token = readStoredToken();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  const timerId =
    controller && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  let response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(extraHeaders || {}),
      },
      ...(controller ? { signal: controller.signal } : {}),
      ...fetchOptions,
    });
  } catch (err) {
    if (timedOut || err?.name === 'AbortError') {
      const timeoutErr = new Error('Conexão lenta ou servidor demorou para responder.');
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }

  const text = await response.text();
  let data = {};
  if (text) {
    try {
      const parsed = JSON.parse(text);
      data = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      const parseErr = new Error(
        `Resposta inesperada da API (${response.status}). Verifique o deploy da rota ${url}.`,
      );
      parseErr.status = response.status;
      throw parseErr;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && data.code === 'AUTH_REQUIRED') {
      saveStoredToken('');
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('pingpong:auth-required', {
            detail: { message: data.error || '' },
          }),
        );
      }
    }
    const error = new Error(data.error || `Erro ao comunicar com o servidor (${response.status}).`);
    error.status = response.status;
    error.code = data.code;
    error.requiresPassword = Boolean(data.requiresPassword);
    error.accountName = data.accountName || '';
    throw error;
  }
  return data;
}

export const api = {
  async getState() {
    if (window.location.protocol === 'file:') {
      useBrowserFallback = true;
      return browserStore.getState();
    }

    const data = await requestJson('/api/state');
    if (data && data.unconfigured && data.storageMode === 'browser-fallback') {
      useBrowserFallback = true;
      serverDiagnostics = data.diagnostics || null;
      const localState = await browserStore.getState();
      return { ...localState, serverDiagnostics };
    }

    useBrowserFallback = false;
    serverDiagnostics = null;
    return data;
  },

  async syncState(sinceRev = '') {
    if (window.location.protocol === 'file:' || useBrowserFallback) {
      const localState = await browserStore.getState();
      if (sinceRev && localState.revision === sinceRev) {
        return { unchanged: true, revision: sinceRev };
      }
      return serverDiagnostics ? { ...localState, serverDiagnostics } : localState;
    }

    const query = sinceRev ? `?rev=${encodeURIComponent(sinceRev)}` : '';
    const data = await requestJson(`/api/state${query}`);
    if (data && data.unconfigured && data.storageMode === 'browser-fallback') {
      useBrowserFallback = true;
      serverDiagnostics = data.diagnostics || null;
      const localState = await browserStore.getState();
      if (sinceRev && localState.revision === sinceRev) {
        return { unchanged: true, revision: sinceRev };
      }
      return { ...localState, serverDiagnostics };
    }

    return data;
  },

  createPlayer: (payload) =>
    useBrowserFallback
      ? browserStore.createPlayer(payload)
      : requestJson('/api/players', { method: 'POST', body: JSON.stringify(payload) }),

  updatePlayer: (id, payload) =>
    useBrowserFallback
      ? browserStore.updatePlayer(id, payload)
      : requestJson(`/api/players/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  deletePlayer: (id) =>
    useBrowserFallback
      ? browserStore.deletePlayer(id)
      : requestJson(`/api/players/${id}`, { method: 'DELETE' }),

  deletePlayerPhoto: (playerId, photoId) =>
    useBrowserFallback
      ? browserStore.deletePlayerPhoto(playerId, photoId)
      : requestJson(`/api/players/${playerId}/photos/${encodeURIComponent(photoId)}`, {
          method: 'DELETE',
        }),

  createMatch: (payload) =>
    useBrowserFallback
      ? browserStore.createMatch(payload)
      : requestJson('/api/matches', { method: 'POST', body: JSON.stringify(payload) }),

  updateMatch: (id, payload) =>
    useBrowserFallback
      ? browserStore.updateMatch(id, payload)
      : requestJson(`/api/matches/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  deleteMatch: (id) =>
    useBrowserFallback
      ? browserStore.deleteMatch(id)
      : requestJson(`/api/matches/${id}`, { method: 'DELETE' }),

  updateSettings: (payload) =>
    useBrowserFallback
      ? browserStore.updateSettings(payload)
      : requestJson('/api/settings', { method: 'PATCH', body: JSON.stringify(payload) }),

  resetMatches: () =>
    useBrowserFallback
      ? browserStore.resetMatches()
      : requestJson('/api/matches/reset', {
          method: 'POST',
          body: JSON.stringify({ confirm: true }),
        }),

  createDoublesMatch: (payload) =>
    useBrowserFallback
      ? browserStore.createDoublesMatch(payload)
      : requestJson('/api/doubles-matches', { method: 'POST', body: JSON.stringify(payload) }),

  updateDoublesMatch: (id, payload) =>
    useBrowserFallback
      ? browserStore.updateDoublesMatch(id, payload)
      : requestJson(`/api/doubles-matches/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }),

  deleteDoublesMatch: (id) =>
    useBrowserFallback
      ? browserStore.deleteDoublesMatch(id)
      : requestJson(`/api/doubles-matches/${id}`, { method: 'DELETE' }),

  resetDoublesMatches: () =>
    useBrowserFallback
      ? browserStore.resetDoublesMatches()
      : requestJson('/api/doubles-matches/reset', {
          method: 'POST',
          body: JSON.stringify({ confirm: true }),
        }),

  createChallenge: (payload) =>
    useBrowserFallback
      ? browserStore.createChallenge(payload)
      : requestJson('/api/challenges', { method: 'POST', body: JSON.stringify(payload) }),

  acceptChallenge: (id) =>
    useBrowserFallback
      ? browserStore.acceptChallenge(id)
      : requestJson(`/api/challenges/${id}/accept`, { method: 'POST', body: JSON.stringify({}) }),

  declineChallenge: (id) =>
    useBrowserFallback
      ? browserStore.declineChallenge(id)
      : requestJson(`/api/challenges/${id}/decline`, { method: 'POST', body: JSON.stringify({}) }),

  cancelChallenge: (id) =>
    useBrowserFallback
      ? browserStore.cancelChallenge(id)
      : requestJson(`/api/challenges/${id}/cancel`, { method: 'POST', body: JSON.stringify({}) }),

  deleteChallenge: (id) =>
    useBrowserFallback
      ? browserStore.deleteChallenge(id)
      : requestJson(`/api/challenges/${id}`, { method: 'DELETE' }),

  betOnChallenge: (id, winnerId) =>
    useBrowserFallback
      ? browserStore.betOnChallenge(id, winnerId)
      : requestJson(`/api/challenges/${id}/bet`, {
          method: 'POST',
          body: JSON.stringify({ winnerId }),
        }),

  importSnapshot: (snapshot) =>
    useBrowserFallback
      ? browserStore.importSnapshot(snapshot)
      : requestJson('/api/import', {
          method: 'POST',
          body: JSON.stringify(snapshot),
        }),

  listEditions: () =>
    useBrowserFallback ? browserStore.listEditions() : requestJson('/api/editions'),

  getEditionById: (id) =>
    useBrowserFallback
      ? browserStore.getEditionById(id)
      : requestJson(`/api/editions/${encodeURIComponent(id)}`),

  getAuthMe: () =>
    useBrowserFallback
      ? browserStore.getAuthMe()
      : requestJson('/api/auth/me', { timeoutMs: 5000 }),

  enterAuth: async (payload) => {
    if (useBrowserFallback) return browserStore.enterAuth(payload);
    const data = await requestJson('/api/auth/enter', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data?.token) saveStoredToken(data.token);
    return data;
  },

  updateProfile: async (payload) => {
    if (useBrowserFallback) return browserStore.updateProfile(payload);
    const data = await requestJson('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (data?.token) saveStoredToken(data.token);
    return data;
  },

  logout: async () => {
    saveStoredToken('');
    if (useBrowserFallback) return browserStore.logout();
    return requestJson('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) });
  },
};
