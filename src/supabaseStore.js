import crypto from 'node:crypto';
import {
  AVATAR_COLORS,
  DEFAULT_SETTINGS,
  getTeamKey,
  normalizeName,
  sanitizePhotoUrl,
  sanitizeTeamName,
  toNameKey,
  validateChallengeInput,
  validateDoublesMatchInput,
  validateMatchInput,
  validateSettings,
} from './rules.js';

function mapPlayerRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    nickname: row.nickname || '',
    color: row.color,
    photoUrl: row.photo_url || '',
    active: Boolean(row.active),
    createdAt: row.created_at,
  };
}

function mapMatchRow(row, attrMap = null) {
  if (!row) return null;
  const attr = attrMap?.[String(row.id)] || null;
  return {
    id: Number(row.id),
    player1Id: Number(row.player1_id),
    player2Id: Number(row.player2_id),
    score1: Number(row.score1),
    score2: Number(row.score2),
    notes: row.notes || '',
    playedAt: row.played_at,
    createdAt: row.created_at,
    addedByUserId: attr?.userId ?? null,
    addedByName: attr?.name || '',
  };
}

function mapDoublesMatchRow(row, attrMap = null) {
  if (!row) return null;
  const attr = attrMap?.[String(row.id)] || null;
  return {
    id: Number(row.id),
    team1Player1Id: Number(row.team1_player1_id),
    team1Player2Id: Number(row.team1_player2_id),
    team2Player1Id: Number(row.team2_player1_id),
    team2Player2Id: Number(row.team2_player2_id),
    score1: Number(row.score1),
    score2: Number(row.score2),
    notes: row.notes || '',
    playedAt: row.played_at,
    createdAt: row.created_at,
    addedByUserId: attr?.userId ?? null,
    addedByName: attr?.name || '',
  };
}

function mapChallengeRow(row, attrMap = null, respMap = null) {
  if (!row) return null;
  const attr = attrMap?.[String(row.id)] || null;
  const resp = respMap?.[String(row.id)] || null;
  return {
    id: Number(row.id),
    challengerId: Number(row.challenger_id),
    challengedId: Number(row.challenged_id),
    message: row.message || '',
    status: resp?.status || row.status || 'open',
    acceptanceStatus: resp?.acceptanceStatus || row.acceptance_status || 'pending',
    acceptedAt: resp?.acceptedAt || row.accepted_at || null,
    matchId: row.match_id ? Number(row.match_id) : null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at || resp?.resolvedAt || null,
    createdByUserId: attr?.userId ?? null,
    createdByName: attr?.name || '',
    respondedByUserId: resp?.respondedByUserId ?? null,
    respondedByName: resp?.respondedByName || '',
  };
}

function normalizePlayedAt(value) {
  if (!value) return new Date().toISOString();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

/**
 * Resolve Supabase REST credentials from server-side environment variables.
 */
export function getSupabaseConfig(env = process.env) {
  const url = String(
    env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || '',
  )
    .trim()
    .replace(/\/+$/, '');
  const key = String(
    env.SUPABASE_SECRET_KEY ||
      env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SERVICE_KEY ||
      '',
  ).trim();
  if (!url || !key) return null;
  return { url, key };
}

export const SUPABASE_REALTIME_TOPIC = 'pingpong-live';

/**
 * Resolve safe public Supabase Realtime credentials (never returns secret/service_role key).
 */
export function getSupabaseRealtimeConfig(env = process.env) {
  const url = String(
    env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || '',
  )
    .trim()
    .replace(/\/+$/, '');
  const publishableKey = String(
    env.SUPABASE_PUBLISHABLE_KEY ||
      env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      env.SUPABASE_ANON_KEY ||
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      env.VITE_SUPABASE_ANON_KEY ||
      '',
  ).trim();

  if (!url || !publishableKey) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;

  const jwtPayload = decodeJwtPayload(publishableKey);
  if (publishableKey.startsWith('sb_secret_') || jwtPayload?.role === 'service_role') {
    return null;
  }

  return {
    mode: 'supabase',
    url,
    publishableKey,
    topic: SUPABASE_REALTIME_TOPIC,
    pollMs: 25000,
  };
}

function decodeJwtPayload(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function validateSupabaseConfig({ url, key } = {}) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  const cleanKey = String(key || '').trim();

  if (!cleanUrl) {
    return { valid: false, message: 'SUPABASE_URL não informada.' };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    parsedUrl = null;
  }

  if (!parsedUrl) {
    if (cleanUrl.startsWith('eyJ') || cleanUrl.startsWith('sb_')) {
      return {
        valid: false,
        message:
          'SUPABASE_URL inválida: foi colada uma chave/token no lugar da URL. Informe a Project URL do Supabase (https://<project-ref>.supabase.co) na Vercel e faça Redeploy.',
      };
    }
    return {
      valid: false,
      message:
        'SUPABASE_URL inválida: informe uma URL completa começando com https:// (https://<project-ref>.supabase.co) na Vercel e faça Redeploy.',
    };
  }

  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    return {
      valid: false,
      message:
        'SUPABASE_URL inválida: use a Project URL HTTPS do Supabase (https://<project-ref>.supabase.co), não a string de conexão Postgres.',
    };
  }

  if (!cleanKey) {
    return { valid: false, message: 'SUPABASE_SECRET_KEY não informada.' };
  }

  const jwtPayload = decodeJwtPayload(cleanKey);
  if (
    cleanKey.startsWith('sb_publishable_') ||
    jwtPayload?.role === 'anon' ||
    jwtPayload?.role === 'authenticated'
  ) {
    return {
      valid: false,
      message:
        'SUPABASE_SECRET_KEY está usando a chave pública (anon/publishable). Substitua pela Secret key (sb_secret_... ou service_role) na Vercel e faça Redeploy.',
    };
  }

  return { valid: true, url: cleanUrl, key: cleanKey };
}

/**
 * Create a repository backed by Supabase PostgREST API using server-side secret/service_role key.
 */
export function createSupabaseStore({ url, key }) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  const cleanKey = String(key || '').trim();
  const restBase = `${cleanUrl}/rest/v1`;
  let revCounter = 0;
  let cachedAuthSecretSeed = '';
  const configCheck = validateSupabaseConfig({ url: cleanUrl, key: cleanKey });
  const baseHeaders = configCheck.valid
    ? {
        apikey: cleanKey,
        'Content-Type': 'application/json',
        ...(!cleanKey.startsWith('sb_') ? { Authorization: `Bearer ${cleanKey}` } : {}),
      }
    : null;

  function buildAuthHeaders(prefer) {
    if (!configCheck.valid) {
      const err = new Error(configCheck.message);
      err.status = 500;
      throw err;
    }
    return prefer ? { ...baseHeaders, Prefer: prefer } : baseHeaders;
  }

  async function getAuthSecretSeed() {
    if (cachedAuthSecretSeed) return cachedAuthSecretSeed;
    try {
      const rows = await restRequest('/settings?key=eq.auth_secret&select=value&limit=1');
      const existing = Array.isArray(rows) ? rows[0]?.value : '';
      if (typeof existing === 'string' && existing.length >= 32) {
        cachedAuthSecretSeed = existing;
        return existing;
      }
      const generated = crypto.randomBytes(32).toString('hex');
      await restRequest('/settings?on_conflict=key', {
        method: 'POST',
        prefer: 'resolution=ignore-duplicates,return=minimal',
        body: {
          key: 'auth_secret',
          value: generated,
          updated_at: new Date().toISOString(),
        },
      });
      const verifyRows = await restRequest('/settings?key=eq.auth_secret&select=value&limit=1').catch(
        () => null,
      );
      const stored = Array.isArray(verifyRows) ? verifyRows[0]?.value : '';
      cachedAuthSecretSeed = typeof stored === 'string' && stored.length >= 32 ? stored : generated;
      return cachedAuthSecretSeed;
    } catch {
      return '';
    }
  }

  async function restRequest(pathWithQuery, { method = 'GET', body, prefer } = {}) {
    const headers = buildAuthHeaders(prefer);

    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(8500)
        : undefined;

    const response = await fetch(`${restBase}${pathWithQuery}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(signal ? { signal } : {}),
    });

    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (!response.ok) {
      const err = new Error(
        (data && typeof data === 'object' && data.message) ||
          `Erro no Supabase (${response.status}).`,
      );
      err.status = response.status;
      err.pgCode = data && typeof data === 'object' ? data.code : undefined;
      throw err;
    }

    return data;
  }

  async function getRevision() {
    const rows = await restRequest('/settings?key=eq.state_revision&select=value&limit=1');
    if (
      !Array.isArray(rows) ||
      rows.length === 0 ||
      rows[0]?.value === null ||
      rows[0]?.value === undefined ||
      rows[0].value === ''
    ) {
      return null;
    }
    return `db:${rows[0].value}`;
  }

  async function touchRevision() {
    revCounter += 1;
    const nextRev = `${Date.now()}-${revCounter}`;
    try {
      await restRequest('/settings?on_conflict=key', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: {
          key: 'state_revision',
          value: nextRev,
          updated_at: new Date().toISOString(),
        },
      });
      return `db:${nextRev}`;
    } catch {
      return null;
    }
  }

  async function broadcastStateChange(payload = {}) {
    try {
      const headers = buildAuthHeaders();
      await fetch(`${cleanUrl}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(900),
        body: JSON.stringify({
          messages: [
            {
              topic: SUPABASE_REALTIME_TOPIC,
              event: 'state-changed',
              payload,
            },
          ],
        }),
      });
    } catch {
      // Realtime push is best-effort; clients reconcile cleanly via revision polling.
    }
  }

  async function getSettings() {
    const rows = await restRequest(
      '/settings?key=eq.championship_rules&select=value&limit=1',
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ...DEFAULT_SETTINGS };
    }
    const merged = { ...DEFAULT_SETTINGS, ...(rows[0].value || {}) };
    if (merged.championshipName === 'Campeonato de Ping Pong') {
      merged.championshipName = DEFAULT_SETTINGS.championshipName;
    }
    return merged;
  }

  async function updateSettings(patch) {
    const current = await getSettings();
    const checked = validateSettings({ ...current, ...patch });
    if (!checked.valid) {
      return { error: checked.message, status: 400 };
    }

    await restRequest('/settings?on_conflict=key', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: {
        key: 'championship_rules',
        value: checked.settings,
        updated_at: new Date().toISOString(),
      },
    });
    await touchRevision();

    return { settings: checked.settings };
  }

  async function listPlayers() {
    const rows = await restRequest(
      '/players?select=id,name,nickname,color,photo_url,active,created_at&order=id.asc',
    );
    return (rows || []).map(mapPlayerRow);
  }

  async function getPlayerById(id) {
    const rows = await restRequest(
      `/players?id=eq.${Number(id)}&select=id,name,nickname,color,photo_url,active,created_at&limit=1`,
    );
    return rows && rows.length > 0 ? mapPlayerRow(rows[0]) : null;
  }

  async function createPlayer({ name, nickname = '', color, photoUrl = '' }) {
    const cleanName = normalizeName(name);
    if (!cleanName || cleanName.length < 2 || cleanName.length > 50) {
      return { error: 'O nome do jogador deve ter entre 2 e 50 caracteres.', status: 400 };
    }
    const checkedPhoto = sanitizePhotoUrl(photoUrl);
    if (!checkedPhoto.valid) {
      return { error: checkedPhoto.message, status: 400 };
    }
    const cleanNickname = normalizeName(nickname).slice(0, 30);

    const existing = await listPlayers();
    const targetKey = toNameKey(cleanName);
    if (existing.some((p) => toNameKey(p.name) === targetKey)) {
      return { error: `Já existe um jogador chamado "${cleanName}".`, status: 409 };
    }

    const chosenColor = /^#[0-9a-fA-F]{6}$/.test(String(color ?? ''))
      ? color
      : AVATAR_COLORS[existing.length % AVATAR_COLORS.length];

    try {
      const rows = await restRequest('/players', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          name: cleanName,
          nickname: cleanNickname,
          color: chosenColor,
          photo_url: checkedPhoto.photoUrl,
          active: true,
        },
      });
      await touchRevision();
      return { player: mapPlayerRow(rows[0]) };
    } catch (error) {
      if (error.pgCode === '23505') {
        return { error: `Já existe um jogador chamado "${cleanName}".`, status: 409 };
      }
      throw error;
    }
  }

  async function getPhotoHistory() {
    const val = await readSettingsJson('player_photo_history', {});
    return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
  }

  async function recordPlayerPhotoHistory(playerId, photoUrl, addedBy = null) {
    if (!photoUrl) return;
    const map = { ...(await getPhotoHistory()) };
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
    await writeSettingsJson('player_photo_history', map).catch(() => {});
  }

  async function deletePlayerPhoto(playerId, photoId) {
    const [player, history] = await Promise.all([getPlayerById(playerId), getPhotoHistory()]);
    if (!player) {
      return { error: 'Jogador não encontrado.', status: 404 };
    }
    const map = { ...history };
    const key = String(player.id);
    const list = Array.isArray(map[key]) ? [...map[key]] : [];
    let removedPhotoUrl = '';
    const writeOps = [];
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
      writeOps.push(writeSettingsJson('player_photo_history', map));
    }

    let patchedRowPromise = null;
    if ((player.photoUrl || '') === removedPhotoUrl) {
      const nextPhotoUrl = list[0]?.photoUrl || '';
      patchedRowPromise = restRequest(`/players?id=eq.${player.id}`, {
        method: 'PATCH',
        prefer: 'return=representation',
        body: { photo_url: nextPhotoUrl },
      });
      writeOps.push(patchedRowPromise);
    }

    const [patchedRows] = await Promise.all([
      patchedRowPromise ? patchedRowPromise : Promise.resolve(null),
      ...writeOps.filter((op) => op !== patchedRowPromise),
      touchRevision(),
    ]);
    const updatedPlayer =
      Array.isArray(patchedRows) && patchedRows[0] ? mapPlayerRow(patchedRows[0]) : player;
    return { player: updatedPlayer, deletedPhotoId: photoId };
  }

  async function updatePlayer(id, patch) {
    const existing = await listPlayers();
    const player = existing.find((p) => p.id === Number(id));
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
    const nextActive = patch.active !== undefined ? Boolean(patch.active) : player.active;

    try {
      const rows = await restRequest(`/players?id=eq.${player.id}`, {
        method: 'PATCH',
        prefer: 'return=representation',
        body: {
          name: nextName,
          nickname: nextNickname,
          color: nextColor,
          photo_url: nextPhotoUrl,
          active: nextActive,
        },
      });
      await Promise.all([
        patch.photoUrl !== undefined && nextPhotoUrl
          ? recordPlayerPhotoHistory(player.id, nextPhotoUrl, patch.addedBy || null)
          : null,
        touchRevision(),
      ]);
      return { player: mapPlayerRow(rows[0]) };
    } catch (error) {
      if (error.pgCode === '23505') {
        return { error: `Já existe outro jogador chamado "${nextName}".`, status: 409 };
      }
      throw error;
    }
  }

  async function getMatchAttributionMap() {
    try {
      const rows = await restRequest('/settings?key=eq.match_attribution&select=value&limit=1');
      if (Array.isArray(rows) && rows[0]?.value && typeof rows[0].value === 'object') {
        return rows[0].value;
      }
    } catch {
      // Optional metadata; ignore gracefully on mocks or legacy rows.
    }
    return {};
  }

  async function saveMatchAttributionMap(map) {
    try {
      await restRequest('/settings?on_conflict=key', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: {
          key: 'match_attribution',
          value: map,
          updated_at: new Date().toISOString(),
        },
      });
    } catch {
      // Non-fatal metadata write.
    }
  }

  async function deletePlayer(id) {
    const numericId = Number(id);
    const [player, related] = await Promise.all([
      getPlayerById(id),
      Number.isFinite(numericId)
        ? restRequest(
            `/matches?or=(player1_id.eq.${numericId},player2_id.eq.${numericId})&select=id`,
          )
        : Promise.resolve([]),
    ]);
    if (!player) {
      return { error: 'Jogador não encontrado.', status: 404 };
    }

    const removedMatches = Array.isArray(related) ? related.length : 0;

    const [, attrMap] = await Promise.all([
      restRequest(`/players?id=eq.${player.id}`, {
        method: 'DELETE',
        prefer: 'return=representation',
      }),
      removedMatches > 0 ? getMatchAttributionMap() : Promise.resolve(null),
    ]);

    let saveAttrPromise = null;
    if (removedMatches > 0 && attrMap) {
      let changed = false;
      for (const rel of related) {
        if (attrMap[String(rel.id)]) {
          delete attrMap[String(rel.id)];
          changed = true;
        }
      }
      if (changed) saveAttrPromise = saveMatchAttributionMap(attrMap);
    }

    await Promise.all([saveAttrPromise, touchRevision()]);

    return { deleted: player, removedMatches };
  }

  async function listMatches() {
    const [rows, attrMap] = await Promise.all([
      restRequest(
        '/matches?select=id,player1_id,player2_id,score1,score2,notes,played_at,created_at&order=played_at.desc,id.desc',
      ),
      getMatchAttributionMap(),
    ]);
    return (rows || []).map((row) => mapMatchRow(row, attrMap));
  }

  async function getMatchById(id) {
    const [rows, attrMap] = await Promise.all([
      restRequest(
        `/matches?id=eq.${Number(id)}&select=id,player1_id,player2_id,score1,score2,notes,played_at,created_at&limit=1`,
      ),
      getMatchAttributionMap(),
    ]);
    return rows && rows.length > 0 ? mapMatchRow(rows[0], attrMap) : null;
  }

  async function createMatch({
    player1Id,
    player2Id,
    score1,
    score2,
    notes = '',
    playedAt,
    addedBy = null,
  }) {
    const [settings, players, existingAttrMap] = await Promise.all([
      getSettings(),
      listPlayers(),
      addedBy?.name ? getMatchAttributionMap() : Promise.resolve(null),
    ]);
    const validation = validateMatchInput({ player1Id, player2Id, score1, score2, settings });
    if (!validation.valid) {
      return { error: validation.message, code: validation.code, status: 400 };
    }

    const id1 = Number(player1Id);
    const id2 = Number(player2Id);
    const p1 = players.find((p) => p.id === id1);
    const p2 = players.find((p) => p.id === id2);
    if (!p1 || !p2) {
      return { error: 'Um ou ambos os jogadores não foram encontrados.', status: 404 };
    }

    const normalizedPlayedAt = normalizePlayedAt(playedAt);
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }

    const rows = await restRequest('/matches', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        player1_id: p1.id,
        player2_id: p2.id,
        score1: validation.score1,
        score2: validation.score2,
        notes: String(notes ?? '').trim().slice(0, 120),
        played_at: normalizedPlayedAt,
      },
    });
    const inserted = rows[0];

    let attrMap = null;
    if (addedBy?.name && existingAttrMap) {
      attrMap = {
        ...existingAttrMap,
        [String(inserted.id)]: {
          userId: addedBy.userId ?? null,
          name: normalizeName(addedBy.name),
        },
      };
    }

    await Promise.all([
      attrMap ? saveMatchAttributionMap(attrMap) : null,
      resolveOpenChallengesForMatch(p1.id, p2.id, Number(inserted.id)).catch(() => {}),
      touchRevision(),
    ]);

    return { match: mapMatchRow(inserted, attrMap) };
  }

  async function updateMatch(id, patch) {
    const [matchRows, attrMap, settings, players] = await Promise.all([
      restRequest(
        `/matches?id=eq.${Number(id)}&select=id,player1_id,player2_id,score1,score2,notes,played_at,created_at&limit=1`,
      ),
      getMatchAttributionMap(),
      getSettings(),
      listPlayers(),
    ]);
    const current = matchRows && matchRows.length > 0 ? mapMatchRow(matchRows[0], attrMap) : null;
    if (!current) {
      return { error: 'Partida não encontrada.', status: 404 };
    }

    const nextPlayer1Id = patch.player1Id ?? current.player1Id;
    const nextPlayer2Id = patch.player2Id ?? current.player2Id;
    const nextScore1 = patch.score1 ?? current.score1;
    const nextScore2 = patch.score2 ?? current.score2;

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

    const id1 = Number(nextPlayer1Id);
    const id2 = Number(nextPlayer2Id);
    const p1 = players.find((p) => p.id === id1);
    const p2 = players.find((p) => p.id === id2);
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

    const rows = await restRequest(`/matches?id=eq.${current.id}`, {
      method: 'PATCH',
      prefer: 'return=representation',
      body: {
        player1_id: p1.id,
        player2_id: p2.id,
        score1: validation.score1,
        score2: validation.score2,
        notes: nextNotes,
        played_at: normalizedPlayedAt,
      },
    });
    await touchRevision();

    return { match: mapMatchRow(rows[0], attrMap) };
  }

  async function deleteMatch(id) {
    const [matchRows, attrMap] = await Promise.all([
      restRequest(
        `/matches?id=eq.${Number(id)}&select=id,player1_id,player2_id,score1,score2,notes,played_at,created_at&limit=1`,
      ),
      getMatchAttributionMap(),
    ]);
    const current = matchRows && matchRows.length > 0 ? mapMatchRow(matchRows[0], attrMap) : null;
    if (!current) {
      return { error: 'Partida não encontrada.', status: 404 };
    }

    let saveAttrPromise = null;
    if (attrMap[String(current.id)]) {
      const nextAttr = { ...attrMap };
      delete nextAttr[String(current.id)];
      saveAttrPromise = saveMatchAttributionMap(nextAttr);
    }

    await Promise.all([
      restRequest(`/matches?id=eq.${current.id}`, {
        method: 'DELETE',
        prefer: 'return=representation',
      }),
      saveAttrPromise,
      touchRevision(),
    ]);

    return { deleted: current };
  }

  async function resetMatches() {
    const deletedRows = await restRequest('/matches?id=gt.0', {
      method: 'DELETE',
      prefer: 'return=representation',
    });
    await Promise.all([saveMatchAttributionMap({}), touchRevision()]);
    return { removedCount: Array.isArray(deletedRows) ? deletedRows.length : 0 };
  }

  function isMissingRelationError(error) {
    return (
      error?.status === 404 ||
      error?.pgCode === 'PGRST205' ||
      error?.pgCode === '42P01' ||
      /Could not find the table|relation .* does not exist/i.test(error?.message || '')
    );
  }

  async function readSettingsJson(key, fallback = []) {
    try {
      const rows = await restRequest(`/settings?key=eq.${encodeURIComponent(key)}&select=value&limit=1`);
      if (Array.isArray(rows) && rows[0]?.value !== undefined && rows[0]?.value !== null) {
        return rows[0].value;
      }
    } catch {
      // Ignore
    }
    return fallback;
  }

  async function writeSettingsJson(key, value) {
    await restRequest('/settings?on_conflict=key', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: {
        key,
        value,
        updated_at: new Date().toISOString(),
      },
    });
  }

  async function listDoublesMatches() {
    try {
      const [rows, attrMap] = await Promise.all([
        restRequest(
          '/doubles_matches?select=id,team1_player1_id,team1_player2_id,team2_player1_id,team2_player2_id,score1,score2,notes,played_at,created_at&order=played_at.desc,id.desc',
        ),
        readSettingsJson('doubles_attribution', {}),
      ]);
      return (rows || []).map((r) => mapDoublesMatchRow(r, attrMap));
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('doubles_matches_store', []);
      return Array.isArray(list) ? list : [];
    }
  }

  async function getTeamNames() {
    const val = await readSettingsJson('doubles_team_names', {});
    return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
  }

  async function applyTeamNamesUpdate(t1p1, t1p2, t2p1, t2p2, team1Name, team2Name) {
    if (team1Name === undefined && team2Name === undefined) return;
    const map = { ...(await getTeamNames()) };
    const k1 = getTeamKey(t1p1, t1p2);
    const k2 = getTeamKey(t2p1, t2p2);
    if (team1Name !== undefined) {
      const c1 = sanitizeTeamName(team1Name);
      if (c1) map[k1] = c1;
      else delete map[k1];
    }
    if (team2Name !== undefined) {
      const c2 = sanitizeTeamName(team2Name);
      if (c2) map[k2] = c2;
      else delete map[k2];
    }
    await writeSettingsJson('doubles_team_names', map).catch(() => {});
  }

  async function createDoublesMatch({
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
    const [settings, players, existingAttrMap] = await Promise.all([
      getSettings(),
      listPlayers(),
      addedBy?.name ? readSettingsJson('doubles_attribution', {}) : Promise.resolve(null),
    ]);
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

    const ids = [team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id].map(Number);
    const playerIdSet = new Set(players.map((p) => p.id));
    if (ids.some((pid) => !playerIdSet.has(pid))) {
      return { error: 'Um ou mais jogadores selecionados não foram encontrados.', status: 404 };
    }

    const normalizedPlayedAt = normalizePlayedAt(playedAt);
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }

    const cleanNotes = String(notes ?? '').trim().slice(0, 120);

    try {
      const rows = await restRequest('/doubles_matches', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          team1_player1_id: ids[0],
          team1_player2_id: ids[1],
          team2_player1_id: ids[2],
          team2_player2_id: ids[3],
          score1: validation.score1,
          score2: validation.score2,
          notes: cleanNotes,
          played_at: normalizedPlayedAt,
        },
      });
      const inserted = rows[0];
      let attrMap = null;
      if (addedBy?.name && existingAttrMap) {
        attrMap = {
          ...existingAttrMap,
          [String(inserted.id)]: {
            userId: addedBy.userId ?? null,
            name: normalizeName(addedBy.name),
          },
        };
      }
      await Promise.all([
        attrMap ? writeSettingsJson('doubles_attribution', attrMap).catch(() => {}) : null,
        applyTeamNamesUpdate(ids[0], ids[1], ids[2], ids[3], team1Name, team2Name),
        touchRevision(),
      ]);
      return { doublesMatch: mapDoublesMatchRow(inserted, attrMap) };
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('doubles_matches_store', []);
      const arr = Array.isArray(list) ? list : [];
      const nextId = arr.reduce((acc, m) => Math.max(acc, Number(m.id) || 0), 0) + 1;
      const item = {
        id: nextId,
        team1Player1Id: ids[0],
        team1Player2Id: ids[1],
        team2Player1Id: ids[2],
        team2Player2Id: ids[3],
        score1: validation.score1,
        score2: validation.score2,
        notes: cleanNotes,
        playedAt: normalizedPlayedAt,
        createdAt: new Date().toISOString(),
        addedByUserId: addedBy?.userId ?? null,
        addedByName: addedBy?.name ? normalizeName(addedBy.name) : '',
      };
      arr.unshift(item);
      await Promise.all([
        writeSettingsJson('doubles_matches_store', arr),
        applyTeamNamesUpdate(ids[0], ids[1], ids[2], ids[3], team1Name, team2Name),
        touchRevision(),
      ]);
      return { doublesMatch: item };
    }
  }

  async function updateDoublesMatch(id, patch) {
    const [all, settings, players] = await Promise.all([
      listDoublesMatches(),
      getSettings(),
      listPlayers(),
    ]);
    const current = all.find((m) => m.id === Number(id));
    if (!current) {
      return { error: 'Partida de duplas não encontrada.', status: 404 };
    }

    const nextT1P1 = patch.team1Player1Id ?? current.team1Player1Id;
    const nextT1P2 = patch.team1Player2Id ?? current.team1Player2Id;
    const nextT2P1 = patch.team2Player1Id ?? current.team2Player1Id;
    const nextT2P2 = patch.team2Player2Id ?? current.team2Player2Id;
    const nextScore1 = patch.score1 ?? current.score1;
    const nextScore2 = patch.score2 ?? current.score2;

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

    const ids = [nextT1P1, nextT1P2, nextT2P1, nextT2P2].map(Number);
    const playerIdSet = new Set(players.map((p) => p.id));
    if (ids.some((pid) => !playerIdSet.has(pid))) {
      return { error: 'Um ou mais jogadores selecionados não foram encontrados.', status: 404 };
    }

    const normalizedPlayedAt =
      patch.playedAt !== undefined ? normalizePlayedAt(patch.playedAt) : current.playedAt;
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }

    const nextNotes =
      patch.notes !== undefined ? String(patch.notes ?? '').trim().slice(0, 120) : current.notes;

    try {
      const [rows, attrMap] = await Promise.all([
        restRequest(`/doubles_matches?id=eq.${current.id}`, {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            team1_player1_id: ids[0],
            team1_player2_id: ids[1],
            team2_player1_id: ids[2],
            team2_player2_id: ids[3],
            score1: validation.score1,
            score2: validation.score2,
            notes: nextNotes,
            played_at: normalizedPlayedAt,
          },
        }),
        readSettingsJson('doubles_attribution', {}),
      ]);
      await Promise.all([
        applyTeamNamesUpdate(ids[0], ids[1], ids[2], ids[3], patch.team1Name, patch.team2Name),
        touchRevision(),
      ]);
      return { doublesMatch: mapDoublesMatchRow(rows[0], attrMap) };
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('doubles_matches_store', []);
      const arr = Array.isArray(list) ? list : [];
      const idx = arr.findIndex((m) => Number(m.id) === current.id);
      if (idx === -1) return { error: 'Partida de duplas não encontrada.', status: 404 };
      arr[idx] = {
        ...arr[idx],
        team1Player1Id: ids[0],
        team1Player2Id: ids[1],
        team2Player1Id: ids[2],
        team2Player2Id: ids[3],
        score1: validation.score1,
        score2: validation.score2,
        notes: nextNotes,
        playedAt: normalizedPlayedAt,
      };
      await Promise.all([
        writeSettingsJson('doubles_matches_store', arr),
        applyTeamNamesUpdate(ids[0], ids[1], ids[2], ids[3], patch.team1Name, patch.team2Name),
        touchRevision(),
      ]);
      return { doublesMatch: arr[idx] };
    }
  }

  async function deleteDoublesMatch(id) {
    const all = await listDoublesMatches();
    const current = all.find((m) => m.id === Number(id));
    if (!current) {
      return { error: 'Partida de duplas não encontrada.', status: 404 };
    }
    try {
      await restRequest(`/doubles_matches?id=eq.${current.id}`, {
        method: 'DELETE',
        prefer: 'return=representation',
      });
      await touchRevision();
      return { deleted: current };
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('doubles_matches_store', []);
      const arr = (Array.isArray(list) ? list : []).filter((m) => Number(m.id) !== current.id);
      await Promise.all([writeSettingsJson('doubles_matches_store', arr), touchRevision()]);
      return { deleted: current };
    }
  }

  async function resetDoublesMatches() {
    try {
      const deletedRows = await restRequest('/doubles_matches?id=gt.0', {
        method: 'DELETE',
        prefer: 'return=representation',
      });
      await Promise.all([
        writeSettingsJson('doubles_attribution', {}).catch(() => {}),
        touchRevision(),
      ]);
      return { removedCount: Array.isArray(deletedRows) ? deletedRows.length : 0 };
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('doubles_matches_store', []);
      const count = Array.isArray(list) ? list.length : 0;
      await Promise.all([writeSettingsJson('doubles_matches_store', []), touchRevision()]);
      return { removedCount: count };
    }
  }

  async function listChallenges() {
    const [betsMap, respMap] = await Promise.all([
      readSettingsJson('challenge_bets', {}),
      readSettingsJson('challenge_responses', {}),
    ]);
    try {
      const [rows, attrMap] = await Promise.all([
        restRequest(
          '/challenges?select=id,challenger_id,challenged_id,message,status,match_id,created_at,resolved_at&order=created_at.desc,id.desc',
        ),
        readSettingsJson('challenges_attribution', {}),
      ]);
      return (rows || []).map((r) => ({
        ...mapChallengeRow(r, attrMap, respMap),
        bets: betsMap?.[String(r.id)] || {},
      }));
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('challenges_store', []);
      return (Array.isArray(list) ? list : []).map((c) => {
        const resp = respMap?.[String(c.id)] || null;
        return {
          acceptanceStatus: 'pending',
          acceptedAt: null,
          ...c,
          ...(resp || {}),
          bets: betsMap?.[String(c.id)] || c.bets || {},
        };
      });
    }
  }

  async function resolveOpenChallengesForMatch(p1Id, p2Id, matchId) {
    const now = new Date().toISOString();
    const respMapPromise = readSettingsJson('challenge_responses', {});
    let respMap = {};
    try {
      const [loadedRespMap, openRows] = await Promise.all([
        respMapPromise,
        restRequest(
          `/challenges?status=eq.open&or=(and(challenger_id.eq.${p1Id},challenged_id.eq.${p2Id}),and(challenger_id.eq.${p2Id},challenged_id.eq.${p1Id}))&select=id`,
        ),
      ]);
      respMap = loadedRespMap;
      if (Array.isArray(openRows) && openRows.length > 0) {
        const acceptedRows = openRows.filter(
          (row) => respMap?.[String(row.id)]?.acceptanceStatus === 'accepted',
        );
        if (acceptedRows.length > 0) {
          await Promise.all(
            acceptedRows.map((row) =>
              restRequest(`/challenges?id=eq.${row.id}`, {
                method: 'PATCH',
                body: { status: 'completed', match_id: matchId, resolved_at: now },
              }),
            ),
          );
        }
      }
    } catch (error) {
      if (!isMissingRelationError(error)) return;
      respMap = await respMapPromise;
      const list = await readSettingsJson('challenges_store', []);
      if (!Array.isArray(list) || list.length === 0) return;
      let changed = false;
      for (const c of list) {
        const isAccepted =
          c.acceptanceStatus === 'accepted' ||
          respMap?.[String(c.id)]?.acceptanceStatus === 'accepted';
        if (
          c.status === 'open' &&
          isAccepted &&
          ((c.challengerId === p1Id && c.challengedId === p2Id) ||
            (c.challengerId === p2Id && c.challengedId === p1Id))
        ) {
          c.status = 'completed';
          c.acceptanceStatus = 'accepted';
          c.matchId = matchId;
          c.resolvedAt = now;
          changed = true;
        }
      }
      if (changed) await writeSettingsJson('challenges_store', list);
    }
  }

  async function createChallenge({ challengerId, challengedId, message = '', addedBy = null }) {
    const validation = validateChallengeInput({ challengerId, challengedId, message });
    if (!validation.valid) {
      return { error: validation.message, status: 400 };
    }
    const [players, existing, existingAttrMap] = await Promise.all([
      listPlayers(),
      listChallenges(),
      addedBy?.name ? readSettingsJson('challenges_attribution', {}) : Promise.resolve(null),
    ]);
    const p1 = players.find((p) => p.id === validation.challengerId);
    const p2 = players.find((p) => p.id === validation.challengedId);
    if (!p1 || !p2) {
      return { error: 'Jogador não encontrado para o desafio.', status: 404 };
    }

    const openMatch = existing.find(
      (c) =>
        c.status === 'open' &&
        ((c.challengerId === p1.id && c.challengedId === p2.id) ||
          (c.challengerId === p2.id && c.challengedId === p1.id)),
    );
    if (openMatch) {
      return {
        error: `Já existe um desafio aberto entre ${p1.name} e ${p2.name}!`,
        status: 409,
      };
    }

    try {
      const rows = await restRequest('/challenges', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          challenger_id: p1.id,
          challenged_id: p2.id,
          message: validation.message,
          status: 'open',
        },
      });
      const inserted = rows[0];
      let attrMap = null;
      if (addedBy?.name && existingAttrMap) {
        attrMap = {
          ...existingAttrMap,
          [String(inserted.id)]: {
            userId: addedBy.userId ?? null,
            name: normalizeName(addedBy.name),
          },
        };
      }
      await Promise.all([
        attrMap ? writeSettingsJson('challenges_attribution', attrMap).catch(() => {}) : null,
        touchRevision(),
      ]);
      return { challenge: mapChallengeRow(inserted, attrMap) };
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('challenges_store', []);
      const arr = Array.isArray(list) ? list : [];
      const nextId = arr.reduce((acc, c) => Math.max(acc, Number(c.id) || 0), 0) + 1;
      const item = {
        id: nextId,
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
        createdByName: addedBy?.name ? normalizeName(addedBy.name) : '',
        respondedByUserId: null,
        respondedByName: '',
      };
      arr.unshift(item);
      await Promise.all([writeSettingsJson('challenges_store', arr), touchRevision()]);
      return { challenge: item };
    }
  }

  async function persistChallengeResponse(
    challengeId,
    entry,
    patchBody,
    { fallbackPatchBody = null } = {},
  ) {
    const respMap = await readSettingsJson('challenge_responses', {});
    const safeMap =
      respMap && typeof respMap === 'object' && !Array.isArray(respMap) ? { ...respMap } : {};
    safeMap[String(challengeId)] = entry;

    async function patchChallengeRow() {
      try {
        await restRequest(`/challenges?id=eq.${challengeId}`, {
          method: 'PATCH',
          body: patchBody,
        });
      } catch (error) {
        if (isMissingRelationError(error)) {
          const list = await readSettingsJson('challenges_store', []);
          const arr = Array.isArray(list) ? list : [];
          const idx = arr.findIndex((c) => Number(c.id) === challengeId);
          if (idx !== -1) {
            Object.assign(arr[idx], entry);
            await writeSettingsJson('challenges_store', arr);
          }
        } else if (fallbackPatchBody) {
          await restRequest(`/challenges?id=eq.${challengeId}`, {
            method: 'PATCH',
            body: fallbackPatchBody,
          }).catch(() => {});
        }
      }
    }

    await Promise.all([
      writeSettingsJson('challenge_responses', safeMap),
      patchChallengeRow(),
    ]);
    await touchRevision();
  }

  async function acceptChallenge(id, respondedBy = null) {
    const all = await listChallenges();
    const current = all.find((c) => c.id === Number(id));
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
    const entry = {
      acceptanceStatus: 'accepted',
      acceptedAt: now,
      respondedByUserId: respondedBy?.userId ?? null,
      respondedByName: respondedBy?.name ? normalizeName(respondedBy.name) : '',
    };
    await persistChallengeResponse(current.id, entry, {
      acceptance_status: 'accepted',
      accepted_at: now,
    });
    return { challenge: { ...current, ...entry } };
  }

  async function declineChallenge(id, respondedBy = null) {
    const all = await listChallenges();
    const current = all.find((c) => c.id === Number(id));
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    if (current.status !== 'open') {
      return { error: 'Este desafio já foi encerrado.', status: 400 };
    }
    if (current.acceptanceStatus === 'accepted') {
      return {
        error: 'Desafio já foi aceito — use Cancelar se a partida não for ocorrer.',
        status: 400,
      };
    }
    const now = new Date().toISOString();
    const entry = {
      status: 'declined',
      acceptanceStatus: 'declined',
      resolvedAt: now,
      respondedByUserId: respondedBy?.userId ?? null,
      respondedByName: respondedBy?.name ? normalizeName(respondedBy.name) : '',
    };
    await persistChallengeResponse(
      current.id,
      entry,
      { status: 'declined', resolved_at: now },
      { fallbackPatchBody: { status: 'cancelled', resolved_at: now } },
    );
    return { challenge: { ...current, ...entry } };
  }

  async function cancelChallenge(id) {
    const all = await listChallenges();
    const current = all.find((c) => c.id === Number(id));
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    if (current.status !== 'open') {
      return { error: 'Este desafio já foi encerrado.', status: 400 };
    }
    const now = new Date().toISOString();
    try {
      const [rows, attrMap] = await Promise.all([
        restRequest(`/challenges?id=eq.${current.id}`, {
          method: 'PATCH',
          prefer: 'return=representation',
          body: { status: 'cancelled', resolved_at: now },
        }),
        readSettingsJson('challenges_attribution', {}),
      ]);
      await touchRevision();
      return { challenge: mapChallengeRow(rows[0], attrMap) };
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('challenges_store', []);
      const arr = Array.isArray(list) ? list : [];
      const idx = arr.findIndex((c) => Number(c.id) === current.id);
      if (idx === -1) return { error: 'Desafio não encontrado.', status: 404 };
      arr[idx].status = 'cancelled';
      arr[idx].resolvedAt = now;
      await Promise.all([writeSettingsJson('challenges_store', arr), touchRevision()]);
      return { challenge: arr[idx] };
    }
  }

  async function deleteChallenge(id) {
    const [all, betsMap] = await Promise.all([
      listChallenges(),
      readSettingsJson('challenge_bets', {}),
    ]);
    const current = all.find((c) => c.id === Number(id));
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    let saveBetsPromise = null;
    if (betsMap && typeof betsMap === 'object' && betsMap[String(current.id)]) {
      const nextBets = { ...betsMap };
      delete nextBets[String(current.id)];
      saveBetsPromise = writeSettingsJson('challenge_bets', nextBets).catch(() => {});
    }
    try {
      await Promise.all([
        restRequest(`/challenges?id=eq.${current.id}`, {
          method: 'DELETE',
          prefer: 'return=representation',
        }),
        saveBetsPromise,
      ]);
      await touchRevision();
      return { deleted: current };
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const list = await readSettingsJson('challenges_store', []);
      const arr = (Array.isArray(list) ? list : []).filter((c) => Number(c.id) !== current.id);
      await Promise.all([writeSettingsJson('challenges_store', arr), saveBetsPromise]);
      await touchRevision();
      return { deleted: current };
    }
  }

  async function betOnChallenge(id, { winnerId, voter }) {
    const [all, betsMap] = await Promise.all([
      listChallenges(),
      readSettingsJson('challenge_bets', {}),
    ]);
    const current = all.find((c) => c.id === Number(id));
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

    const safeMap = betsMap && typeof betsMap === 'object' && !Array.isArray(betsMap) ? { ...betsMap } : {};
    const key = String(current.id);
    const currentBets = safeMap[key] && typeof safeMap[key] === 'object' ? { ...safeMap[key] } : {};
    currentBets[voterKey] = {
      playerId: targetWinnerId,
      voterName: normalizeName(voter?.name || 'Jogador'),
      votedAt: new Date().toISOString(),
    };
    safeMap[key] = currentBets;
    await Promise.all([writeSettingsJson('challenge_bets', safeMap), touchRevision()]);
    return { challenge: { ...current, bets: currentBets } };
  }

  async function importSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.players) || !Array.isArray(snapshot.matches)) {
      return { error: 'Arquivo de backup inválido.', status: 400 };
    }

    const checkedSettings = validateSettings(snapshot.settings || DEFAULT_SETTINGS);
    if (!checkedSettings.valid) {
      return { error: checkedSettings.message, status: 400 };
    }

    const seenNames = new Set();
    const idMap = new Map();
    const playersToInsert = [];

    snapshot.players.forEach((p, idx) => {
      const cleanName = normalizeName(p?.name);
      const key = toNameKey(cleanName);
      if (cleanName.length < 2 || seenNames.has(key)) return;
      seenNames.add(key);

      const oldId = Number(p.id);
      const color = /^#[0-9a-fA-F]{6}$/.test(String(p.color ?? ''))
        ? p.color
        : AVATAR_COLORS[playersToInsert.length % AVATAR_COLORS.length];

      const checkedPhoto = sanitizePhotoUrl(p.photoUrl || '');
      playersToInsert.push({
        oldId: Number.isInteger(oldId) && oldId > 0 ? oldId : idx + 1,
        row: {
          name: cleanName,
          nickname: normalizeName(p.nickname || '').slice(0, 30),
          color,
          photo_url: checkedPhoto.valid ? checkedPhoto.photoUrl : '',
          active: p.active !== false,
          created_at: p.createdAt || new Date().toISOString(),
        },
      });
    });

    if (playersToInsert.length === 0) {
      return { error: 'O backup precisa conter pelo menos 1 jogador válido.', status: 400 };
    }

    // Clear existing matches and players only after validating replacement rows
    await restRequest('/matches?id=gt.0', { method: 'DELETE' });
    await restRequest('/players?id=gt.0', { method: 'DELETE' });

    const insertedPlayers = await restRequest('/players', {
      method: 'POST',
      prefer: 'return=representation',
      body: playersToInsert.map((item) => item.row),
    });
    insertedPlayers.forEach((row, index) => {
      idMap.set(playersToInsert[index].oldId, Number(row.id));
    });
    const importedPlayers = insertedPlayers.length;

    const preparedMatches = [];
    for (const m of snapshot.matches) {
      const mappedP1 = idMap.get(Number(m?.player1Id));
      const mappedP2 = idMap.get(Number(m?.player2Id));
      const s1 = Number(m?.score1);
      const s2 = Number(m?.score2);
      if (!mappedP1 || !mappedP2 || mappedP1 === mappedP2) continue;
      if (!Number.isInteger(s1) || !Number.isInteger(s2) || s1 < 0 || s2 < 0 || s1 === s2) continue;

      preparedMatches.push({
        addedByUserId: m.addedByUserId != null ? String(m.addedByUserId) : null,
        addedByName: normalizeName(m.addedByName || ''),
        row: {
          player1_id: mappedP1,
          player2_id: mappedP2,
          score1: s1,
          score2: s2,
          notes: String(m.notes ?? '').trim().slice(0, 120),
          played_at: normalizePlayedAt(m.playedAt) || new Date().toISOString(),
          created_at: m.createdAt || new Date().toISOString(),
        },
      });
    }

    let importedMatches = 0;
    const nextAttributionMap = {};
    if (preparedMatches.length > 0) {
      const insertedMatches = await restRequest('/matches', {
        method: 'POST',
        prefer: 'return=representation',
        body: preparedMatches.map((item) => item.row),
      });
      insertedMatches.forEach((row, index) => {
        const meta = preparedMatches[index];
        if (meta?.addedByName) {
          nextAttributionMap[String(row.id)] = {
            userId: meta.addedByUserId ?? null,
            name: meta.addedByName,
          };
        }
      });
      importedMatches = insertedMatches.length;
    }

    await saveMatchAttributionMap(nextAttributionMap);
    await updateSettings(checkedSettings.settings);

    return { importedPlayers, importedMatches };
  }

  async function getClaimedPlayerIds() {
    const [linksMap, legacyRows] = await Promise.all([
      readSettingsJson('auth_player_links', {}),
      restRequest('/settings?key=like.auth_user%3A*&select=value').catch(() => []),
    ]);
    const claimed = new Set();
    if (linksMap && typeof linksMap === 'object' && !Array.isArray(linksMap)) {
      for (const pid of Object.keys(linksMap)) {
        const num = Number(pid);
        if (Number.isFinite(num) && num > 0) claimed.add(num);
      }
    }
    if (Array.isArray(legacyRows)) {
      for (const row of legacyRows) {
        const val = row?.value;
        if (val && typeof val === 'object') {
          const num = Number(val.linkedPlayerId);
          if (Number.isFinite(num) && num > 0) claimed.add(num);
        }
      }
    }
    return [...claimed];
  }

  async function getUserByEmail(email) {
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    if (!cleanEmail) return null;
    const rows = await restRequest(
      `/settings?key=eq.${encodeURIComponent(`auth_user:${cleanEmail}`)}&select=value&limit=1`,
    );
    return Array.isArray(rows) && rows[0]?.value ? rows[0].value : null;
  }

  async function upsertUser(userData, prevEmail = null) {
    const cleanEmail = String(userData.email || '').trim().toLowerCase();
    const prevEmailClean = prevEmail ? String(prevEmail).trim().toLowerCase() : '';
    const now = new Date().toISOString();
    const nextUser = {
      id: userData.id || `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: normalizeName(userData.name),
      email: cleanEmail,
      passwordHash: userData.passwordHash || '',
      linkedPlayerId: userData.linkedPlayerId ?? null,
      photoUrl: userData.photoUrl || '',
      createdAt: userData.createdAt || now,
      updatedAt: now,
    };

    const [linksMap] = await Promise.all([
      readSettingsJson('auth_player_links', {}),
      restRequest('/settings?on_conflict=key', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: {
          key: `auth_user:${cleanEmail}`,
          value: nextUser,
          updated_at: now,
        },
      }),
    ]);

    const nextLinks =
      linksMap && typeof linksMap === 'object' && !Array.isArray(linksMap) ? { ...linksMap } : {};
    let linksChanged = false;
    for (const [pid, info] of Object.entries(nextLinks)) {
      const ownedByUser =
        String(info?.userId) === String(nextUser.id) ||
        info?.email === cleanEmail ||
        (prevEmailClean && info?.email === prevEmailClean);
      if (ownedByUser && Number(pid) !== Number(nextUser.linkedPlayerId || 0)) {
        delete nextLinks[pid];
        linksChanged = true;
      }
    }
    if (nextUser.linkedPlayerId) {
      const pidKey = String(nextUser.linkedPlayerId);
      const cur = nextLinks[pidKey];
      if (!cur || String(cur.userId) !== String(nextUser.id) || cur.email !== cleanEmail) {
        nextLinks[pidKey] = { userId: nextUser.id, email: cleanEmail };
        linksChanged = true;
      }
    }

    await Promise.all([
      linksChanged ? writeSettingsJson('auth_player_links', nextLinks).catch(() => {}) : null,
      prevEmailClean && prevEmailClean !== cleanEmail
        ? restRequest(`/settings?key=eq.${encodeURIComponent(`auth_user:${prevEmailClean}`)}`, {
            method: 'DELETE',
          }).catch(() => {})
        : null,
    ]);

    return nextUser;
  }

  return {
    storageMode: 'supabase',
    getRevision,
    getAuthSecretSeed,
    broadcastStateChange,
    getSettings,
    updateSettings,
    listPlayers,
    getPlayerById,
    createPlayer,
    updatePlayer,
    deletePlayer,
    getPhotoHistory,
    deletePlayerPhoto,
    listMatches,
    getMatchById,
    createMatch,
    updateMatch,
    deleteMatch,
    resetMatches,
    listDoublesMatches,
    createDoublesMatch,
    updateDoublesMatch,
    deleteDoublesMatch,
    resetDoublesMatches,
    getTeamNames,
    listChallenges,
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
  };
}
