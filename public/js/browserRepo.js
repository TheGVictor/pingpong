import { buildChampionshipSnapshot } from './domain.js';
import { createJsonStateStore } from './jsonStore.js';

const STORAGE_KEY = 'pingpong:championship:v1';

export function createBrowserStore() {
  const repo = createJsonStateStore({
    storageMode: 'browser',
    async load() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    async save(doc) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
    },
  });

  async function buildState() {
    const [settings, players, matches] = await Promise.all([
      repo.getSettings(),
      repo.listPlayers(),
      repo.listMatches(),
    ]);
    return buildChampionshipSnapshot({
      settings,
      players,
      matches,
      storageMode: 'browser',
    });
  }

  function assertOk(result) {
    if (result.error) {
      const error = new Error(result.error);
      error.status = result.status || 400;
      error.code = result.code;
      throw error;
    }
    return result;
  }

  return {
    getState: buildState,
    async createPlayer(payload) {
      const result = assertOk(await repo.createPlayer(payload));
      return { player: result.player, state: await buildState() };
    },
    async updatePlayer(id, payload) {
      const result = assertOk(await repo.updatePlayer(id, payload));
      return { player: result.player, state: await buildState() };
    },
    async deletePlayer(id) {
      const result = assertOk(await repo.deletePlayer(id));
      return { ...result, state: await buildState() };
    },
    async createMatch(payload) {
      const result = assertOk(await repo.createMatch(payload));
      return { match: result.match, state: await buildState() };
    },
    async updateMatch(id, payload) {
      const result = assertOk(await repo.updateMatch(id, payload));
      return { match: result.match, state: await buildState() };
    },
    async deleteMatch(id) {
      const result = assertOk(await repo.deleteMatch(id));
      return { ...result, state: await buildState() };
    },
    async updateSettings(payload) {
      const result = assertOk(await repo.updateSettings(payload));
      return { settings: result.settings, state: await buildState() };
    },
    async resetMatches() {
      const result = await repo.resetMatches();
      return { ...result, state: await buildState() };
    },
    async importSnapshot(snapshot) {
      const result = assertOk(await repo.importSnapshot(snapshot));
      return { ...result, state: await buildState() };
    },
  };
}
