import crypto from 'node:crypto';
import {
  AVATAR_COLORS,
  DEFAULT_REOPEN_AT_ISO,
  DEFAULT_SEASON_CONFIG,
  DEFAULT_SETTINGS,
  INITIAL_PLAYERS,
  buildEditionArchiveSnapshot,
  getTeamKey,
  normalizeName,
  normalizeSeasonConfig,
  sanitizePhotoUrl,
  sanitizeTeamName,
  shouldAutoRolloverSeason,
  toNameKey,
  upsertEditionSummary,
  validateChallengeInput,
  validateDoublesMatchInput,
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
    nextDoublesMatchId: 1,
    nextChallengeId: 1,
    nextUserId: 1,
    authSecretSeed: crypto.randomBytes(32).toString('hex'),
    settings: { ...DEFAULT_SETTINGS },
    seasonConfig: { ...DEFAULT_SEASON_CONFIG },
    archivedEditions: {},
    players,
    matches: [],
    doublesMatches: [],
    teamNames: {},
    photoHistory: {},
    challenges: [],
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
  let inFlightLoad = null;

  function loadCoalesced() {
    if (!inFlightLoad) {
      inFlightLoad = Promise.resolve()
        .then(() => load())
        .finally(() => {
          inFlightLoad = null;
        });
    }
    return inFlightLoad;
  }

  async function ensureDoc() {
    const existing = await loadCoalesced();
    if (existing && Array.isArray(existing.players) && Array.isArray(existing.matches)) {
      const doublesMatches = Array.isArray(existing.doublesMatches) ? existing.doublesMatches : [];
      const challenges = Array.isArray(existing.challenges) ? existing.challenges : [];
      return {
        nextPlayerId: Number(existing.nextPlayerId) || existing.players.length + 1,
        nextMatchId: Number(existing.nextMatchId) || existing.matches.length + 1,
        nextDoublesMatchId:
          Number(existing.nextDoublesMatchId) || doublesMatches.length + 1,
        nextChallengeId: Number(existing.nextChallengeId) || challenges.length + 1,
        nextUserId: Number(existing.nextUserId) || (existing.users?.length || 0) + 1,
        authSecretSeed:
          typeof existing.authSecretSeed === 'string' ? existing.authSecretSeed : '',
        settings: { ...DEFAULT_SETTINGS, ...(existing.settings || {}) },
        seasonConfig: normalizeSeasonConfig(existing.seasonConfig),
        archivedEditions:
          existing.archivedEditions &&
          typeof existing.archivedEditions === 'object' &&
          !Array.isArray(existing.archivedEditions)
            ? existing.archivedEditions
            : {},
        players: existing.players,
        matches: existing.matches,
        doublesMatches,
        teamNames:
          existing.teamNames && typeof existing.teamNames === 'object' && !Array.isArray(existing.teamNames)
            ? existing.teamNames
            : {},
        photoHistory:
          existing.photoHistory &&
          typeof existing.photoHistory === 'object' &&
          !Array.isArray(existing.photoHistory)
            ? existing.photoHistory
            : {},
        challenges,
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
      const merged = { ...DEFAULT_SETTINGS, ...doc.settings };
      if (merged.championshipName === 'Campeonato de Ping Pong') {
        merged.championshipName = DEFAULT_SETTINGS.championshipName;
      }
      return merged;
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

      if (patch.photoUrl !== undefined && player.photoUrl) {
        const key = String(player.id);
        const list = Array.isArray(doc.photoHistory[key]) ? [...doc.photoHistory[key]] : [];
        const existingIdx = list.findIndex((h) => h.photoUrl === player.photoUrl);
        if (existingIdx !== -1) {
          const [existing] = list.splice(existingIdx, 1);
          list.unshift({
            ...existing,
            addedByUserId: patch.addedBy?.userId ?? existing.addedByUserId ?? null,
            addedByName: patch.addedBy?.name
              ? normalizeName(patch.addedBy.name)
              : existing.addedByName || '',
            createdAt: new Date().toISOString(),
          });
        } else {
          list.unshift({
            id: `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            photoUrl: player.photoUrl,
            addedByUserId: patch.addedBy?.userId ?? null,
            addedByName: patch.addedBy?.name ? normalizeName(patch.addedBy.name) : '',
            createdAt: new Date().toISOString(),
          });
        }
        doc.photoHistory[key] = list.slice(0, 10);
      }

      await save(doc);
      return { player };
    },

    async getPhotoHistory() {
      const doc = await ensureDoc();
      return { ...(doc.photoHistory || {}) };
    },

    async deletePlayerPhoto(playerId, photoId) {
      const doc = await ensureDoc();
      const player = doc.players.find((p) => p.id === Number(playerId));
      if (!player) {
        return { error: 'Jogador não encontrado.', status: 404 };
      }
      const key = String(player.id);
      const list = Array.isArray(doc.photoHistory[key]) ? [...doc.photoHistory[key]] : [];
      let removedPhotoUrl = '';
      if (photoId === `legacy_${player.id}`) {
        removedPhotoUrl = player.photoUrl || '';
      } else {
        const idx = list.findIndex((h) => String(h.id) === String(photoId));
        if (idx === -1) {
          return { error: 'Foto não encontrada no histórico.', status: 404 };
        }
        removedPhotoUrl = list[idx].photoUrl;
        list.splice(idx, 1);
        doc.photoHistory[key] = list;
      }
      if ((player.photoUrl || '') === removedPhotoUrl) {
        player.photoUrl = list[0]?.photoUrl || '';
      }
      await save(doc);
      return { player, deletedPhotoId: photoId };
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
      doc.doublesMatches = doc.doublesMatches.filter(
        (m) =>
          m.team1Player1Id !== deleted.id &&
          m.team1Player2Id !== deleted.id &&
          m.team2Player1Id !== deleted.id &&
          m.team2Player2Id !== deleted.id,
      );
      doc.challenges = doc.challenges.filter(
        (c) => c.challengerId !== deleted.id && c.challengedId !== deleted.id,
      );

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
      const nowIso = new Date().toISOString();
      for (const c of doc.challenges) {
        if (
          c.status === 'open' &&
          c.acceptanceStatus === 'accepted' &&
          ((c.challengerId === p1.id && c.challengedId === p2.id) ||
            (c.challengerId === p2.id && c.challengedId === p1.id))
        ) {
          c.status = 'completed';
          c.matchId = match.id;
          c.resolvedAt = nowIso;
        }
      }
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
      if (patch.team1Name !== undefined) {
        const k1 = getTeamKey(ids[0], ids[1]);
        const c1 = sanitizeTeamName(patch.team1Name);
        if (c1) doc.teamNames[k1] = c1;
        else delete doc.teamNames[k1];
      }
      if (patch.team2Name !== undefined) {
        const k2 = getTeamKey(ids[2], ids[3]);
        const c2 = sanitizeTeamName(patch.team2Name);
        if (c2) doc.teamNames[k2] = c2;
        else delete doc.teamNames[k2];
      }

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

    async listDoublesMatches() {
      const doc = await ensureDoc();
      return [...doc.doublesMatches].sort(
        (a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime() || b.id - a.id,
      );
    },

    async getDoublesMatchById(id) {
      const doc = await ensureDoc();
      return doc.doublesMatches.find((m) => m.id === Number(id)) || null;
    },

    async getTeamNames() {
      const doc = await ensureDoc();
      return { ...(doc.teamNames || {}) };
    },

    async createDoublesMatch({
      team1Player1Id,
      team1Player2Id,
      team2Player1Id,
      team2Player2Id,
      score1,
      score2,
      team1Name,
      team2Name,
      notes = '',
      playedAt,
      addedBy = null,
    }) {
      const doc = await ensureDoc();
      const validation = validateDoublesMatchInput({
        team1Player1Id,
        team1Player2Id,
        team2Player1Id,
        team2Player2Id,
        score1,
        score2,
        settings: doc.settings,
      });
      if (!validation.valid) {
        return { error: validation.message, code: validation.code, status: 400 };
      }

      const ids = [team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id].map(Number);
      const found = ids.map((id) => doc.players.find((p) => p.id === id));
      if (found.some((p) => !p)) {
        return { error: 'Um ou mais jogadores selecionados não foram encontrados.', status: 404 };
      }

      const normalizedPlayedAt = normalizePlayedAt(playedAt);
      if (!normalizedPlayedAt) {
        return { error: 'Data/hora da partida inválida.', status: 400 };
      }

      const doublesMatch = {
        id: doc.nextDoublesMatchId++,
        team1Player1Id: ids[0],
        team1Player2Id: ids[1],
        team2Player1Id: ids[2],
        team2Player2Id: ids[3],
        score1: validation.score1,
        score2: validation.score2,
        notes: String(notes ?? '').trim().slice(0, 120),
        playedAt: normalizedPlayedAt,
        createdAt: new Date().toISOString(),
        addedByUserId: addedBy?.userId ?? null,
        addedByName: normalizeName(addedBy?.name || ''),
      };
      doc.doublesMatches.push(doublesMatch);
      if (team1Name !== undefined) {
        const k1 = getTeamKey(ids[0], ids[1]);
        const c1 = sanitizeTeamName(team1Name);
        if (c1) doc.teamNames[k1] = c1;
        else delete doc.teamNames[k1];
      }
      if (team2Name !== undefined) {
        const k2 = getTeamKey(ids[2], ids[3]);
        const c2 = sanitizeTeamName(team2Name);
        if (c2) doc.teamNames[k2] = c2;
        else delete doc.teamNames[k2];
      }
      await save(doc);
      return { doublesMatch };
    },

    async updateDoublesMatch(id, patch) {
      const doc = await ensureDoc();
      const match = doc.doublesMatches.find((m) => m.id === Number(id));
      if (!match) {
        return { error: 'Partida de duplas não encontrada.', status: 404 };
      }

      const nextT1P1 = patch.team1Player1Id ?? match.team1Player1Id;
      const nextT1P2 = patch.team1Player2Id ?? match.team1Player2Id;
      const nextT2P1 = patch.team2Player1Id ?? match.team2Player1Id;
      const nextT2P2 = patch.team2Player2Id ?? match.team2Player2Id;
      const nextScore1 = patch.score1 ?? match.score1;
      const nextScore2 = patch.score2 ?? match.score2;

      const validation = validateDoublesMatchInput({
        team1Player1Id: nextT1P1,
        team1Player2Id: nextT1P2,
        team2Player1Id: nextT2P1,
        team2Player2Id: nextT2P2,
        score1: nextScore1,
        score2: nextScore2,
        settings: doc.settings,
      });
      if (!validation.valid) {
        return { error: validation.message, code: validation.code, status: 400 };
      }

      const ids = [nextT1P1, nextT1P2, nextT2P1, nextT2P2].map(Number);
      if (ids.some((pid) => !doc.players.some((p) => p.id === pid))) {
        return { error: 'Um ou mais jogadores selecionados não foram encontrados.', status: 404 };
      }

      const normalizedPlayedAt =
        patch.playedAt !== undefined ? normalizePlayedAt(patch.playedAt) : match.playedAt;
      if (!normalizedPlayedAt) {
        return { error: 'Data/hora da partida inválida.', status: 400 };
      }

      match.team1Player1Id = ids[0];
      match.team1Player2Id = ids[1];
      match.team2Player1Id = ids[2];
      match.team2Player2Id = ids[3];
      match.score1 = validation.score1;
      match.score2 = validation.score2;
      if (patch.notes !== undefined) {
        match.notes = String(patch.notes ?? '').trim().slice(0, 120);
      }
      match.playedAt = normalizedPlayedAt;
      if (patch.team1Name !== undefined) {
        const k1 = getTeamKey(ids[0], ids[1]);
        const c1 = sanitizeTeamName(patch.team1Name);
        if (c1) doc.teamNames[k1] = c1;
        else delete doc.teamNames[k1];
      }
      if (patch.team2Name !== undefined) {
        const k2 = getTeamKey(ids[2], ids[3]);
        const c2 = sanitizeTeamName(patch.team2Name);
        if (c2) doc.teamNames[k2] = c2;
        else delete doc.teamNames[k2];
      }

      await save(doc);
      return { doublesMatch: match };
    },

    async deleteDoublesMatch(id) {
      const doc = await ensureDoc();
      const idx = doc.doublesMatches.findIndex((m) => m.id === Number(id));
      if (idx === -1) {
        return { error: 'Partida de duplas não encontrada.', status: 404 };
      }
      const [deleted] = doc.doublesMatches.splice(idx, 1);
      await save(doc);
      return { deleted };
    },

    async resetDoublesMatches() {
      const doc = await ensureDoc();
      const removedCount = doc.doublesMatches.length;
      doc.doublesMatches = [];
      await save(doc);
      return { removedCount };
    },

    async listChallenges() {
      const doc = await ensureDoc();
      return [...doc.challenges]
        .map((c) => ({ acceptanceStatus: 'pending', acceptedAt: null, ...c }))
        .sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id - a.id,
        );
    },

    async getChallengeById(id) {
      const doc = await ensureDoc();
      const ch = doc.challenges.find((c) => c.id === Number(id));
      return ch ? { acceptanceStatus: 'pending', acceptedAt: null, ...ch } : null;
    },

    async createChallenge({ challengerId, challengedId, message = '', addedBy = null }) {
      const doc = await ensureDoc();
      const validation = validateChallengeInput({ challengerId, challengedId, message });
      if (!validation.valid) {
        return { error: validation.message, status: 400 };
      }
      const p1 = doc.players.find((p) => p.id === validation.challengerId);
      const p2 = doc.players.find((p) => p.id === validation.challengedId);
      if (!p1 || !p2) {
        return { error: 'Jogador não encontrado para o desafio.', status: 404 };
      }
      const existingOpen = doc.challenges.find(
        (c) =>
          c.status === 'open' &&
          ((c.challengerId === p1.id && c.challengedId === p2.id) ||
            (c.challengerId === p2.id && c.challengedId === p1.id)),
      );
      if (existingOpen) {
        return {
          error: `Já existe um desafio aberto entre ${p1.name} e ${p2.name}!`,
          status: 409,
        };
      }

      const challenge = {
        id: doc.nextChallengeId++,
        challengerId: p1.id,
        challengedId: p2.id,
        message: validation.message,
        status: 'open',
        acceptanceStatus: 'pending',
        acceptedAt: null,
        matchId: null,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
        createdByUserId: addedBy?.userId ?? null,
        createdByName: normalizeName(addedBy?.name || ''),
        respondedByUserId: null,
        respondedByName: '',
      };
      doc.challenges.push(challenge);
      await save(doc);
      return { challenge };
    },

    async acceptChallenge(id, respondedBy = null) {
      const doc = await ensureDoc();
      const challenge = doc.challenges.find((c) => c.id === Number(id));
      if (!challenge) {
        return { error: 'Desafio não encontrado.', status: 404 };
      }
      if (challenge.status !== 'open') {
        return { error: 'Este desafio já foi encerrado.', status: 400 };
      }
      if (challenge.acceptanceStatus === 'accepted') {
        return { error: 'Este desafio já foi aceito.', status: 400 };
      }
      challenge.acceptanceStatus = 'accepted';
      challenge.acceptedAt = new Date().toISOString();
      challenge.respondedByUserId = respondedBy?.userId ?? null;
      challenge.respondedByName = normalizeName(respondedBy?.name || '');
      await save(doc);
      return { challenge };
    },

    async declineChallenge(id, respondedBy = null) {
      const doc = await ensureDoc();
      const challenge = doc.challenges.find((c) => c.id === Number(id));
      if (!challenge) {
        return { error: 'Desafio não encontrado.', status: 404 };
      }
      if (challenge.status !== 'open') {
        return { error: 'Este desafio já foi encerrado.', status: 400 };
      }
      if (challenge.acceptanceStatus === 'accepted') {
        return { error: 'Desafio já foi aceito — use Cancelar se a partida não for ocorrer.', status: 400 };
      }
      challenge.status = 'declined';
      challenge.acceptanceStatus = 'declined';
      challenge.resolvedAt = new Date().toISOString();
      challenge.respondedByUserId = respondedBy?.userId ?? null;
      challenge.respondedByName = normalizeName(respondedBy?.name || '');
      await save(doc);
      return { challenge };
    },

    async cancelChallenge(id) {
      const doc = await ensureDoc();
      const challenge = doc.challenges.find((c) => c.id === Number(id));
      if (!challenge) {
        return { error: 'Desafio não encontrado.', status: 404 };
      }
      if (challenge.status !== 'open') {
        return { error: 'Este desafio já foi encerrado.', status: 400 };
      }
      challenge.status = 'cancelled';
      challenge.resolvedAt = new Date().toISOString();
      await save(doc);
      return { challenge };
    },

    async deleteChallenge(id) {
      const doc = await ensureDoc();
      const idx = doc.challenges.findIndex((c) => c.id === Number(id));
      if (idx === -1) {
        return { error: 'Desafio não encontrado.', status: 404 };
      }
      const [deleted] = doc.challenges.splice(idx, 1);
      await save(doc);
      return { deleted };
    },

    async betOnChallenge(id, { winnerId, voter }) {
      const doc = await ensureDoc();
      const challenge = doc.challenges.find((c) => c.id === Number(id));
      if (!challenge) {
        return { error: 'Desafio não encontrado.', status: 404 };
      }
      if (challenge.status !== 'open') {
        return { error: 'Este desafio já foi encerrado.', status: 400 };
      }
      const targetWinnerId = Number(winnerId);
      if (targetWinnerId !== challenge.challengerId && targetWinnerId !== challenge.challengedId) {
        return { error: 'Escolha um dos dois jogadores do desafio para apostar.', status: 400 };
      }
      const voterKey = String(voter?.key || voter?.userId || voter?.email || '').trim();
      if (!voterKey) {
        return { error: 'Identificação do usuário necessária para apostar.', status: 400 };
      }
      if (!challenge.bets || typeof challenge.bets !== 'object') {
        challenge.bets = {};
      }
      challenge.bets[voterKey] = {
        playerId: targetWinnerId,
        voterName: normalizeName(voter?.name || 'Jogador'),
        votedAt: new Date().toISOString(),
      };
      await save(doc);
      return { challenge };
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

    async getClaimedPlayerIds() {
      const doc = await ensureDoc();
      return doc.users
        .map((u) => Number(u.linkedPlayerId))
        .filter((id) => Number.isFinite(id) && id > 0);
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

    async getSeasonConfig() {
      const doc = await ensureDoc();
      return normalizeSeasonConfig(doc.seasonConfig);
    },

    async setSeasonConfig(patchOrConfig) {
      const doc = await ensureDoc();
      doc.seasonConfig = normalizeSeasonConfig({ ...doc.seasonConfig, ...patchOrConfig });
      await save(doc);
      return doc.seasonConfig;
    },

    async listArchivedEditions() {
      const doc = await ensureDoc();
      const map = doc.archivedEditions || {};
      let list = [];
      for (const arch of Object.values(map)) {
        list = upsertEditionSummary(list, arch);
      }
      return list;
    },

    async getArchivedEditionById(id) {
      const doc = await ensureDoc();
      return doc.archivedEditions?.[String(Number(id))] || null;
    },

    async freezeSeason({
      label,
      reopensAt = DEFAULT_REOPEN_AT_ISO,
      freezeStartedAt = new Date().toISOString(),
      clearOpen = true,
      archiveCurrent = true,
    } = {}) {
      const doc = await ensureDoc();
      if (clearOpen) {
        doc.challenges = doc.challenges.filter((c) => c.status !== 'open');
      }
      const prev = normalizeSeasonConfig(doc.seasonConfig);
      const next = normalizeSeasonConfig({
        ...prev,
        currentEditionLabel: label || prev.currentEditionLabel || `${prev.currentEdition}ª Edição`,
        isFrozen: true,
        freezeStartedAt,
        reopensAt,
        rolloverCompletedAt: null,
      });
      if (archiveCurrent) {
        const edNum = next.currentEdition;
        const archive = buildEditionArchiveSnapshot({
          editionNumber: edNum,
          label: next.currentEditionLabel,
          startedAt: next.startedAt || null,
          endedAt: freezeStartedAt,
          settings: doc.settings,
          players: doc.players,
          matches: doc.matches,
          doublesMatches: doc.doublesMatches,
          challenges: doc.challenges,
          teamNames: doc.teamNames,
        });
        doc.archivedEditions[String(edNum)] = archive;
      }
      doc.seasonConfig = next;
      await save(doc);
      return { season: next };
    },

    async processSeasonRolloverIfDue(nowMs = Date.now()) {
      const doc = await ensureDoc();
      const current = normalizeSeasonConfig(doc.seasonConfig);
      if (!shouldAutoRolloverSeason(current, nowMs)) {
        return { rolledOver: false, season: current };
      }
      const nowIso = new Date(nowMs).toISOString();
      const edNum = current.currentEdition;
      const archive = buildEditionArchiveSnapshot({
        editionNumber: edNum,
        label: current.currentEditionLabel,
        startedAt: current.startedAt || null,
        endedAt: current.freezeStartedAt || nowIso,
        settings: doc.settings,
        players: doc.players,
        matches: doc.matches,
        doublesMatches: doc.doublesMatches,
        challenges: doc.challenges,
        teamNames: doc.teamNames,
      });
      doc.archivedEditions[String(edNum)] = archive;
      doc.matches = [];
      doc.doublesMatches = [];
      doc.challenges = [];
      doc.teamNames = {};
      doc.nextMatchId = 1;
      doc.nextDoublesMatchId = 1;
      doc.nextChallengeId = 1;
      const nextEd = edNum + 1;
      doc.seasonConfig = normalizeSeasonConfig({
        currentEdition: nextEd,
        currentEditionLabel: `${nextEd}ª Edição • ${new Date(nowMs).getFullYear()}`,
        isFrozen: false,
        freezeStartedAt: null,
        reopensAt: null,
        rolloverCompletedAt: nowIso,
        startedAt: nowIso,
      });
      await save(doc);
      return { rolledOver: true, archivedEditionId: archive.id, season: doc.seasonConfig };
    },
  };
}
