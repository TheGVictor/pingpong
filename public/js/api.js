import { createBrowserStore } from './browserRepo.js';

let useBrowserFallback = false;
let serverDiagnostics = null;
const browserStore = createBrowserStore();

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });

  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      const parseErr = new Error(
        `Resposta inesperada da API (${response.status}). Verifique o deploy da rota ${url}.`,
      );
      parseErr.status = response.status;
      throw parseErr;
    }
  }

  if (!response.ok) {
    const error = new Error(data.error || `Erro ao comunicar com o servidor (${response.status}).`);
    error.status = response.status;
    error.code = data.code;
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

  importSnapshot: (snapshot) =>
    useBrowserFallback
      ? browserStore.importSnapshot(snapshot)
      : requestJson('/api/import', {
          method: 'POST',
          body: JSON.stringify(snapshot),
        }),
};
