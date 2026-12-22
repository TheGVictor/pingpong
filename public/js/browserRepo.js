import {
  buildChampionshipSnapshot,
  findMatchingPlayerForName,
  isSeasonFrozenNow,
  normalizeName,
  playerNamesShareIdentity,
  sanitizePhotoUrl,
} from './domain.js';
import { createJsonStateStore } from './jsonStore.js';

const STORAGE_KEY = 'pingpong:championship:v1';
const LOCAL_USER_EMAIL_KEY = 'pingpong:local_user_email:v1';

async function hashLocalPassword(password) {
  const raw = String(password || '');
  if (!raw) return '';
  if (globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(`pingpong-local:${raw}`);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `local:${raw}`;
}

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
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
      } catch {
        // Ignore storage quota or private-mode restrictions.
      }
    },
  });

  function sanitizeUser(user) {
    if (!user) return null;
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      hasPassword: Boolean(user.passwordHash),
      linkedPlayerId: user.linkedPlayerId ?? null,
      photoUrl: user.photoUrl || '',
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  function getSavedEmail() {
    try {
      return window.localStorage.getItem(LOCAL_USER_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  }

  function setSavedEmail(email) {
    try {
      if (email) window.localStorage.setItem(LOCAL_USER_EMAIL_KEY, email);
      else window.localStorage.removeItem(LOCAL_USER_EMAIL_KEY);
    } catch {
      // Ignore storage restrictions.
    }
  }

  async function buildState() {
    await repo.processSeasonRolloverIfDue();
    const [settings, season, editions, players, matches, doublesMatches, challenges, teamNames, photoHistory] =
      await Promise.all([
        repo.getSettings(),
        repo.getSeasonConfig(),
        repo.listArchivedEditions(),
        repo.listPlayers(),
        repo.listMatches(),
        repo.listDoublesMatches(),
        repo.listChallenges(),
        repo.getTeamNames(),
        repo.getPhotoHistory(),
      ]);
    return buildChampionshipSnapshot({
      settings,
      season,
      editions,
      players,
      matches,
      doublesMatches,
      challenges,
      teamNames,
      photoHistory,
      storageMode: 'browser',
    });
  }

  async function assertSeasonMutable() {
    await repo.processSeasonRolloverIfDue();
    const season = await repo.getSeasonConfig();
    if (isSeasonFrozenNow(season)) {
      const err = new Error(
        'Temporada encerrada! O sistema retorna com dados zerados em 04/01/2027.',
      );
      err.status = 423;
      err.code = 'SEASON_FROZEN';
      throw err;
    }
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

  async function getAuthMe() {
    const email = getSavedEmail();
    if (!email) return { user: null };
    const user = await repo.getUserByEmail(email);
    return { user: sanitizeUser(user) };
  }

  async function enterAuth({ name = '', email = '', password = '' }) {
    const cleanEmail = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      const err = new Error('Informe um e-mail válido.');
      err.status = 400;
      throw err;
    }

    const existing = await repo.getUserByEmail(cleanEmail);
    if (existing) {
      if (existing.passwordHash) {
        const hashed = await hashLocalPassword(password);
        if (!password || hashed !== existing.passwordHash) {
          const err = new Error(
            !password
              ? `Olá, ${existing.name}! Essa conta já tem senha — digite sua senha para entrar.`
              : 'Senha incorreta para este e-mail.',
          );
          err.status = 401;
          err.requiresPassword = true;
          throw err;
        }
      }
      setSavedEmail(existing.email);
      return { user: sanitizeUser(existing), isNew: false, state: await buildState() };
    }

    const cleanName = normalizeName(name);
    if (cleanName.length < 2 || cleanName.length > 50) {
      const err = new Error('Informe seu nome (entre 2 e 50 caracteres).');
      err.status = 400;
      throw err;
    }
    if (password && String(password).length < 4) {
      const err = new Error('Se informar senha, ela deve ter pelo menos 4 caracteres.');
      err.status = 400;
      throw err;
    }

    const [players, claimedIds] = await Promise.all([
      repo.listPlayers(),
      typeof repo.getClaimedPlayerIds === 'function' ? repo.getClaimedPlayerIds() : [],
    ]);
    const matched = findMatchingPlayerForName(cleanName, players, claimedIds);

    const created = await repo.upsertUser({
      name: cleanName,
      email: cleanEmail,
      passwordHash: password ? await hashLocalPassword(password) : '',
      linkedPlayerId: matched?.id ?? null,
      photoUrl: matched?.photoUrl || '',
    });
    setSavedEmail(created.email);
    return { user: sanitizeUser(created), isNew: true, state: await buildState() };
  }

  async function updateProfile(payload) {
    const email = getSavedEmail();
    const current = email ? await repo.getUserByEmail(email) : null;
    if (!current) {
      const err = new Error('Faça login para editar seu perfil.');
      err.status = 401;
      throw err;
    }

    const nextName =
      payload.name !== undefined ? normalizeName(payload.name) : normalizeName(current.name);
    if (nextName.length < 2 || nextName.length > 50) {
      const err = new Error('O nome deve ter entre 2 e 50 caracteres.');
      err.status = 400;
      throw err;
    }

    const nextEmail =
      payload.email !== undefined ? String(payload.email).trim().toLowerCase() : current.email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nextEmail)) {
      const err = new Error('Informe um e-mail válido.');
      err.status = 400;
      throw err;
    }
    if (nextEmail !== current.email) {
      const conflict = await repo.getUserByEmail(nextEmail);
      if (conflict) {
        const err = new Error('Este e-mail já está em uso por outro usuário.');
        err.status = 409;
        throw err;
      }
    }

    let nextPasswordHash = current.passwordHash || '';
    if (payload.newPassword) {
      if (String(payload.newPassword).length < 4) {
        const err = new Error('A nova senha deve ter pelo menos 4 caracteres.');
        err.status = 400;
        throw err;
      }
      if (current.passwordHash) {
        const currentHashed = await hashLocalPassword(payload.currentPassword || '');
        if (currentHashed !== current.passwordHash) {
          const err = new Error('Senha atual incorreta.');
          err.status = 401;
          throw err;
        }
      }
      nextPasswordHash = await hashLocalPassword(payload.newPassword);
    }

    let nextPhoto = current.photoUrl || '';
    if (payload.photoUrl !== undefined) {
      const checkedPhoto = sanitizePhotoUrl(payload.photoUrl);
      if (!checkedPhoto.valid) {
        const err = new Error(checkedPhoto.message);
        err.status = 400;
        throw err;
      }
      nextPhoto = checkedPhoto.photoUrl;
    }

    const prevLinked = current.linkedPlayerId ? Number(current.linkedPlayerId) : null;
    let nextLinked = prevLinked;
    let linkedPlayerTarget = null;
    if (payload.linkedPlayerId !== undefined) {
      if (payload.linkedPlayerId) {
        const targetId = Number(payload.linkedPlayerId);
        const players = await repo.getPlayers();
        const targetPlayer = players.find((p) => Number(p.id) === targetId) || null;
        if (!targetPlayer) {
          const err = new Error('Jogador vinculado não encontrado.');
          err.status = 404;
          throw err;
        }
        if (targetId !== prevLinked) {
          const claimedIds = await repo.getClaimedPlayerIds();
          if (claimedIds.includes(targetId)) {
            const err = new Error('Este perfil de jogador já está vinculado a outra conta.');
            err.status = 409;
            throw err;
          }
          const nextWords = normalizeName(nextName).split(' ').filter(Boolean);
          const targetWords = normalizeName(targetPlayer.name).split(' ').filter(Boolean);
          if (
            nextWords.length >= 2 &&
            targetWords.length >= 2 &&
            !playerNamesShareIdentity(nextName, targetPlayer.name)
          ) {
            const err = new Error(
              'Este jogador tem outro nome completo. Crie seu próprio jogador na Home ou use seu nome correspondente.',
            );
            err.status = 409;
            throw err;
          }
        }
        nextLinked = targetPlayer.id;
        linkedPlayerTarget = targetPlayer;
      } else {
        nextLinked = null;
      }
    }

    const updated = await repo.upsertUser(
      {
        ...current,
        name: nextName,
        email: nextEmail,
        passwordHash: nextPasswordHash,
        linkedPlayerId: nextLinked,
        photoUrl: nextPhoto,
      },
      current.email,
    );
    setSavedEmail(updated.email);

    let playerSyncError = '';
    const isSameLinkedPlayer = Boolean(prevLinked) && Number(updated.linkedPlayerId) === prevLinked;
    const matchesTargetIdentity = Boolean(
      linkedPlayerTarget && playerNamesShareIdentity(nextName, linkedPlayerTarget.name),
    );
    if (
      updated.linkedPlayerId &&
      payload.syncPlayerProfile !== false &&
      !isSameLinkedPlayer &&
      !matchesTargetIdentity
    ) {
      playerSyncError =
        'Nome da conta difere do jogador selecionado; card da Home preservado sem sobrescrever.';
    } else if (updated.linkedPlayerId && payload.syncPlayerProfile !== false) {
      const seasonFrozen = isSeasonFrozenNow(await repo.getSeasonConfig());
      const patch = {};
      if (payload.photoUrl !== undefined) patch.photoUrl = nextPhoto;
      if (!seasonFrozen && payload.name !== undefined) patch.name = nextName;
      if (Object.keys(patch).length > 0) {
        const resPlayer = await repo.updatePlayer(updated.linkedPlayerId, patch).catch((err) => ({
          error: err?.message || '',
        }));
        if (resPlayer?.error) {
          playerSyncError = resPlayer.error;
        }
      }
    }

    return {
      user: sanitizeUser(updated),
      ...(playerSyncError ? { playerSyncError } : {}),
      state: await buildState(),
    };
  }

  async function listEditions() {
    await repo.processSeasonRolloverIfDue();
    return { editions: await repo.listArchivedEditions() };
  }

  async function getEditionById(id) {
    const edition = await repo.getArchivedEditionById(id);
    if (!edition) {
      const err = new Error('Edição arquivada não encontrada.');
      err.status = 404;
      throw err;
    }
    return { edition };
  }

  async function logout() {
    setSavedEmail('');
    return { ok: true };
  }

  return {
    getState: buildState,
    listEditions,
    getEditionById,
    getAuthMe,
    enterAuth,
    updateProfile,
    logout,
    async createPlayer(payload) {
      await assertSeasonMutable();
      const result = assertOk(await repo.createPlayer(payload));
      return { player: result.player, state: await buildState() };
    },
    async updatePlayer(id, payload) {
      const keys = Object.keys(payload || {});
      const isPhotoOnlyPatch =
        keys.length > 0 && keys.every((key) => key === 'photoUrl') && payload.photoUrl !== undefined;
      if (!isPhotoOnlyPatch) {
        await assertSeasonMutable();
      }
      const safePayload = isPhotoOnlyPatch ? { photoUrl: payload.photoUrl } : payload;
      const me = await getAuthMe();
      const result = assertOk(
        await repo.updatePlayer(id, {
          ...safePayload,
          addedBy: me.user ? { userId: me.user.id, name: me.user.name } : null,
        }),
      );
      return { player: result.player, state: await buildState() };
    },
    async deletePlayerPhoto(playerId, photoId) {
      const result = assertOk(await repo.deletePlayerPhoto(playerId, photoId));
      return { ...result, state: await buildState() };
    },
    async deletePlayer(id) {
      await assertSeasonMutable();
      const result = assertOk(await repo.deletePlayer(id));
      return { ...result, state: await buildState() };
    },
    async createMatch(payload) {
      await assertSeasonMutable();
      const me = await getAuthMe();
      const result = assertOk(
        await repo.createMatch({
          ...payload,
          addedBy: me.user ? { userId: me.user.id, name: me.user.name } : null,
        }),
      );
      return { match: result.match, state: await buildState() };
    },
    async updateMatch(id, payload) {
      await assertSeasonMutable();
      const result = assertOk(await repo.updateMatch(id, payload));
      return { match: result.match, state: await buildState() };
    },
    async deleteMatch(id) {
      await assertSeasonMutable();
      const result = assertOk(await repo.deleteMatch(id));
      return { ...result, state: await buildState() };
    },
    async updateSettings(payload) {
      await assertSeasonMutable();
      const result = assertOk(await repo.updateSettings(payload));
      return { settings: result.settings, state: await buildState() };
    },
    async resetMatches() {
      await assertSeasonMutable();
      const result = await repo.resetMatches();
      return { ...result, state: await buildState() };
    },
    async createDoublesMatch(payload) {
      await assertSeasonMutable();
      const me = await getAuthMe();
      const result = assertOk(
        await repo.createDoublesMatch({
          ...payload,
          addedBy: me.user ? { userId: me.user.id, name: me.user.name } : null,
        }),
      );
      return { doublesMatch: result.doublesMatch, state: await buildState() };
    },
    async updateDoublesMatch(id, payload) {
      await assertSeasonMutable();
      const result = assertOk(await repo.updateDoublesMatch(id, payload));
      return { doublesMatch: result.doublesMatch, state: await buildState() };
    },
    async deleteDoublesMatch(id) {
      await assertSeasonMutable();
      const result = assertOk(await repo.deleteDoublesMatch(id));
      return { ...result, state: await buildState() };
    },
    async resetDoublesMatches() {
      await assertSeasonMutable();
      const result = await repo.resetDoublesMatches();
      return { ...result, state: await buildState() };
    },
    async createChallenge(payload) {
      await assertSeasonMutable();
      const me = await getAuthMe();
      const result = assertOk(
        await repo.createChallenge({
          ...payload,
          addedBy: me.user ? { userId: me.user.id, name: me.user.name } : null,
        }),
      );
      return { challenge: result.challenge, state: await buildState() };
    },
    async acceptChallenge(id) {
      await assertSeasonMutable();
      const me = await getAuthMe();
      const existing = await repo.getChallengeById(id);
      if (me.user && existing && Number(me.user.linkedPlayerId) !== Number(existing.challengedId)) {
        throw new Error('Somente o jogador desafiado pode aceitar este desafio.');
      }
      const result = assertOk(
        await repo.acceptChallenge(id, me.user ? { userId: me.user.id, name: me.user.name } : null),
      );
      return { challenge: result.challenge, state: await buildState() };
    },
    async declineChallenge(id) {
      await assertSeasonMutable();
      const me = await getAuthMe();
      const existing = await repo.getChallengeById(id);
      if (me.user && existing && Number(me.user.linkedPlayerId) !== Number(existing.challengedId)) {
        throw new Error('Somente o jogador desafiado pode negar este desafio.');
      }
      const result = assertOk(
        await repo.declineChallenge(id, me.user ? { userId: me.user.id, name: me.user.name } : null),
      );
      return { challenge: result.challenge, state: await buildState() };
    },
    async cancelChallenge(id) {
      await assertSeasonMutable();
      const result = assertOk(await repo.cancelChallenge(id));
      return { challenge: result.challenge, state: await buildState() };
    },
    async deleteChallenge(id) {
      await assertSeasonMutable();
      const result = assertOk(await repo.deleteChallenge(id));
      return { ...result, state: await buildState() };
    },
    async betOnChallenge(id, winnerId) {
      await assertSeasonMutable();
      const me = await getAuthMe();
      const voter = me.user
        ? { key: `user:${me.user.id}`, name: me.user.name }
        : { key: 'local:anon', name: 'Você' };
      const result = assertOk(await repo.betOnChallenge(id, { winnerId, voter }));
      return { challenge: result.challenge, state: await buildState() };
    },
    async importSnapshot(snapshot) {
      await assertSeasonMutable();
      const result = assertOk(await repo.importSnapshot(snapshot));
      return { ...result, state: await buildState() };
    },
  };
}
