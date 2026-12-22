import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

export { AVATAR_COLORS, INITIAL_PLAYERS };

function mapPlayerRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    nickname: row.nickname || '',
    color: row.color,
    photoUrl: row.photo_url || '',
    active: Boolean(row.active),
    createdAt: row.created_at,
  };
}

function mapMatchRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    player1Id: row.player1_id,
    player2Id: row.player2_id,
    score1: row.score1,
    score2: row.score2,
    notes: row.notes || '',
    playedAt: row.played_at,
    createdAt: row.created_at,
    addedByUserId: row.created_by_user_id ?? null,
    addedByName: row.created_by_name || '',
  };
}

function mapDoublesMatchRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    team1Player1Id: row.team1_player1_id,
    team1Player2Id: row.team1_player2_id,
    team2Player1Id: row.team2_player1_id,
    team2Player2Id: row.team2_player2_id,
    score1: row.score1,
    score2: row.score2,
    notes: row.notes || '',
    playedAt: row.played_at,
    createdAt: row.created_at,
    addedByUserId: row.created_by_user_id ?? null,
    addedByName: row.created_by_name || '',
  };
}

function mapChallengeRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    challengerId: row.challenger_id,
    challengedId: row.challenged_id,
    message: row.message || '',
    status: row.status || 'open',
    acceptanceStatus: row.acceptance_status || 'pending',
    acceptedAt: row.accepted_at || null,
    matchId: row.match_id ?? null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at || null,
    createdByUserId: row.created_by_user_id ?? null,
    createdByName: row.created_by_name || '',
    respondedByUserId: row.responded_by_user_id ?? null,
    respondedByName: row.responded_by_name || '',
  };
}

function mapUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash || '',
    linkedPlayerId: row.linked_player_id ?? null,
    photoUrl: row.photo_url || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Open (or create) the SQLite database and return repository methods.
 * @param {string} dbPath
 */
export function createDatabase(dbPath = path.resolve(process.cwd(), 'data', 'pingpong.db')) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      nickname TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#0f4c81',
      photo_url TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player1_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      player2_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      score1 INTEGER NOT NULL,
      score2 INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      played_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by_user_id TEXT DEFAULT NULL,
      created_by_name TEXT NOT NULL DEFAULT '',
      CHECK (player1_id != player2_id),
      CHECK (score1 >= 0 AND score2 >= 0 AND score1 != score2)
    );

    CREATE INDEX IF NOT EXISTS idx_matches_played_at ON matches(played_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS doubles_matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      team1_player1_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team1_player2_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team2_player1_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team2_player2_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      score1 INTEGER NOT NULL,
      score2 INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      played_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by_user_id TEXT DEFAULT NULL,
      created_by_name TEXT NOT NULL DEFAULT '',
      CHECK (score1 >= 0 AND score2 >= 0 AND score1 != score2)
    );

    CREATE INDEX IF NOT EXISTS idx_doubles_matches_played_at ON doubles_matches(played_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      challenger_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      challenged_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      acceptance_status TEXT NOT NULL DEFAULT 'pending',
      accepted_at TEXT DEFAULT NULL,
      match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT DEFAULT NULL,
      created_by_user_id TEXT DEFAULT NULL,
      created_by_name TEXT NOT NULL DEFAULT '',
      responded_by_user_id TEXT DEFAULT NULL,
      responded_by_name TEXT NOT NULL DEFAULT '',
      CHECK (challenger_id != challenged_id)
    );

    CREATE INDEX IF NOT EXISTS idx_challenges_status ON challenges(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL DEFAULT '',
      linked_player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
      photo_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const playerCols = db.prepare('PRAGMA table_info(players)').all();
  if (!playerCols.some((c) => c.name === 'photo_url')) {
    db.exec("ALTER TABLE players ADD COLUMN photo_url TEXT NOT NULL DEFAULT ''");
  }

  const matchCols = db.prepare('PRAGMA table_info(matches)').all();
  if (!matchCols.some((c) => c.name === 'created_by_user_id')) {
    db.exec('ALTER TABLE matches ADD COLUMN created_by_user_id TEXT DEFAULT NULL');
  }
  if (!matchCols.some((c) => c.name === 'created_by_name')) {
    db.exec("ALTER TABLE matches ADD COLUMN created_by_name TEXT NOT NULL DEFAULT ''");
  }

  const challengeCols = db.prepare('PRAGMA table_info(challenges)').all();
  if (!challengeCols.some((c) => c.name === 'acceptance_status')) {
    db.exec("ALTER TABLE challenges ADD COLUMN acceptance_status TEXT NOT NULL DEFAULT 'pending'");
  }
  if (!challengeCols.some((c) => c.name === 'accepted_at')) {
    db.exec('ALTER TABLE challenges ADD COLUMN accepted_at TEXT DEFAULT NULL');
  }
  if (!challengeCols.some((c) => c.name === 'responded_by_user_id')) {
    db.exec('ALTER TABLE challenges ADD COLUMN responded_by_user_id TEXT DEFAULT NULL');
  }
  if (!challengeCols.some((c) => c.name === 'responded_by_name')) {
    db.exec("ALTER TABLE challenges ADD COLUMN responded_by_name TEXT NOT NULL DEFAULT ''");
  }

  let cachedAuthSecretSeed = null;

  const stmtGetSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
  const stmtSetSetting = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  const stmtListPlayers = db.prepare(
    'SELECT id, name, nickname, color, photo_url, active, created_at FROM players ORDER BY id ASC',
  );
  const stmtGetPlayerById = db.prepare(
    'SELECT id, name, nickname, color, photo_url, active, created_at FROM players WHERE id = ?',
  );
  const stmtListMatches = db.prepare(
    'SELECT id, player1_id, player2_id, score1, score2, notes, played_at, created_at, created_by_user_id, created_by_name FROM matches ORDER BY played_at DESC, id DESC',
  );
  const stmtGetMatchById = db.prepare(
    'SELECT id, player1_id, player2_id, score1, score2, notes, played_at, created_at, created_by_user_id, created_by_name FROM matches WHERE id = ?',
  );
  const stmtListDoublesMatches = db.prepare(
    `SELECT id, team1_player1_id, team1_player2_id, team2_player1_id, team2_player2_id,
            score1, score2, notes, played_at, created_at, created_by_user_id, created_by_name
     FROM doubles_matches
     ORDER BY played_at DESC, id DESC`,
  );
  const stmtGetDoublesMatchById = db.prepare(
    `SELECT id, team1_player1_id, team1_player2_id, team2_player1_id, team2_player2_id,
            score1, score2, notes, played_at, created_at, created_by_user_id, created_by_name
     FROM doubles_matches WHERE id = ?`,
  );
  const stmtListChallenges = db.prepare(
    `SELECT id, challenger_id, challenged_id, message, status, acceptance_status, accepted_at,
            match_id, created_at, resolved_at, created_by_user_id, created_by_name,
            responded_by_user_id, responded_by_name
     FROM challenges
     ORDER BY created_at DESC, id DESC`,
  );
  const stmtGetChallengeById = db.prepare(
    `SELECT id, challenger_id, challenged_id, message, status, acceptance_status, accepted_at,
            match_id, created_at, resolved_at, created_by_user_id, created_by_name,
            responded_by_user_id, responded_by_name
     FROM challenges WHERE id = ?`,
  );
  const stmtGetUserByEmail = db.prepare(
    'SELECT id, name, email, password_hash, linked_player_id, photo_url, created_at, updated_at FROM users WHERE email = ?',
  );
  const stmtListClaimedPlayerIds = db.prepare(
    'SELECT DISTINCT linked_player_id AS player_id FROM users WHERE linked_player_id IS NOT NULL',
  );

  function getSetting(key) {
    const row = stmtGetSetting.get(key);
    return row ? row.value : null;
  }

  function setSetting(key, value) {
    const strValue = String(value);
    stmtSetSetting.run(key, strValue);
    if (key === 'auth_secret') {
      cachedAuthSecretSeed = strValue;
    }
  }

  function getRevision() {
    processSeasonRolloverIfDue();
    const raw = getSetting('state_revision');
    return raw ? `sqlite:${raw}` : null;
  }

  function bumpRevision() {
    const current = Number(getSetting('state_revision') || 0);
    setSetting('state_revision', String(current + 1));
  }

  function seedInitialData() {
    const alreadySeeded = getSetting('initial_seed_done');
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM players').get();

    if (!alreadySeeded && countRow.count === 0) {
      const now = new Date().toISOString();
      const insertPlayer = db.prepare(
        'INSERT INTO players (name, nickname, color, active, created_at) VALUES (?, ?, ?, 1, ?)',
      );
      db.exec('BEGIN');
      try {
        for (const player of INITIAL_PLAYERS) {
          insertPlayer.run(player.name, '', player.color, now);
        }
        setSetting('initial_seed_done', '1');
        setSetting('championship_rules', JSON.stringify(DEFAULT_SETTINGS));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } else if (!alreadySeeded) {
      setSetting('initial_seed_done', '1');
    }

    if (!getSetting('championship_rules')) {
      setSetting('championship_rules', JSON.stringify(DEFAULT_SETTINGS));
    }
    if (!getSetting('state_revision')) {
      setSetting('state_revision', '1');
    }
    if (!getSetting('auth_secret')) {
      setSetting('auth_secret', crypto.randomBytes(32).toString('hex'));
    }
  }

  seedInitialData();

  function getAuthSecretSeed() {
    if (cachedAuthSecretSeed === null) {
      cachedAuthSecretSeed = getSetting('auth_secret') || '';
    }
    return cachedAuthSecretSeed;
  }

  function getSettings() {
    const raw = getSetting('championship_rules');
    if (!raw) return { ...DEFAULT_SETTINGS };
    try {
      const parsed = JSON.parse(raw);
      const merged = { ...DEFAULT_SETTINGS, ...parsed };
      if (merged.championshipName === 'Campeonato de Ping Pong') {
        merged.championshipName = DEFAULT_SETTINGS.championshipName;
      }
      return merged;
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function updateSettings(patch) {
    const current = getSettings();
    const checked = validateSettings({ ...current, ...patch });
    if (!checked.valid) {
      return { error: checked.message, status: 400 };
    }
    setSetting('championship_rules', JSON.stringify(checked.settings));
    bumpRevision();
    return { settings: checked.settings };
  }

  function listPlayers() {
    return stmtListPlayers.all().map(mapPlayerRow);
  }

  function getPlayerById(id) {
    return mapPlayerRow(stmtGetPlayerById.get(Number(id)));
  }

  function createPlayer({ name, nickname = '', color, photoUrl = '' }) {
    const cleanName = normalizeName(name);
    if (!cleanName || cleanName.length < 2 || cleanName.length > 50) {
      return { error: 'O nome do jogador deve ter entre 2 e 50 caracteres.', status: 400 };
    }
    const checkedPhoto = sanitizePhotoUrl(photoUrl);
    if (!checkedPhoto.valid) {
      return { error: checkedPhoto.message, status: 400 };
    }
    const cleanNickname = normalizeName(nickname).slice(0, 30);

    const existing = listPlayers();
    const targetKey = toNameKey(cleanName);
    if (existing.some((p) => toNameKey(p.name) === targetKey)) {
      return { error: `Já existe um jogador chamado "${cleanName}".`, status: 409 };
    }

    const chosenColor = /^#[0-9a-fA-F]{6}$/.test(String(color ?? ''))
      ? color
      : AVATAR_COLORS[existing.length % AVATAR_COLORS.length];

    const now = new Date().toISOString();
    const info = db
      .prepare(
        'INSERT INTO players (name, nickname, color, photo_url, active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      )
      .run(cleanName, cleanNickname, chosenColor, checkedPhoto.photoUrl, now);

    bumpRevision();
    return { player: getPlayerById(info.lastInsertRowid) };
  }

  function getPhotoHistoryMap() {
    const raw = getSetting('player_photo_history');
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function recordPlayerPhotoHistory(playerId, photoUrl, addedBy = null) {
    if (!photoUrl) return;
    const map = { ...getPhotoHistoryMap() };
    const key = String(playerId);
    const list = Array.isArray(map[key]) ? [...map[key]] : [];
    const existingIdx = list.findIndex((h) => h.photoUrl === photoUrl);
    if (existingIdx !== -1) {
      const [existing] = list.splice(existingIdx, 1);
      list.unshift({
        ...existing,
        addedByUserId: addedBy?.userId ?? existing.addedByUserId ?? null,
        addedByName: addedBy?.name ? normalizeName(addedBy.name) : existing.addedByName || '',
        createdAt: new Date().toISOString(),
      });
    } else {
      list.unshift({
        id: `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        photoUrl,
        addedByUserId: addedBy?.userId ?? null,
        addedByName: addedBy?.name ? normalizeName(addedBy.name) : '',
        createdAt: new Date().toISOString(),
      });
    }
    map[key] = list.slice(0, 10);
    setSetting('player_photo_history', JSON.stringify(map));
  }

  function deletePlayerPhoto(playerId, photoId) {
    const player = getPlayerById(playerId);
    if (!player) {
      return { error: 'Jogador não encontrado.', status: 404 };
    }
    const map = { ...getPhotoHistoryMap() };
    const key = String(player.id);
    const list = Array.isArray(map[key]) ? [...map[key]] : [];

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
      map[key] = list;
      setSetting('player_photo_history', JSON.stringify(map));
    }

    let nextPhotoUrl = player.photoUrl || '';
    if (nextPhotoUrl === removedPhotoUrl) {
      nextPhotoUrl = list[0]?.photoUrl || '';
      db.prepare('UPDATE players SET photo_url = ? WHERE id = ?').run(nextPhotoUrl, player.id);
    }

    bumpRevision();
    return { player: getPlayerById(player.id), deletedPhotoId: photoId };
  }

  function updatePlayer(id, patch) {
    const player = getPlayerById(id);
    if (!player) {
      return { error: 'Jogador não encontrado.', status: 404 };
    }

    const nextName = patch.name !== undefined ? normalizeName(patch.name) : player.name;
    if (!nextName || nextName.length < 2 || nextName.length > 50) {
      return { error: 'O nome do jogador deve ter entre 2 e 50 caracteres.', status: 400 };
    }

    let nextPhotoUrl = player.photoUrl || '';
    if (patch.photoUrl !== undefined) {
      const checkedPhoto = sanitizePhotoUrl(patch.photoUrl);
      if (!checkedPhoto.valid) {
        return { error: checkedPhoto.message, status: 400 };
      }
      nextPhotoUrl = checkedPhoto.photoUrl;
    }

    const existing = listPlayers();
    const targetKey = toNameKey(nextName);
    if (existing.some((p) => p.id !== player.id && toNameKey(p.name) === targetKey)) {
      return { error: `Já existe outro jogador chamado "${nextName}".`, status: 409 };
    }

    const nextNickname =
      patch.nickname !== undefined ? normalizeName(patch.nickname).slice(0, 30) : player.nickname;
    const nextColor =
      patch.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(patch.color))
        ? patch.color
        : player.color;
    const nextActive = patch.active !== undefined ? (patch.active ? 1 : 0) : player.active ? 1 : 0;

    db.prepare(
      'UPDATE players SET name = ?, nickname = ?, color = ?, photo_url = ?, active = ? WHERE id = ?',
    ).run(nextName, nextNickname, nextColor, nextPhotoUrl, nextActive, player.id);

    if (patch.photoUrl !== undefined && nextPhotoUrl) {
      recordPlayerPhotoHistory(player.id, nextPhotoUrl, patch.addedBy || null);
    }

    bumpRevision();
    return { player: getPlayerById(player.id) };
  }

  function deletePlayer(id) {
    const player = getPlayerById(id);
    if (!player) {
      return { error: 'Jogador não encontrado.', status: 404 };
    }

    const matchCountRow = db
      .prepare('SELECT COUNT(*) AS count FROM matches WHERE player1_id = ? OR player2_id = ?')
      .get(player.id, player.id);

    db.prepare('DELETE FROM players WHERE id = ?').run(player.id);
    bumpRevision();
    return { deleted: player, removedMatches: matchCountRow.count };
  }

  function listMatches() {
    return stmtListMatches.all().map(mapMatchRow);
  }

  function getMatchById(id) {
    return mapMatchRow(stmtGetMatchById.get(Number(id)));
  }

  function normalizePlayedAt(value) {
    if (!value) return new Date().toISOString();
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString();
  }

  function createMatch({
    player1Id,
    player2Id,
    score1,
    score2,
    notes = '',
    playedAt,
    addedBy = null,
  }) {
    const settings = getSettings();
    const validation = validateMatchInput({ player1Id, player2Id, score1, score2, settings });
    if (!validation.valid) {
      return { error: validation.message, code: validation.code, status: 400 };
    }

    const p1 = getPlayerById(player1Id);
    const p2 = getPlayerById(player2Id);
    if (!p1 || !p2) {
      return { error: 'Um ou ambos os jogadores não foram encontrados.', status: 404 };
    }

    const normalizedPlayedAt = normalizePlayedAt(playedAt);
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }

    const cleanNotes = String(notes ?? '').trim().slice(0, 120);
    const now = new Date().toISOString();
    const createdByUserId = addedBy?.userId != null ? String(addedBy.userId) : null;
    const createdByName = addedBy?.name ? normalizeName(addedBy.name) : '';

    const info = db
      .prepare(
        'INSERT INTO matches (player1_id, player2_id, score1, score2, notes, played_at, created_at, created_by_user_id, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        p1.id,
        p2.id,
        validation.score1,
        validation.score2,
        cleanNotes,
        normalizedPlayedAt,
        now,
        createdByUserId,
        createdByName,
      );

    const matchId = Number(info.lastInsertRowid);
    db.prepare(
      `UPDATE challenges
       SET status = 'completed', match_id = ?, resolved_at = ?
       WHERE status = 'open'
         AND acceptance_status = 'accepted'
         AND ((challenger_id = ? AND challenged_id = ?) OR (challenger_id = ? AND challenged_id = ?))`,
    ).run(matchId, now, p1.id, p2.id, p2.id, p1.id);

    bumpRevision();
    return { match: getMatchById(matchId) };
  }

  function updateMatch(id, patch) {
    const current = getMatchById(id);
    if (!current) {
      return { error: 'Partida não encontrada.', status: 404 };
    }

    const nextPlayer1Id = patch.player1Id ?? current.player1Id;
    const nextPlayer2Id = patch.player2Id ?? current.player2Id;
    const nextScore1 = patch.score1 ?? current.score1;
    const nextScore2 = patch.score2 ?? current.score2;
    const settings = getSettings();

    const validation = validateMatchInput({
      player1Id: nextPlayer1Id,
      player2Id: nextPlayer2Id,
      score1: nextScore1,
      score2: nextScore2,
      settings,
    });
    if (!validation.valid) {
      return { error: validation.message, code: validation.code, status: 400 };
    }

    const p1 = getPlayerById(nextPlayer1Id);
    const p2 = getPlayerById(nextPlayer2Id);
    if (!p1 || !p2) {
      return { error: 'Um ou ambos os jogadores não foram encontrados.', status: 404 };
    }

    const normalizedPlayedAt =
      patch.playedAt !== undefined ? normalizePlayedAt(patch.playedAt) : current.playedAt;
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }

    const nextNotes =
      patch.notes !== undefined ? String(patch.notes ?? '').trim().slice(0, 120) : current.notes;

    db.prepare(
      'UPDATE matches SET player1_id = ?, player2_id = ?, score1 = ?, score2 = ?, notes = ?, played_at = ? WHERE id = ?',
    ).run(
      p1.id,
      p2.id,
      validation.score1,
      validation.score2,
      nextNotes,
      normalizedPlayedAt,
      current.id,
    );

    bumpRevision();
    return { match: getMatchById(current.id) };
  }

  function deleteMatch(id) {
    const current = getMatchById(id);
    if (!current) {
      return { error: 'Partida não encontrada.', status: 404 };
    }
    db.prepare('DELETE FROM matches WHERE id = ?').run(current.id);
    bumpRevision();
    return { deleted: current };
  }

  function resetMatches() {
    const info = db.prepare('DELETE FROM matches').run();
    bumpRevision();
    return { removedCount: info.changes };
  }

  function listDoublesMatches() {
    return stmtListDoublesMatches.all().map(mapDoublesMatchRow);
  }

  function getDoublesMatchById(id) {
    return mapDoublesMatchRow(stmtGetDoublesMatchById.get(Number(id)));
  }

  function getTeamNames() {
    const raw = getSetting('doubles_team_names');
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function applyTeamNamesUpdate(t1p1, t1p2, t2p1, t2p2, team1Name, team2Name) {
    if (team1Name === undefined && team2Name === undefined) return;
    const map = { ...getTeamNames() };
    const k1 = getTeamKey(t1p1, t1p2);
    const k2 = getTeamKey(t2p1, t2p2);
    if (team1Name !== undefined) {
      const clean1 = sanitizeTeamName(team1Name);
      if (clean1) map[k1] = clean1;
      else delete map[k1];
    }
    if (team2Name !== undefined) {
      const clean2 = sanitizeTeamName(team2Name);
      if (clean2) map[k2] = clean2;
      else delete map[k2];
    }
    setSetting('doubles_team_names', JSON.stringify(map));
  }

  function createDoublesMatch({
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
    const settings = getSettings();
    const validation = validateDoublesMatchInput({
      team1Player1Id,
      team1Player2Id,
      team2Player1Id,
      team2Player2Id,
      score1,
      score2,
      settings,
    });
    if (!validation.valid) {
      return { error: validation.message, code: validation.code, status: 400 };
    }

    const playersList = [
      getPlayerById(team1Player1Id),
      getPlayerById(team1Player2Id),
      getPlayerById(team2Player1Id),
      getPlayerById(team2Player2Id),
    ];
    if (playersList.some((p) => !p)) {
      return { error: 'Um ou mais jogadores selecionados não foram encontrados.', status: 404 };
    }

    const normalizedPlayedAt = normalizePlayedAt(playedAt);
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }

    const cleanNotes = String(notes ?? '').trim().slice(0, 120);
    const now = new Date().toISOString();
    const createdByUserId = addedBy?.userId != null ? String(addedBy.userId) : null;
    const createdByName = addedBy?.name ? normalizeName(addedBy.name) : '';

    const info = db
      .prepare(
        `INSERT INTO doubles_matches (
          team1_player1_id, team1_player2_id, team2_player1_id, team2_player2_id,
          score1, score2, notes, played_at, created_at, created_by_user_id, created_by_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        playersList[0].id,
        playersList[1].id,
        playersList[2].id,
        playersList[3].id,
        validation.score1,
        validation.score2,
        cleanNotes,
        normalizedPlayedAt,
        now,
        createdByUserId,
        createdByName,
      );

    applyTeamNamesUpdate(
      playersList[0].id,
      playersList[1].id,
      playersList[2].id,
      playersList[3].id,
      team1Name,
      team2Name,
    );

    bumpRevision();
    return { doublesMatch: getDoublesMatchById(info.lastInsertRowid) };
  }

  function updateDoublesMatch(id, patch) {
    const current = getDoublesMatchById(id);
    if (!current) {
      return { error: 'Partida de duplas não encontrada.', status: 404 };
    }

    const nextT1P1 = patch.team1Player1Id ?? current.team1Player1Id;
    const nextT1P2 = patch.team1Player2Id ?? current.team1Player2Id;
    const nextT2P1 = patch.team2Player1Id ?? current.team2Player1Id;
    const nextT2P2 = patch.team2Player2Id ?? current.team2Player2Id;
    const nextScore1 = patch.score1 ?? current.score1;
    const nextScore2 = patch.score2 ?? current.score2;
    const settings = getSettings();

    const validation = validateDoublesMatchInput({
      team1Player1Id: nextT1P1,
      team1Player2Id: nextT1P2,
      team2Player1Id: nextT2P1,
      team2Player2Id: nextT2P2,
      score1: nextScore1,
      score2: nextScore2,
      settings,
    });
    if (!validation.valid) {
      return { error: validation.message, code: validation.code, status: 400 };
    }

    const playersList = [
      getPlayerById(nextT1P1),
      getPlayerById(nextT1P2),
      getPlayerById(nextT2P1),
      getPlayerById(nextT2P2),
    ];
    if (playersList.some((p) => !p)) {
      return { error: 'Um ou mais jogadores selecionados não foram encontrados.', status: 404 };
    }

    const normalizedPlayedAt =
      patch.playedAt !== undefined ? normalizePlayedAt(patch.playedAt) : current.playedAt;
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }

    const nextNotes =
      patch.notes !== undefined ? String(patch.notes ?? '').trim().slice(0, 120) : current.notes;

    db.prepare(
      `UPDATE doubles_matches
       SET team1_player1_id = ?, team1_player2_id = ?, team2_player1_id = ?, team2_player2_id = ?,
           score1 = ?, score2 = ?, notes = ?, played_at = ?
       WHERE id = ?`,
    ).run(
      playersList[0].id,
      playersList[1].id,
      playersList[2].id,
      playersList[3].id,
      validation.score1,
      validation.score2,
      nextNotes,
      normalizedPlayedAt,
      current.id,
    );

    applyTeamNamesUpdate(
      playersList[0].id,
      playersList[1].id,
      playersList[2].id,
      playersList[3].id,
      patch.team1Name,
      patch.team2Name,
    );

    bumpRevision();
    return { doublesMatch: getDoublesMatchById(current.id) };
  }

  function deleteDoublesMatch(id) {
    const current = getDoublesMatchById(id);
    if (!current) {
      return { error: 'Partida de duplas não encontrada.', status: 404 };
    }
    db.prepare('DELETE FROM doubles_matches WHERE id = ?').run(current.id);
    bumpRevision();
    return { deleted: current };
  }

  function resetDoublesMatches() {
    const info = db.prepare('DELETE FROM doubles_matches').run();
    bumpRevision();
    return { removedCount: info.changes };
  }

  function getChallengeBetsMap() {
    const raw = getSetting('challenge_bets');
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function listChallenges() {
    const betsMap = getChallengeBetsMap();
    const rows = stmtListChallenges.all();
    return rows.map((row) => ({
      ...mapChallengeRow(row),
      bets: betsMap[String(row.id)] || {},
    }));
  }

  function getChallengeById(id) {
    const row = stmtGetChallengeById.get(Number(id));
    if (!row) return null;
    const betsMap = getChallengeBetsMap();
    return {
      ...mapChallengeRow(row),
      bets: betsMap[String(row.id)] || {},
    };
  }

  function createChallenge({ challengerId, challengedId, message = '', addedBy = null }) {
    const validation = validateChallengeInput({ challengerId, challengedId, message });
    if (!validation.valid) {
      return { error: validation.message, status: 400 };
    }

    const p1 = getPlayerById(validation.challengerId);
    const p2 = getPlayerById(validation.challengedId);
    if (!p1 || !p2) {
      return { error: 'Jogador não encontrado para o desafio.', status: 404 };
    }

    const existingOpen = db
      .prepare(
        `SELECT id FROM challenges
         WHERE status = 'open'
           AND ((challenger_id = ? AND challenged_id = ?) OR (challenger_id = ? AND challenged_id = ?))
         LIMIT 1`,
      )
      .get(p1.id, p2.id, p2.id, p1.id);
    if (existingOpen) {
      return {
        error: `Já existe um desafio aberto entre ${p1.name} e ${p2.name}!`,
        status: 409,
      };
    }

    const now = new Date().toISOString();
    const createdByUserId = addedBy?.userId != null ? String(addedBy.userId) : null;
    const createdByName = addedBy?.name ? normalizeName(addedBy.name) : '';

    const info = db
      .prepare(
        `INSERT INTO challenges (
          challenger_id, challenged_id, message, status, acceptance_status, created_at, created_by_user_id, created_by_name
        ) VALUES (?, ?, ?, 'open', 'pending', ?, ?, ?)`,
      )
      .run(p1.id, p2.id, validation.message, now, createdByUserId, createdByName);

    bumpRevision();
    return { challenge: getChallengeById(info.lastInsertRowid) };
  }

  function acceptChallenge(id, respondedBy = null) {
    const current = getChallengeById(id);
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    if (current.status !== 'open') {
      return { error: 'Este desafio já foi encerrado.', status: 400 };
    }
    if (current.acceptanceStatus === 'accepted') {
      return { error: 'Este desafio já foi aceito.', status: 400 };
    }
    const now = new Date().toISOString();
    const userId = respondedBy?.userId != null ? String(respondedBy.userId) : null;
    const userName = respondedBy?.name ? normalizeName(respondedBy.name) : '';
    db.prepare(
      `UPDATE challenges
       SET acceptance_status = 'accepted', accepted_at = ?, responded_by_user_id = ?, responded_by_name = ?
       WHERE id = ?`,
    ).run(now, userId, userName, current.id);
    bumpRevision();
    return { challenge: getChallengeById(current.id) };
  }

  function declineChallenge(id, respondedBy = null) {
    const current = getChallengeById(id);
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    if (current.status !== 'open') {
      return { error: 'Este desafio já foi encerrado.', status: 400 };
    }
    if (current.acceptanceStatus === 'accepted') {
      return { error: 'Desafio já foi aceito — use Cancelar se a partida não for ocorrer.', status: 400 };
    }
    const now = new Date().toISOString();
    const userId = respondedBy?.userId != null ? String(respondedBy.userId) : null;
    const userName = respondedBy?.name ? normalizeName(respondedBy.name) : '';
    db.prepare(
      `UPDATE challenges
       SET status = 'declined', acceptance_status = 'declined', resolved_at = ?, responded_by_user_id = ?, responded_by_name = ?
       WHERE id = ?`,
    ).run(now, userId, userName, current.id);
    bumpRevision();
    return { challenge: getChallengeById(current.id) };
  }

  function cancelChallenge(id) {
    const current = getChallengeById(id);
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    if (current.status !== 'open') {
      return { error: 'Este desafio já foi encerrado.', status: 400 };
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE challenges SET status = 'cancelled', resolved_at = ? WHERE id = ?`).run(
      now,
      current.id,
    );
    bumpRevision();
    return { challenge: getChallengeById(current.id) };
  }

  function deleteChallenge(id) {
    const current = getChallengeById(id);
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    db.prepare('DELETE FROM challenges WHERE id = ?').run(current.id);
    const betsMap = getChallengeBetsMap();
    if (betsMap[String(current.id)]) {
      delete betsMap[String(current.id)];
      setSetting('challenge_bets', JSON.stringify(betsMap));
    }
    bumpRevision();
    return { deleted: current };
  }

  function betOnChallenge(id, { winnerId, voter }) {
    const current = getChallengeById(id);
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    if (current.status !== 'open') {
      return { error: 'Este desafio já foi encerrado.', status: 400 };
    }
    const targetWinnerId = Number(winnerId);
    if (targetWinnerId !== current.challengerId && targetWinnerId !== current.challengedId) {
      return { error: 'Escolha um dos dois jogadores do desafio para apostar.', status: 400 };
    }
    const voterKey = String(voter?.key || voter?.userId || voter?.email || '').trim();
    if (!voterKey) {
      return { error: 'Identificação do usuário necessária para apostar.', status: 400 };
    }

    const betsMap = getChallengeBetsMap();
    const key = String(current.id);
    const currentBets = betsMap[key] && typeof betsMap[key] === 'object' ? { ...betsMap[key] } : {};
    currentBets[voterKey] = {
      playerId: targetWinnerId,
      voterName: normalizeName(voter?.name || 'Jogador'),
      votedAt: new Date().toISOString(),
    };
    betsMap[key] = currentBets;
    setSetting('challenge_bets', JSON.stringify(betsMap));
    bumpRevision();
    return { challenge: getChallengeById(current.id) };
  }

  function importSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.players) || !Array.isArray(snapshot.matches)) {
      return { error: 'Arquivo de backup inválido.', status: 400 };
    }

    const checkedSettings = validateSettings(snapshot.settings || DEFAULT_SETTINGS);
    if (!checkedSettings.valid) {
      return { error: checkedSettings.message, status: 400 };
    }

    const seenNames = new Set();
    const usedIds = new Set();
    let maxPid = 0;
    const cleanPlayers = [];
    snapshot.players.forEach((p, idx) => {
      const cleanName = normalizeName(p?.name);
      const nameKey = toNameKey(cleanName);
      if (cleanName.length < 2 || seenNames.has(nameKey)) return;
      seenNames.add(nameKey);

      let pid = Number.isInteger(Number(p?.id)) && Number(p.id) > 0 ? Number(p.id) : idx + 1;
      while (usedIds.has(pid)) pid += 1;
      usedIds.add(pid);
      if (pid > maxPid) maxPid = pid;

      const color = /^#[0-9a-fA-F]{6}$/.test(String(p?.color ?? ''))
        ? p.color
        : AVATAR_COLORS[cleanPlayers.length % AVATAR_COLORS.length];
      const checkedPhoto = sanitizePhotoUrl(p?.photoUrl || '');
      cleanPlayers.push({
        id: pid,
        name: cleanName,
        nickname: normalizeName(p?.nickname || '').slice(0, 30),
        color,
        photoUrl: checkedPhoto.valid ? checkedPhoto.photoUrl : '',
        active: p?.active === false ? 0 : 1,
        createdAt: p?.createdAt || new Date().toISOString(),
      });
    });

    if (cleanPlayers.length === 0) {
      return { error: 'O backup precisa conter pelo menos 1 jogador válido.', status: 400 };
    }

    const insertPlayer = db.prepare(
      'INSERT INTO players (id, name, nickname, color, photo_url, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const insertMatch = db.prepare(
      'INSERT INTO matches (id, player1_id, player2_id, score1, score2, notes, played_at, created_at, created_by_user_id, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );

    const validIds = new Set(cleanPlayers.map((p) => p.id));
    let importedPlayers = 0;
    let importedMatches = 0;

    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM matches');
      db.exec('DELETE FROM players');

      cleanPlayers.forEach((p) => {
        insertPlayer.run(
          p.id,
          p.name,
          p.nickname,
          p.color,
          p.photoUrl,
          p.active,
          p.createdAt,
        );
        importedPlayers += 1;
      });

      const usedMatchIds = new Set();
      snapshot.matches.forEach((m, idx) => {
        const p1 = Number(m?.player1Id);
        const p2 = Number(m?.player2Id);
        const s1 = Number(m?.score1);
        const s2 = Number(m?.score2);
        if (!validIds.has(p1) || !validIds.has(p2) || p1 === p2) return;
        if (!Number.isInteger(s1) || !Number.isInteger(s2) || s1 < 0 || s2 < 0 || s1 === s2) return;
        let mid = Number.isInteger(Number(m?.id)) && Number(m.id) > 0 ? Number(m.id) : idx + 1;
        while (usedMatchIds.has(mid)) mid += 1;
        usedMatchIds.add(mid);
        const playedAt = normalizePlayedAt(m.playedAt) || new Date().toISOString();
        insertMatch.run(
          mid,
          p1,
          p2,
          s1,
          s2,
          String(m.notes ?? '').trim().slice(0, 120),
          playedAt,
          m.createdAt || new Date().toISOString(),
          m.addedByUserId != null ? String(m.addedByUserId) : null,
          normalizeName(m.addedByName || ''),
        );
        importedMatches += 1;
      });

      setSetting('championship_rules', JSON.stringify(checkedSettings.settings));
      setSetting('initial_seed_done', '1');
      bumpRevision();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    return { importedPlayers, importedMatches };
  }

  function getClaimedPlayerIds() {
    return stmtListClaimedPlayerIds
      .all()
      .map((row) => Number(row.player_id))
      .filter((id) => Number.isFinite(id) && id > 0);
  }

  function getUserByEmail(email) {
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    if (!cleanEmail) return null;
    return mapUserRow(stmtGetUserByEmail.get(cleanEmail));
  }

  function upsertUser(userData, prevEmail = null) {
    const cleanEmail = String(userData.email || '').trim().toLowerCase();
    const cleanName = normalizeName(userData.name);
    const now = new Date().toISOString();
    const existing = getUserByEmail(prevEmail || cleanEmail);

    if (existing) {
      db.prepare(
        'UPDATE users SET name = ?, email = ?, password_hash = ?, linked_player_id = ?, photo_url = ?, updated_at = ? WHERE id = ?',
      ).run(
        cleanName,
        cleanEmail,
        userData.passwordHash !== undefined ? userData.passwordHash : existing.passwordHash,
        userData.linkedPlayerId !== undefined ? userData.linkedPlayerId : existing.linkedPlayerId,
        userData.photoUrl !== undefined ? userData.photoUrl : existing.photoUrl,
        now,
        existing.id,
      );
      return getUserByEmail(cleanEmail);
    }

    const info = db
      .prepare(
        'INSERT INTO users (name, email, password_hash, linked_player_id, photo_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        cleanName,
        cleanEmail,
        userData.passwordHash || '',
        userData.linkedPlayerId ?? null,
        userData.photoUrl || '',
        userData.createdAt || now,
        now,
      );
    const row = db
      .prepare(
        'SELECT id, name, email, password_hash, linked_player_id, photo_url, created_at, updated_at FROM users WHERE id = ?',
      )
      .get(info.lastInsertRowid);
    return mapUserRow(row);
  }

  function getSeasonConfig() {
    const raw = getSetting('season_config');
    if (!raw) return normalizeSeasonConfig(DEFAULT_SEASON_CONFIG);
    try {
      return normalizeSeasonConfig(JSON.parse(raw));
    } catch {
      return normalizeSeasonConfig(DEFAULT_SEASON_CONFIG);
    }
  }

  function setSeasonConfig(patchOrConfig) {
    const current = getSeasonConfig();
    const next = normalizeSeasonConfig({ ...current, ...patchOrConfig });
    setSetting('season_config', JSON.stringify(next));
    bumpRevision();
    return next;
  }

  function listArchivedEditions() {
    const raw = getSetting('archived_editions_index');
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function getArchivedEditionById(id) {
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) return null;
    const raw = getSetting(`archived_edition:${numericId}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function archiveCurrentEditionSnapshot(seasonCfg, endedAt = null) {
    const edNum = Number(seasonCfg?.currentEdition) || 1;
    const archive = buildEditionArchiveSnapshot({
      editionNumber: edNum,
      label: seasonCfg?.currentEditionLabel || `${edNum}ª Edição`,
      startedAt: seasonCfg?.startedAt || null,
      endedAt: endedAt || seasonCfg?.freezeStartedAt || new Date().toISOString(),
      settings: getSettings(),
      players: listPlayers(),
      matches: listMatches(),
      doublesMatches: listDoublesMatches(),
      challenges: listChallenges(),
      teamNames: getTeamNames(),
    });
    const nextIndex = upsertEditionSummary(listArchivedEditions(), archive);
    setSetting(`archived_edition:${edNum}`, JSON.stringify(archive));
    setSetting('archived_editions_index', JSON.stringify(nextIndex));
    return { archive, nextIndex };
  }

  function clearOpenChallenges() {
    const openRows = db.prepare("SELECT id FROM challenges WHERE status = 'open'").all();
    if (!openRows.length) return 0;
    const openIds = new Set(openRows.map((r) => String(r.id)));
    db.prepare("DELETE FROM challenges WHERE status = 'open'").run();
    const betsMap = { ...getChallengeBetsMap() };
    let changed = false;
    for (const key of openIds) {
      if (key in betsMap) {
        delete betsMap[key];
        changed = true;
      }
    }
    if (changed) {
      setSetting('challenge_bets', JSON.stringify(betsMap));
    }
    bumpRevision();
    return openRows.length;
  }

  function freezeSeason({
    label,
    reopensAt = DEFAULT_REOPEN_AT_ISO,
    freezeStartedAt = new Date().toISOString(),
    clearOpen = true,
    archiveCurrent = true,
  } = {}) {
    db.exec('BEGIN');
    try {
      if (clearOpen) {
        clearOpenChallenges();
      }
      const prev = getSeasonConfig();
      const next = normalizeSeasonConfig({
        ...prev,
        currentEditionLabel: label || prev.currentEditionLabel || `${prev.currentEdition}ª Edição`,
        isFrozen: true,
        freezeStartedAt,
        reopensAt,
        rolloverCompletedAt: null,
      });
      if (archiveCurrent) {
        archiveCurrentEditionSnapshot(next, freezeStartedAt);
      }
      setSetting('season_config', JSON.stringify(next));
      bumpRevision();
      db.exec('COMMIT');
      return { season: next, archivedEditions: listArchivedEditions() };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function processSeasonRolloverIfDue(nowMs = Date.now()) {
    const current = getSeasonConfig();
    if (!shouldAutoRolloverSeason(current, nowMs)) {
      return { rolledOver: false, season: current };
    }
    const nowIso = new Date(nowMs).toISOString();
    db.exec('BEGIN');
    try {
      const fresh = getSeasonConfig();
      if (!shouldAutoRolloverSeason(fresh, nowMs)) {
        db.exec('COMMIT');
        return { rolledOver: false, season: fresh };
      }
      const { archive } = archiveCurrentEditionSnapshot(fresh, fresh.freezeStartedAt || nowIso);
      db.exec('DELETE FROM challenges');
      db.exec('DELETE FROM matches');
      db.exec('DELETE FROM doubles_matches');
      setSetting('challenge_bets', '{}');
      setSetting('doubles_team_names', '{}');
      const nextEd = (Number(fresh.currentEdition) || 1) + 1;
      const nextSeason = normalizeSeasonConfig({
        currentEdition: nextEd,
        currentEditionLabel: `${nextEd}ª Edição • ${new Date(nowMs).getFullYear()}`,
        isFrozen: false,
        freezeStartedAt: null,
        reopensAt: null,
        rolloverCompletedAt: nowIso,
        startedAt: nowIso,
      });
      setSetting('season_config', JSON.stringify(nextSeason));
      bumpRevision();
      db.exec('COMMIT');
      return { rolledOver: true, archivedEditionId: archive.id, season: nextSeason };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function close() {
    db.close();
  }

  return {
    storageMode: 'sqlite',
    getRevision,
    getAuthSecretSeed,
    getSettings,
    updateSettings,
    getSeasonConfig,
    setSeasonConfig,
    listArchivedEditions,
    getArchivedEditionById,
    freezeSeason,
    processSeasonRolloverIfDue,
    listPlayers,
    getPlayerById,
    createPlayer,
    updatePlayer,
    deletePlayer,
    getPhotoHistory: getPhotoHistoryMap,
    deletePlayerPhoto,
    listMatches,
    getMatchById,
    createMatch,
    updateMatch,
    deleteMatch,
    resetMatches,
    listDoublesMatches,
    getDoublesMatchById,
    createDoublesMatch,
    updateDoublesMatch,
    deleteDoublesMatch,
    resetDoublesMatches,
    getTeamNames,
    listChallenges,
    getChallengeById,
    createChallenge,
    acceptChallenge,
    declineChallenge,
    cancelChallenge,
    deleteChallenge,
    betOnChallenge,
    importSnapshot,
    getClaimedPlayerIds,
    getUserByEmail,
    upsertUser,
    close,
  };
}
