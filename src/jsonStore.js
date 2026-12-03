import crypto from 'node:crypto';
import {
  AVATAR_COLORS,
  DEFAULT_SETTINGS,
  INITIAL_PLAYERS,
  normalizeName,
  sanitizePhotoUrl,
  toNameKey,
  validateMatchInput,
  validateSettings,
} from './rules.js';

function createSeedDocument() {
  const now = new Date().toISOString();
  const players = INITIAL_PLAYERS.map((p, index) => ({
    id: index + 1,
    name: p.name,
    nickname: '',
    color: p.color,
    photoUrl: '',
    active: true,
    createdAt: now,
  }));

  return {
    nextPlayerId: players.length + 1,
    nextMatchId: 1,
    nextUserId: 1,
    authSecretSeed: crypto.randomBytes(32).toString('hex'),
    settings: { ...DEFAULT_SETTINGS },
    players,
    matches: [],
    users: [],
  };
}

function normalizePlayedAt(value) {
  if (!value) return new Date().toISOString();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function createJsonStateStore({ load, save, storageMode = 'cloud' }) {
  async function ensureDoc() {
    const existing = await load();
    if (existing && Array.isArray(existing.players) && Array.isArray(existing.matches)) {
      return {
        nextPlayerId: Number(existing.nextPlayerId) || existing.players.length + 1,
        nextMatchId: Number(existing.nextMatchId) || existing.matches.length + 1,
        nextUserId: Number(existing.nextUserId) || (existing.users?.length || 0) + 1,
        authSecretSeed:
          typeof existing.authSecretSeed === 'string' ? existing.authSecretSeed : '',
        settings: { ...DEFAULT_SETTINGS, ...(existing.settings || {}) },
        players: existing.players,
        matches: existing.matches,
        users: Array.isArray(existing.users) ? existing.users : [],
      };
    }
    const seeded = createSeedDocument();
    await save(seeded);
    return seeded;
  }

  return {
    storageMode,

    async getAuthSecretSeed() {
      const doc = await ensureDoc();
      if (typeof doc.authSecretSeed === 'string' && doc.authSecretSeed.length >= 32) {
        return doc.authSecretSeed;
      }
      doc.authSecretSeed = crypto.randomBytes(32).toString('hex');
      await save(doc);
      return doc.authSecretSeed;
    },

    async getSettings() {
      const doc = await ensureDoc();
      return { ...DEFAULT_SETTINGS, ...doc.settings };
    },

    async updateSettings(patch) {
      const doc = await ensureDoc();
      const checked = validateSettings({ ...doc.settings, ...patch });
      if (!checked.valid) {
        return { error: checked.message, status: 400 };
      }
      doc.settings = checked.settings;
      await save(doc);
      return { settings: doc.settings };
    },

    async listPlayers() {
      const doc = await ensureDoc();
      return [...doc.players].sort((a, b) => a.id - b.id);
    },

    async getPlayerById(id) {
      const doc = await ensureDoc();
      return doc.players.find((p) => p.id === Number(id)) || null;
    },

    async createPlayer({ name, nickname = '', color, photoUrl = '' }) {
      const doc = await ensureDoc();
      const cleanName = normalizeName(name);
      if (!cleanName || cleanName.length < 2 || cleanName.length > 50) {
        return { error: 'O nome do jogador deve ter entre 2 e 50 caracteres.', status: 400 };
      }
      const checkedPhoto = sanitizePhotoUrl(photoUrl);
      if (!checkedPhoto.valid) {
        return { error: checkedPhoto.message, status: 400 };
      }
      const cleanNickname = normalizeName(nickname).slice(0, 30);
      const targetKey = toNameKey(cleanName);
      if (doc.players.some((p) => toNameKey(p.name) === targetKey)) {
        return { error: `Já existe um jogador chamado "${cleanName}".`, status: 409 };
      }

      const chosenColor = /^#[0-9a-fA-F]{6}$/.test(String(color ?? ''))
        ? color
        : AVATAR_COLORS[doc.players.length % AVATAR_COLORS.length];

      const player = {
        id: doc.nextPlayerId++,
        name: cleanName,
        nickname: cleanNickname,
        color: chosenColor,
        photoUrl: checkedPhoto.photoUrl,
        active: true,
        createdAt: new Date().toISOString(),
      };
      doc.players.push(player);
      await save(doc);
      return { player };
    },

    async updatePlayer(id, patch) {
      const doc = await ensureDoc();
      const player = doc.players.find((p) => p.id === Number(id));
      if (!player) {
        return { error: 'Jogador não encontrado.', status: 404 };
      }

      const nextName = patch.name !== undefined ? normalizeName(patch.name) : player.name;
      if (!nextName || nextName.length < 2 || nextName.length > 50) {
        return { error: 'O nome do jogador deve ter entre 2 e 50 caracteres.', status: 400 };
      }

      if (patch.photoUrl !== undefined) {
        const checkedPhoto = sanitizePhotoUrl(patch.photoUrl);
        if (!checkedPhoto.valid) {
          return { error: checkedPhoto.message, status: 400 };
        }
        player.photoUrl = checkedPhoto.photoUrl;
      }

      const targetKey = toNameKey(nextName);
      if (doc.players.some((p) => p.id !== player.id && toNameKey(p.name) === targetKey)) {
        return { error: `Já existe outro jogador chamado "${nextName}".`, status: 409 };
      }

      player.name = nextName;
      if (patch.nickname !== undefined) {
        player.nickname = normalizeName(patch.nickname).slice(0, 30);
      }
      if (patch.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(patch.color))) {
        player.color = patch.color;
      }
      if (patch.active !== undefined) {
        player.active = Boolean(patch.active);
      }

      await save(doc);
      return { player };
    },

    async deletePlayer(id) {
      const doc = await ensureDoc();
      const idx = doc.players.findIndex((p) => p.id === Number(id));
      if (idx === -1) {
        return { error: 'Jogador não encontrado.', status: 404 };
      }

      const [deleted] = doc.players.splice(idx, 1);
      const beforeMatches = doc.matches.length;
      doc.matches = doc.matches.filter(
        (m) => m.player1Id !== deleted.id && m.player2Id !== deleted.id,
      );
      const removedMatches = beforeMatches - doc.matches.length;

      await save(doc);
      return { deleted, removedMatches };
    },

    async listMatches() {
      const doc = await ensureDoc();
      return [...doc.matches].sort(
        (a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime() || b.id - a.id,
      );
    },

    async getMatchById(id) {
      const doc = await ensureDoc();
      return doc.matches.find((m) => m.id === Number(id)) || null;
    },

    async createMatch({ player1Id, player2Id, score1, score2, notes = '', playedAt, addedBy = null }) {
      const doc = await ensureDoc();
      const validation = validateMatchInput({
        player1Id,
        player2Id,
        score1,
        score2,
        settings: doc.settings,
      });
      if (!validation.valid) {
        return { error: validation.message, code: validation.code, status: 400 };
      }

      const p1 = doc.players.find((p) => p.id === Number(player1Id));
      const p2 = doc.players.find((p) => p.id === Number(player2Id));
      if (!p1 || !p2) {
        return { error: 'Um ou ambos os jogadores não foram encontrados.', status: 404 };
      }

      const normalizedPlayedAt = normalizePlayedAt(playedAt);
      if (!normalizedPlayedAt) {
        return { error: 'Data/hora da partida inválida.', status: 400 };
      }

      const match = {
        id: doc.nextMatchId++,
        player1Id: p1.id,
        player2Id: p2.id,
        score1: validation.score1,
        score2: validation.score2,
        notes: String(notes ?? '').trim().slice(0, 120),
        playedAt: normalizedPlayedAt,
        createdAt: new Date().toISOString(),
        addedByUserId: addedBy?.userId ?? null,
        addedByName: normalizeName(addedBy?.name || ''),
      };
      doc.matches.push(match);
      await save(doc);
      return { match };
    },

    async updateMatch(id, patch) {
      const doc = await ensureDoc();
      const match = doc.matches.find((m) => m.id === Number(id));
      if (!match) {
        return { error: 'Partida não encontrada.', status: 404 };
      }

      const nextPlayer1Id = patch.player1Id ?? match.player1Id;
      const nextPlayer2Id = patch.player2Id ?? match.player2Id;
      const nextScore1 = patch.score1 ?? match.score1;
      const nextScore2 = patch.score2 ?? match.score2;

      const validation = validateMatchInput({
        player1Id: nextPlayer1Id,
        player2Id: nextPlayer2Id,
        score1: nextScore1,
        score2: nextScore2,
        settings: doc.settings,
      });
      if (!validation.valid) {
        return { error: validation.message, code: validation.code, status: 400 };
      }

      const p1 = doc.players.find((p) => p.id === Number(nextPlayer1Id));
      const p2 = doc.players.find((p) => p.id === Number(nextPlayer2Id));
      if (!p1 || !p2) {
        return { error: 'Um ou ambos os jogadores não foram encontrados.', status: 404 };
      }

      const normalizedPlayedAt =
        patch.playedAt !== undefined ? normalizePlayedAt(patch.playedAt) : match.playedAt;
      if (!normalizedPlayedAt) {
        return { error: 'Data/hora da partida inválida.', status: 400 };
      }

      match.player1Id = p1.id;
      match.player2Id = p2.id;
      match.score1 = validation.score1;
      match.score2 = validation.score2;
      if (patch.notes !== undefined) {
        match.notes = String(patch.notes ?? '').trim().slice(0, 120);
      }
      match.playedAt = normalizedPlayedAt;

      await save(doc);
      return { match };
    },

    async deleteMatch(id) {
      const doc = await ensureDoc();
      const idx = doc.matches.findIndex((m) => m.id === Number(id));
      if (idx === -1) {
        return { error: 'Partida não encontrada.', status: 404 };
      }
      const [deleted] = doc.matches.splice(idx, 1);
      await save(doc);
      return { deleted };
    },

    async resetMatches() {
      const doc = await ensureDoc();
      const removedCount = doc.matches.length;
      doc.matches = [];
      await save(doc);
      return { removedCount };
    },

    async importSnapshot(snapshot) {
      if (!snapshot || !Array.isArray(snapshot.players) || !Array.isArray(snapshot.matches)) {
        return { error: 'Arquivo de backup inválido.', status: 400 };
      }

      const checkedSettings = validateSettings(snapshot.settings || DEFAULT_SETTINGS);
      if (!checkedSettings.valid) {
        return { error: checkedSettings.message, status: 400 };
      }

      const cleanPlayers = snapshot.players
        .map((p, idx) => {
          const checkedPhoto = sanitizePhotoUrl(p?.photoUrl || '');
          return {
            id: Number.isInteger(Number(p?.id)) && Number(p.id) > 0 ? Number(p.id) : idx + 1,
            name: normalizeName(p?.name),
            nickname: normalizeName(p?.nickname || '').slice(0, 30),
            color: /^#[0-9a-fA-F]{6}$/.test(String(p?.color ?? ''))
              ? p.color
              : AVATAR_COLORS[idx % AVATAR_COLORS.length],
            photoUrl: checkedPhoto.valid ? checkedPhoto.photoUrl : '',
            active: p?.active !== false,
            createdAt: p?.createdAt || new Date().toISOString(),
          };
        })
        .filter((p) => p.name.length >= 2);

      if (cleanPlayers.length === 0) {
        return { error: 'O backup precisa conter pelo menos 1 jogador válido.', status: 400 };
      }

      const playerIds = new Set(cleanPlayers.map((p) => p.id));
      const cleanMatches = snapshot.matches
        .map((m, idx) => ({
          id: Number.isInteger(Number(m.id)) && Number(m.id) > 0 ? Number(m.id) : idx + 1,
          player1Id: Number(m.player1Id),
          player2Id: Number(m.player2Id),
          score1: Number(m.score1),
          score2: Number(m.score2),
          notes: String(m.notes ?? '').trim().slice(0, 120),
          playedAt: normalizePlayedAt(m.playedAt) || new Date().toISOString(),
          createdAt: m.createdAt || new Date().toISOString(),
          addedByUserId: m.addedByUserId ?? null,
          addedByName: normalizeName(m.addedByName || ''),
        }))
        .filter(
          (m) =>
            playerIds.has(m.player1Id) &&
            playerIds.has(m.player2Id) &&
            m.player1Id !== m.player2Id &&
            Number.isInteger(m.score1) &&
            Number.isInteger(m.score2) &&
            m.score1 >= 0 &&
            m.score2 >= 0 &&
            m.score1 !== m.score2,
        );

      const maxPlayerId = cleanPlayers.reduce((acc, p) => Math.max(acc, p.id), 0);
      const maxMatchId = cleanMatches.reduce((acc, m) => Math.max(acc, m.id), 0);
      const existingDoc = await ensureDoc();

      const doc = {
        nextPlayerId: maxPlayerId + 1,
        nextMatchId: maxMatchId + 1,
        nextUserId: existingDoc.nextUserId,
        authSecretSeed: existingDoc.authSecretSeed || '',
        settings: checkedSettings.settings,
        players: cleanPlayers,
        matches: cleanMatches,
        users: existingDoc.users,
      };
      await save(doc);
      return { importedPlayers: cleanPlayers.length, importedMatches: cleanMatches.length };
    },

    async getUserByEmail(email) {
      const target = String(email ?? '').trim().toLowerCase();
      if (!target) return null;
      const doc = await ensureDoc();
      return doc.users.find((u) => String(u.email || '').toLowerCase() === target) || null;
    },

    async upsertUser(userData, prevEmail = null) {
      const doc = await ensureDoc();
      const targetEmail = String(prevEmail || userData.email || '').trim().toLowerCase();
      const idx = doc.users.findIndex(
        (u) => (userData.id && u.id === userData.id) || String(u.email || '').toLowerCase() === targetEmail,
      );
      const now = new Date().toISOString();
      if (idx >= 0) {
        doc.users[idx] = {
          ...doc.users[idx],
          ...userData,
          updatedAt: now,
        };
        await save(doc);
        return doc.users[idx];
      }
      const created = {
        id: userData.id || doc.nextUserId++,
        name: normalizeName(userData.name),
        email: String(userData.email || '').trim().toLowerCase(),
        passwordHash: userData.passwordHash || '',
        linkedPlayerId: userData.linkedPlayerId ?? null,
        photoUrl: userData.photoUrl || '',
        createdAt: userData.createdAt || now,
        updatedAt: now,
      };
      doc.users.push(created);
      await save(doc);
      return created;
    },
  };
}
