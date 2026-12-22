import crypto from 'node:crypto';
import {
  AVATAR_COLORS,
  DEFAULT_REOPEN_AT_ISO,
  DEFAULT_SEASON_CONFIG,
  DEFAULT_SETTINGS,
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
  let lastRevision = '';
  let cachedAuthSecretSeed = '';
  const USER_CACHE_TTL_MS = 60000;
  const READ_CACHE_TTL_MS = 20000;
  const userCacheByEmail = new Map();
  let settingsCache = null;
  let playersCache = null;
  let seasonCache = null;
  let rolloverPromise = null;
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

  async function preloadAuthContext(candidateEmail = '') {
    const cleanEmail = String(candidateEmail ?? '').trim().toLowerCase();
    const cachedUserEntry = cleanEmail ? userCacheByEmail.get(cleanEmail) : null;
    const hasCachedUser = Boolean(cachedUserEntry && cachedUserEntry.expiresAt > Date.now());
    const needSecret = !cachedAuthSecretSeed;
    const needUser = Boolean(cleanEmail && !hasCachedUser);
    const needSeason = !getCachedSeason();
    if (!needSecret && !needUser) return;

    const keys = [];
    if (needSecret) keys.push('auth_secret');
    if (needUser) keys.push(`auth_user:${cleanEmail}`);
    if (needSeason) keys.push('season_config');
    const map = await readSettingsMap(keys);

    if (typeof map.auth_secret === 'string' && map.auth_secret.length >= 32) {
      cachedAuthSecretSeed = map.auth_secret;
    }
    if (needSeason && map.season_config !== undefined) {
      setCachedSeason(map.season_config);
    } else if (needSeason && (needSecret || needUser)) {
      setCachedSeason(DEFAULT_SEASON_CONFIG);
    }
    if (needUser && map[`auth_user:${cleanEmail}`]) {
      if (userCacheByEmail.size >= 200) userCacheByEmail.clear();
      userCacheByEmail.set(cleanEmail, {
        user: map[`auth_user:${cleanEmail}`],
        expiresAt: Date.now() + USER_CACHE_TTL_MS,
      });
    }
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

  function formatDbRevision(raw) {
    return raw !== null && raw !== undefined && raw !== '' ? `db:${raw}` : null;
  }

  function getLastKnownRevision() {
    return lastRevision || null;
  }

  function normalizeObjectMap(val) {
    return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
  }

  function normalizeSettingsValue(raw) {
    if (!raw || typeof raw !== 'object') {
      return { ...DEFAULT_SETTINGS };
    }
    const merged = { ...DEFAULT_SETTINGS, ...raw };
    if (merged.championshipName === 'Campeonato de Ping Pong') {
      merged.championshipName = DEFAULT_SETTINGS.championshipName;
    }
    return merged;
  }

  async function getRevision() {
    const map = await readSettingsMap(['state_revision', 'season_config']);
    const seasonCfg = setCachedSeason(map.season_config);
    if (shouldAutoRolloverSeason(seasonCfg)) {
      const rolled = await processSeasonRolloverIfDue();
      if (rolled?.rolledOver && rolled.revision) {
        lastRevision = rolled.revision;
        return rolled.revision;
      }
    }
    const rev = formatDbRevision(map.state_revision);
    if (rev) lastRevision = rev;
    return rev;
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
      const fullRev = `db:${nextRev}`;
      lastRevision = fullRev;
      return fullRev;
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
        signal: AbortSignal.timeout(220),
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

  function setCachedSettings(val) {
    settingsCache = { value: val, expiresAt: Date.now() + READ_CACHE_TTL_MS };
    return val;
  }

  function getCachedSettings() {
    return settingsCache && settingsCache.expiresAt > Date.now() ? settingsCache.value : null;
  }

  function setCachedPlayers(list) {
    playersCache = { value: list, expiresAt: Date.now() + READ_CACHE_TTL_MS };
    return list;
  }

  function getCachedPlayers() {
    return playersCache && playersCache.expiresAt > Date.now() ? playersCache.value : null;
  }

  function setCachedSeason(val) {
    seasonCache = { value: normalizeSeasonConfig(val), expiresAt: Date.now() + READ_CACHE_TTL_MS };
    return seasonCache.value;
  }

  function getCachedSeason() {
    return seasonCache && seasonCache.expiresAt > Date.now() ? seasonCache.value : null;
  }

  async function getSettings() {
    const rows = await restRequest(
      '/settings?key=eq.championship_rules&select=value&limit=1',
    );
    return setCachedSettings(
      normalizeSettingsValue(Array.isArray(rows) && rows.length > 0 ? rows[0].value : null),
    );
  }

  async function updateSettings(patch) {
    settingsCache = null;
    const sMap = await readSettingsMap(['championship_rules', 'state_revision']);
    const revBefore = formatDbRevision(sMap.state_revision);
    const current = normalizeSettingsValue(sMap.championship_rules);
    const checked = validateSettings({ ...current, ...patch });
    if (!checked.valid) {
      return { error: checked.message, status: 400 };
    }

    const [, nextRev] = await Promise.all([
      restRequest('/settings?on_conflict=key', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: {
          key: 'championship_rules',
          value: checked.settings,
          updated_at: new Date().toISOString(),
        },
      }),
      touchRevision(),
    ]);
    setCachedSettings(checked.settings);

    return {
      settings: checked.settings,
      revisionBefore: revBefore,
      revision: nextRev,
    };
  }

  async function listPlayers() {
    const rows = await restRequest(
      '/players?select=id,name,nickname,color,photo_url,active,created_at&order=id.asc',
    );
    return setCachedPlayers((rows || []).map(mapPlayerRow));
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

    const [existing, sMap] = await Promise.all([
      listPlayers(),
      readSettingsMap(['state_revision']),
    ]);
    playersCache = null;
    const revBefore = formatDbRevision(sMap.state_revision);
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
      const nextRev = await touchRevision();
      return {
        player: mapPlayerRow(rows[0]),
        revisionBefore: revBefore,
        revision: nextRev,
      };
    } catch (error) {
      if (error.pgCode === '23505') {
        return { error: `Já existe um jogador chamado "${cleanName}".`, status: 409 };
      }
      throw error;
    }
  }

  async function getPhotoHistory() {
    const val = await readSettingsJson('player_photo_history', {});
    return normalizeObjectMap(val);
  }

  async function recordPlayerPhotoHistory(playerId, photoUrl, addedBy = null, preloadedMap = null) {
    if (!photoUrl) return null;
    const baseMap = preloadedMap ? normalizeObjectMap(preloadedMap) : await getPhotoHistory();
    const map = { ...baseMap };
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
    const nextList = list.slice(0, 10);
    map[key] = nextList;
    await writeSettingsJson('player_photo_history', map).catch(() => {});
    return { key, history: nextList };
  }

  async function deletePlayerPhoto(playerId, photoId) {
    const [player, history] = await Promise.all([getPlayerById(playerId), getPhotoHistory()]);
    if (!player) {
      return { error: 'Jogador não encontrado.', status: 404 };
    }
    playersCache = null;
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
    const [existing, sMap] = await Promise.all([
      listPlayers(),
      readSettingsMap([
        'state_revision',
        ...(patch.photoUrl ? ['player_photo_history'] : []),
      ]),
    ]);
    playersCache = null;
    const revBefore = formatDbRevision(sMap.state_revision);
    const player = existing.find((p) => p.id === Number(id));
    if (!player) {
      return { error: 'Jogador não encontrado.', status: 404 };
    }
    playersCache = null;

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
      const shouldRecordPhoto = patch.photoUrl !== undefined && Boolean(nextPhotoUrl);
      const [photoHistoryPatch, nextRev] = await Promise.all([
        shouldRecordPhoto
          ? recordPlayerPhotoHistory(
              player.id,
              nextPhotoUrl,
              patch.addedBy || null,
              sMap.player_photo_history || {},
            )
          : null,
        touchRevision(),
      ]);
      return {
        player: mapPlayerRow(rows[0]),
        revisionBefore: revBefore,
        revision: nextRev,
        ...(photoHistoryPatch ? { photoHistoryPatch } : {}),
      };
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
    playersCache = null;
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
    playersCache = null;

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

  function rowMatchesChallengePair(row, p1Id, p2Id) {
    if (row?.challenger_id == null || row?.challenged_id == null) return true;
    const c1 = Number(row.challenger_id);
    const c2 = Number(row.challenged_id);
    return (c1 === p1Id && c2 === p2Id) || (c1 === p2Id && c2 === p1Id);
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
    const id1 = Number(player1Id);
    const id2 = Number(player2Id);
    const normalizedPlayedAt = normalizePlayedAt(playedAt);
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }
    const cleanNotes = String(notes ?? '').trim().slice(0, 120);
    const canHaveChallenge = Number.isInteger(id1) && Number.isInteger(id2) && id1 > 0 && id2 > 0 && id1 !== id2;

    const warmSettings = getCachedSettings();
    const warmPlayers = getCachedPlayers();
    const warmValidation = warmSettings
      ? validateMatchInput({ player1Id, player2Id, score1, score2, settings: warmSettings })
      : null;
    const warmP1 = warmPlayers ? warmPlayers.find((p) => p.id === id1) : null;
    const warmP2 = warmPlayers ? warmPlayers.find((p) => p.id === id2) : null;
    const canFastInsert = Boolean(warmSettings && warmValidation?.valid && warmP1 && warmP2);

    const openChallengeQuery = canHaveChallenge
      ? restRequest(
          `/challenges?status=eq.open&or=(and(challenger_id.eq.${id1},challenged_id.eq.${id2}),and(challenger_id.eq.${id2},challenged_id.eq.${id1}))&select=id,challenger_id,challenged_id,status`,
        ).catch((error) => (isMissingRelationError(error) ? null : []))
      : Promise.resolve([]);

    let sMap;
    let openChallengeRows;
    let inserted;
    let validation = warmValidation;
    let p1 = warmP1;
    let p2 = warmP2;

    if (canFastInsert) {
      const fastSettingsKeys = [
        'challenge_responses',
        'challenges_store',
        'state_revision',
        ...(addedBy?.name ? ['match_attribution'] : []),
      ];
      let insertRows;
      try {
        [insertRows, sMap, openChallengeRows] = await Promise.all([
          restRequest('/matches', {
            method: 'POST',
            prefer: 'return=representation',
            body: {
              player1_id: p1.id,
              player2_id: p2.id,
              score1: validation.score1,
              score2: validation.score2,
              notes: cleanNotes,
              played_at: normalizedPlayedAt,
            },
          }),
          readSettingsMap(fastSettingsKeys),
          openChallengeQuery,
        ]);
        inserted = insertRows[0];
      } catch (err) {
        if (err.pgCode === '23503') {
          playersCache = null;
          return { error: 'Um ou ambos os jogadores não foram encontrados.', status: 404 };
        }
        throw err;
      }
    } else {
      settingsCache = null;
      playersCache = null;
      const settingsKeys = [
        'championship_rules',
        'challenge_responses',
        'challenges_store',
        'state_revision',
        ...(addedBy?.name ? ['match_attribution'] : []),
      ];

      const [loadedMap, loadedPlayers, loadedOpen] = await Promise.all([
        readSettingsMap(settingsKeys),
        listPlayers(),
        openChallengeQuery,
      ]);
      sMap = loadedMap;
      openChallengeRows = loadedOpen;

      const settings = setCachedSettings(normalizeSettingsValue(sMap.championship_rules));
      validation = validateMatchInput({ player1Id, player2Id, score1, score2, settings });
      if (!validation.valid) {
        return { error: validation.message, code: validation.code, status: 400 };
      }

      p1 = loadedPlayers.find((p) => p.id === id1);
      p2 = loadedPlayers.find((p) => p.id === id2);
      if (!p1 || !p2) {
        return { error: 'Um ou ambos os jogadores não foram encontrados.', status: 404 };
      }

      const rows = await restRequest('/matches', {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          player1_id: p1.id,
          player2_id: p2.id,
          score1: validation.score1,
          score2: validation.score2,
          notes: cleanNotes,
          played_at: normalizedPlayedAt,
        },
      });
      inserted = rows[0];
    }

    const revBefore = formatDbRevision(sMap.state_revision);
    const existingAttrMap = addedBy?.name ? normalizeObjectMap(sMap.match_attribution) : null;
    const respMap = normalizeObjectMap(sMap.challenge_responses);
    const acceptedSqlIds = Array.isArray(openChallengeRows)
      ? openChallengeRows
          .filter(
            (row) =>
              (row.status || 'open') === 'open' &&
              rowMatchesChallengePair(row, p1.id, p2.id) &&
              respMap[String(row.id)]?.acceptanceStatus === 'accepted',
          )
          .map((row) => Number(row.id))
      : [];

    let legacyStoreUpdated = null;
    const legacyResolvedIds = [];
    const now = new Date().toISOString();
    const matchId = Number(inserted.id);
    if (openChallengeRows === null && Array.isArray(sMap.challenges_store) && sMap.challenges_store.length > 0) {
      const cloned = sMap.challenges_store.map((item) => ({ ...item }));
      for (const c of cloned) {
        const isAccepted =
          c.acceptanceStatus === 'accepted' ||
          respMap[String(c.id)]?.acceptanceStatus === 'accepted';
        if (
          c.status === 'open' &&
          isAccepted &&
          ((c.challengerId === p1.id && c.challengedId === p2.id) ||
            (c.challengerId === p2.id && c.challengedId === p1.id))
        ) {
          c.status = 'completed';
          c.acceptanceStatus = 'accepted';
          c.matchId = matchId;
          c.resolvedAt = now;
          legacyResolvedIds.push(Number(c.id));
        }
      }
      if (legacyResolvedIds.length > 0) {
        legacyStoreUpdated = cloned;
      }
    }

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

    const [, , , nextRev] = await Promise.all([
      attrMap ? saveMatchAttributionMap(attrMap) : null,
      acceptedSqlIds.length > 0
        ? Promise.all(
            acceptedSqlIds.map((cid) =>
              restRequest(`/challenges?id=eq.${cid}`, {
                method: 'PATCH',
                body: { status: 'completed', match_id: matchId, resolved_at: now },
              }).catch(() => {}),
            ),
          )
        : null,
      legacyStoreUpdated ? writeSettingsJson('challenges_store', legacyStoreUpdated).catch(() => {}) : null,
      touchRevision(),
    ]);

    const resolvedChallengeIds =
      acceptedSqlIds.length > 0 ? acceptedSqlIds : legacyResolvedIds;

    return {
      match: mapMatchRow(inserted, attrMap),
      revisionBefore: revBefore,
      revision: nextRev,
      resolvedChallengeIds,
      resolvedAt: resolvedChallengeIds.length > 0 ? now : null,
    };
  }

  async function updateMatch(id, patch) {
    const [matchRows, sMap, players] = await Promise.all([
      restRequest(
        `/matches?id=eq.${Number(id)}&select=id,player1_id,player2_id,score1,score2,notes,played_at,created_at&limit=1`,
      ),
      readSettingsMap(['championship_rules', 'match_attribution', 'state_revision']),
      listPlayers(),
    ]);
    const attrMap = normalizeObjectMap(sMap.match_attribution);
    const settings = normalizeSettingsValue(sMap.championship_rules);
    const revBefore = formatDbRevision(sMap.state_revision);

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

    const [rows, nextRev] = await Promise.all([
      restRequest(`/matches?id=eq.${current.id}`, {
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
      }),
      touchRevision(),
    ]);

    return {
      match: mapMatchRow(rows[0], attrMap),
      revisionBefore: revBefore,
      revision: nextRev,
    };
  }

  async function deleteMatch(id) {
    const [matchRows, sMap] = await Promise.all([
      restRequest(
        `/matches?id=eq.${Number(id)}&select=id,player1_id,player2_id,score1,score2,notes,played_at,created_at&limit=1`,
      ),
      readSettingsMap(['match_attribution', 'state_revision']),
    ]);
    const attrMap = normalizeObjectMap(sMap.match_attribution);
    const revBefore = formatDbRevision(sMap.state_revision);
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

    const [, , nextRev] = await Promise.all([
      restRequest(`/matches?id=eq.${current.id}`, {
        method: 'DELETE',
        prefer: 'return=representation',
      }),
      saveAttrPromise,
      touchRevision(),
    ]);

    return {
      deleted: current,
      revisionBefore: revBefore,
      revision: nextRev,
    };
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

  async function readSettingsMap(keys = []) {
    const unique = [...new Set(keys.filter(Boolean))];
    if (unique.length === 0) return {};
    if (unique.length === 1) {
      const k = unique[0];
      const val = await readSettingsJson(k, undefined);
      return val === undefined ? {} : { [k]: val };
    }
    try {
      const inList = unique
        .map((k) => {
          const clean = /^[A-Za-z0-9_-]+$/.test(k) ? k : `"${k.replace(/"/g, '\\"')}"`;
          return encodeURIComponent(clean);
        })
        .join(',');
      const rows = await restRequest(`/settings?key=in.(${inList})&select=key,value`);
      const out = {};
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.key && row.value !== undefined && row.value !== null) {
            out[row.key] = row.value;
          }
        }
      }
      return out;
    } catch {
      return {};
    }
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
    return normalizeObjectMap(val);
  }

  async function applyTeamNamesUpdate(
    t1p1,
    t1p2,
    t2p1,
    t2p2,
    team1Name,
    team2Name,
    preloadedMap = null,
  ) {
    if (team1Name === undefined && team2Name === undefined) return null;
    const baseMap = preloadedMap ? normalizeObjectMap(preloadedMap) : await getTeamNames();
    const map = { ...baseMap };
    const k1 = getTeamKey(t1p1, t1p2);
    const k2 = getTeamKey(t2p1, t2p2);
    let changed = false;
    if (team1Name !== undefined) {
      const c1 = sanitizeTeamName(team1Name);
      if (c1) {
        if (map[k1] !== c1) {
          map[k1] = c1;
          changed = true;
        }
      } else if (k1 in map) {
        delete map[k1];
        changed = true;
      }
    }
    if (team2Name !== undefined) {
      const c2 = sanitizeTeamName(team2Name);
      if (c2) {
        if (map[k2] !== c2) {
          map[k2] = c2;
          changed = true;
        }
      } else if (k2 in map) {
        delete map[k2];
        changed = true;
      }
    }
    if (!changed) return null;
    await writeSettingsJson('doubles_team_names', map).catch(() => {});
    return map;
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
    const normalizedPlayedAt = normalizePlayedAt(playedAt);
    if (!normalizedPlayedAt) {
      return { error: 'Data/hora da partida inválida.', status: 400 };
    }
    const cleanNotes = String(notes ?? '').trim().slice(0, 120);
    const wantsTeamNames = team1Name !== undefined || team2Name !== undefined;
    const ids = [team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id].map(Number);

    const warmSettings = getCachedSettings();
    const warmPlayers = getCachedPlayers();
    const warmValidation = warmSettings
      ? validateDoublesMatchInput({
          team1Player1Id,
          team1Player2Id,
          team2Player1Id,
          team2Player2Id,
          score1,
          score2,
          settings: warmSettings,
        })
      : null;
    const warmPlayerSet = warmPlayers ? new Set(warmPlayers.map((p) => p.id)) : null;
    const canFastInsert = Boolean(
      warmSettings &&
        warmValidation?.valid &&
        warmPlayerSet &&
        ids.every((pid) => warmPlayerSet.has(pid)),
    );

    if (canFastInsert) {
      const fastSettingsKeys = [
        'state_revision',
        'doubles_matches_store',
        ...(addedBy?.name ? ['doubles_attribution'] : []),
        ...(wantsTeamNames ? ['doubles_team_names'] : []),
      ];
      const [rowsResult, sMap] = await Promise.all([
        restRequest('/doubles_matches', {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            team1_player1_id: ids[0],
            team1_player2_id: ids[1],
            team2_player1_id: ids[2],
            team2_player2_id: ids[3],
            score1: warmValidation.score1,
            score2: warmValidation.score2,
            notes: cleanNotes,
            played_at: normalizedPlayedAt,
          },
        }).catch((err) => {
          if (isMissingRelationError(err)) return null;
          if (err.pgCode === '23503') {
            playersCache = null;
            return { fkMissing: true };
          }
          throw err;
        }),
        readSettingsMap(fastSettingsKeys),
      ]);

      if (rowsResult?.fkMissing) {
        return { error: 'Um ou mais jogadores selecionados não foram encontrados.', status: 404 };
      }

      const revBefore = formatDbRevision(sMap.state_revision);
      const existingAttrMap = addedBy?.name ? normalizeObjectMap(sMap.doubles_attribution) : null;

      if (rowsResult !== null) {
        const inserted = rowsResult[0];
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
        const [, nextTeamNames, nextRev] = await Promise.all([
          attrMap ? writeSettingsJson('doubles_attribution', attrMap).catch(() => {}) : null,
          wantsTeamNames
            ? applyTeamNamesUpdate(
                ids[0],
                ids[1],
                ids[2],
                ids[3],
                team1Name,
                team2Name,
                sMap.doubles_team_names || {},
              )
            : null,
          touchRevision(),
        ]);
        return {
          doublesMatch: mapDoublesMatchRow(inserted, attrMap),
          revisionBefore: revBefore,
          revision: nextRev,
          ...(nextTeamNames ? { teamNames: nextTeamNames } : {}),
        };
      }

      const arr = Array.isArray(sMap.doubles_matches_store) ? [...sMap.doubles_matches_store] : [];
      const nextId = arr.reduce((acc, m) => Math.max(acc, Number(m.id) || 0), 0) + 1;
      const item = {
        id: nextId,
        team1Player1Id: ids[0],
        team1Player2Id: ids[1],
        team2Player1Id: ids[2],
        team2Player2Id: ids[3],
        score1: warmValidation.score1,
        score2: warmValidation.score2,
        notes: cleanNotes,
        playedAt: normalizedPlayedAt,
        createdAt: new Date().toISOString(),
        addedByUserId: addedBy?.userId ?? null,
        addedByName: addedBy?.name ? normalizeName(addedBy.name) : '',
      };
      arr.unshift(item);
      const [, nextTeamNames, nextRev] = await Promise.all([
        writeSettingsJson('doubles_matches_store', arr),
        wantsTeamNames
          ? applyTeamNamesUpdate(
              ids[0],
              ids[1],
              ids[2],
              ids[3],
              team1Name,
              team2Name,
              sMap.doubles_team_names || {},
            )
          : null,
        touchRevision(),
      ]);
      return {
        doublesMatch: item,
        revisionBefore: revBefore,
        revision: nextRev,
        ...(nextTeamNames ? { teamNames: nextTeamNames } : {}),
      };
    }

    settingsCache = null;
    playersCache = null;
    const settingsKeys = [
      'championship_rules',
      'state_revision',
      'doubles_matches_store',
      ...(addedBy?.name ? ['doubles_attribution'] : []),
      ...(wantsTeamNames ? ['doubles_team_names'] : []),
    ];

    const [sMap, players] = await Promise.all([
      readSettingsMap(settingsKeys),
      listPlayers(),
    ]);
    const settings = setCachedSettings(normalizeSettingsValue(sMap.championship_rules));
    const revBefore = formatDbRevision(sMap.state_revision);
    const existingAttrMap = addedBy?.name ? normalizeObjectMap(sMap.doubles_attribution) : null;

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

    const playerIdSet = new Set(players.map((p) => p.id));
    if (ids.some((pid) => !playerIdSet.has(pid))) {
      return { error: 'Um ou mais jogadores selecionados não foram encontrados.', status: 404 };
    }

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
      const [, nextTeamNames, nextRev] = await Promise.all([
        attrMap ? writeSettingsJson('doubles_attribution', attrMap).catch(() => {}) : null,
        wantsTeamNames
          ? applyTeamNamesUpdate(
              ids[0],
              ids[1],
              ids[2],
              ids[3],
              team1Name,
              team2Name,
              sMap.doubles_team_names || {},
            )
          : null,
        touchRevision(),
      ]);
      return {
        doublesMatch: mapDoublesMatchRow(inserted, attrMap),
        revisionBefore: revBefore,
        revision: nextRev,
        ...(nextTeamNames ? { teamNames: nextTeamNames } : {}),
      };
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const arr = Array.isArray(sMap.doubles_matches_store) ? [...sMap.doubles_matches_store] : [];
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
      const [, nextTeamNames, nextRev] = await Promise.all([
        writeSettingsJson('doubles_matches_store', arr),
        wantsTeamNames
          ? applyTeamNamesUpdate(
              ids[0],
              ids[1],
              ids[2],
              ids[3],
              team1Name,
              team2Name,
              sMap.doubles_team_names || {},
            )
          : null,
        touchRevision(),
      ]);
      return {
        doublesMatch: item,
        revisionBefore: revBefore,
        revision: nextRev,
        ...(nextTeamNames ? { teamNames: nextTeamNames } : {}),
      };
    }
  }

  async function updateDoublesMatch(id, patch) {
    const numericId = Number(id);
    const wantsTeamNames = patch.team1Name !== undefined || patch.team2Name !== undefined;
    const settingsKeys = [
      'championship_rules',
      'doubles_attribution',
      'doubles_matches_store',
      'state_revision',
      ...(wantsTeamNames ? ['doubles_team_names'] : []),
    ];

    const [rawRows, sMap, players] = await Promise.all([
      restRequest(
        `/doubles_matches?id=eq.${numericId}&select=id,team1_player1_id,team1_player2_id,team2_player1_id,team2_player2_id,score1,score2,notes,played_at,created_at&limit=1`,
      ).catch((error) => (isMissingRelationError(error) ? null : Promise.reject(error))),
      readSettingsMap(settingsKeys),
      listPlayers(),
    ]);

    const settings = normalizeSettingsValue(sMap.championship_rules);
    const revBefore = formatDbRevision(sMap.state_revision);
    const attrMap = normalizeObjectMap(sMap.doubles_attribution);

    const legacyStore = rawRows === null && Array.isArray(sMap.doubles_matches_store) ? sMap.doubles_matches_store : null;
    const rawRow = Array.isArray(rawRows) ? rawRows.find((r) => Number(r.id) === numericId) : null;
    const current = rawRows === null
      ? (legacyStore || []).find((m) => Number(m.id) === numericId) || null
      : rawRow
        ? mapDoublesMatchRow(rawRow, attrMap)
        : null;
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

    if (rawRows !== null) {
      const [rows, nextTeamNames, nextRev] = await Promise.all([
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
        wantsTeamNames
          ? applyTeamNamesUpdate(
              ids[0],
              ids[1],
              ids[2],
              ids[3],
              patch.team1Name,
              patch.team2Name,
              sMap.doubles_team_names || {},
            )
          : null,
        touchRevision(),
      ]);
      return {
        doublesMatch: mapDoublesMatchRow(rows[0], attrMap),
        revisionBefore: revBefore,
        revision: nextRev,
        ...(nextTeamNames ? { teamNames: nextTeamNames } : {}),
      };
    }

    const arr = Array.isArray(legacyStore) ? [...legacyStore] : [];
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
    const [, nextTeamNames, nextRev] = await Promise.all([
      writeSettingsJson('doubles_matches_store', arr),
      wantsTeamNames
        ? applyTeamNamesUpdate(
            ids[0],
            ids[1],
            ids[2],
            ids[3],
            patch.team1Name,
            patch.team2Name,
            sMap.doubles_team_names || {},
          )
        : null,
      touchRevision(),
    ]);
    return {
      doublesMatch: arr[idx],
      revisionBefore: revBefore,
      revision: nextRev,
      ...(nextTeamNames ? { teamNames: nextTeamNames } : {}),
    };
  }

  async function deleteDoublesMatch(id) {
    const numericId = Number(id);
    const [rawRows, sMap] = await Promise.all([
      restRequest(
        `/doubles_matches?id=eq.${numericId}&select=id,team1_player1_id,team1_player2_id,team2_player1_id,team2_player2_id,score1,score2,notes,played_at,created_at&limit=1`,
      ).catch((error) => (isMissingRelationError(error) ? null : Promise.reject(error))),
      readSettingsMap(['doubles_attribution', 'doubles_matches_store', 'state_revision']),
    ]);
    const revBefore = formatDbRevision(sMap.state_revision);
    const attrMap = normalizeObjectMap(sMap.doubles_attribution);
    const rawRow = Array.isArray(rawRows) ? rawRows.find((r) => Number(r.id) === numericId) : null;
    const legacyStore = rawRows === null && Array.isArray(sMap.doubles_matches_store) ? sMap.doubles_matches_store : null;
    const current = rawRows === null
      ? (legacyStore || []).find((m) => Number(m.id) === numericId) || null
      : rawRow
        ? mapDoublesMatchRow(rawRow, attrMap)
        : null;
    if (!current) {
      return { error: 'Partida de duplas não encontrada.', status: 404 };
    }
    if (rawRows !== null) {
      const [, nextRev] = await Promise.all([
        restRequest(`/doubles_matches?id=eq.${current.id}`, {
          method: 'DELETE',
          prefer: 'return=representation',
        }),
        touchRevision(),
      ]);
      return { deleted: current, revisionBefore: revBefore, revision: nextRev };
    }
    const arr = (Array.isArray(legacyStore) ? legacyStore : []).filter((m) => Number(m.id) !== current.id);
    const [, nextRev] = await Promise.all([
      writeSettingsJson('doubles_matches_store', arr),
      touchRevision(),
    ]);
    return { deleted: current, revisionBefore: revBefore, revision: nextRev };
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

  function buildLegacyChallengeItem(c, respMap, betsMap) {
    const resp = respMap?.[String(c.id)] || null;
    return {
      acceptanceStatus: 'pending',
      acceptedAt: null,
      ...c,
      ...(resp || {}),
      bets: betsMap?.[String(c.id)] || c.bets || {},
    };
  }

  async function listChallenges() {
    const [sMap, rawRows] = await Promise.all([
      readSettingsMap([
        'challenge_bets',
        'challenge_responses',
        'challenges_attribution',
        'challenges_store',
      ]),
      restRequest(
        '/challenges?select=id,challenger_id,challenged_id,message,status,match_id,created_at,resolved_at&order=created_at.desc,id.desc',
      ).catch((error) => (isMissingRelationError(error) ? null : Promise.reject(error))),
    ]);
    const betsMap = normalizeObjectMap(sMap.challenge_bets);
    const respMap = normalizeObjectMap(sMap.challenge_responses);
    const attrMap = normalizeObjectMap(sMap.challenges_attribution);
    if (rawRows === null) {
      const list = Array.isArray(sMap.challenges_store) ? sMap.challenges_store : [];
      return list.map((c) => buildLegacyChallengeItem(c, respMap, betsMap));
    }
    return (rawRows || []).map((r) => ({
      ...mapChallengeRow(r, attrMap, respMap),
      bets: betsMap[String(r.id)] || {},
    }));
  }

  async function loadChallengeWithMeta(id) {
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return { challenge: null, sMap: {}, revBefore: null, isLegacy: false };
    }
    const [rawRows, sMap] = await Promise.all([
      restRequest(
        `/challenges?id=eq.${numericId}&select=id,challenger_id,challenged_id,message,status,match_id,created_at,resolved_at&limit=1`,
      ).catch((error) => (isMissingRelationError(error) ? null : Promise.reject(error))),
      readSettingsMap([
        'challenge_bets',
        'challenge_responses',
        'challenges_attribution',
        'challenges_store',
        'state_revision',
      ]),
    ]);
    const revBefore = formatDbRevision(sMap.state_revision);
    const betsMap = normalizeObjectMap(sMap.challenge_bets);
    const respMap = normalizeObjectMap(sMap.challenge_responses);
    const attrMap = normalizeObjectMap(sMap.challenges_attribution);

    if (rawRows === null) {
      const list = Array.isArray(sMap.challenges_store) ? sMap.challenges_store : [];
      const found = list.find((c) => Number(c.id) === numericId);
      return {
        challenge: found ? buildLegacyChallengeItem(found, respMap, betsMap) : null,
        sMap,
        revBefore,
        isLegacy: true,
      };
    }

    const row = Array.isArray(rawRows) ? rawRows.find((r) => Number(r.id) === numericId) : null;
    const challenge = row
      ? { ...mapChallengeRow(row, attrMap, respMap), bets: betsMap[String(row.id)] || {} }
      : null;
    return { challenge, sMap, revBefore, isLegacy: false };
  }

  async function getChallengeById(id) {
    const loaded = await loadChallengeWithMeta(id);
    return loaded.challenge;
  }

  async function createChallenge({ challengerId, challengedId, message = '', addedBy = null }) {
    const validation = validateChallengeInput({ challengerId, challengedId, message });
    if (!validation.valid) {
      return { error: validation.message, status: 400 };
    }
    const id1 = validation.challengerId;
    const id2 = validation.challengedId;

    const [players, sMap, openRows] = await Promise.all([
      listPlayers(),
      readSettingsMap([
        'challenge_responses',
        'challenges_attribution',
        'challenges_store',
        'state_revision',
      ]),
      restRequest(
        `/challenges?status=eq.open&or=(and(challenger_id.eq.${id1},challenged_id.eq.${id2}),and(challenger_id.eq.${id2},challenged_id.eq.${id1}))&select=id,challenger_id,challenged_id,status`,
      ).catch((error) => (isMissingRelationError(error) ? null : Promise.reject(error))),
    ]);
    const revBefore = formatDbRevision(sMap.state_revision);
    const p1 = players.find((p) => p.id === id1);
    const p2 = players.find((p) => p.id === id2);
    if (!p1 || !p2) {
      return { error: 'Jogador não encontrado para o desafio.', status: 404 };
    }

    const respMap = normalizeObjectMap(sMap.challenge_responses);
    const hasOpenRow = Array.isArray(openRows)
      ? openRows.some((row) => {
          const effStatus = respMap[String(row.id)]?.status || row.status || 'open';
          return effStatus === 'open' && rowMatchesChallengePair(row, p1.id, p2.id);
        })
      : (Array.isArray(sMap.challenges_store) ? sMap.challenges_store : []).some((c) => {
          const effStatus = respMap[String(c.id)]?.status || c.status || 'open';
          return (
            effStatus === 'open' &&
            ((c.challengerId === p1.id && c.challengedId === p2.id) ||
              (c.challengerId === p2.id && c.challengedId === p1.id))
          );
        });

    if (hasOpenRow) {
      return {
        error: `Já existe um desafio aberto entre ${p1.name} e ${p2.name}!`,
        status: 409,
      };
    }

    if (openRows !== null) {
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
      if (addedBy?.name) {
        const existingAttrMap = normalizeObjectMap(sMap.challenges_attribution);
        attrMap = {
          ...existingAttrMap,
          [String(inserted.id)]: {
            userId: addedBy.userId ?? null,
            name: normalizeName(addedBy.name),
          },
        };
      }
      const [, nextRev] = await Promise.all([
        attrMap ? writeSettingsJson('challenges_attribution', attrMap).catch(() => {}) : null,
        touchRevision(),
      ]);
      return {
        challenge: { ...mapChallengeRow(inserted, attrMap), bets: {} },
        revisionBefore: revBefore,
        revision: nextRev,
      };
    }

    const arr = Array.isArray(sMap.challenges_store) ? [...sMap.challenges_store] : [];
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
    const [, nextRev] = await Promise.all([
      writeSettingsJson('challenges_store', arr),
      touchRevision(),
    ]);
    return {
      challenge: { ...item, bets: {} },
      revisionBefore: revBefore,
      revision: nextRev,
    };
  }

  async function persistChallengeResponse(
    challengeId,
    entry,
    patchBody,
    { fallbackPatchBody = null, preloadedRespMap = null, preloadedStoreList = null, isLegacy = false } = {},
  ) {
    const respMap = preloadedRespMap
      ? normalizeObjectMap(preloadedRespMap)
      : await readSettingsJson('challenge_responses', {});
    const safeMap = { ...respMap, [String(challengeId)]: entry };

    async function patchChallengeRow() {
      if (isLegacy) {
        const list = Array.isArray(preloadedStoreList)
          ? [...preloadedStoreList]
          : await readSettingsJson('challenges_store', []);
        const arr = Array.isArray(list) ? list : [];
        const idx = arr.findIndex((c) => Number(c.id) === challengeId);
        if (idx !== -1) {
          arr[idx] = { ...arr[idx], ...entry };
          await writeSettingsJson('challenges_store', arr);
        }
        return;
      }
      try {
        await restRequest(`/challenges?id=eq.${challengeId}`, {
          method: 'PATCH',
          body: patchBody,
        });
      } catch (error) {
        if (isMissingRelationError(error)) {
          const list = Array.isArray(preloadedStoreList)
            ? [...preloadedStoreList]
            : await readSettingsJson('challenges_store', []);
          const arr = Array.isArray(list) ? list : [];
          const idx = arr.findIndex((c) => Number(c.id) === challengeId);
          if (idx !== -1) {
            arr[idx] = { ...arr[idx], ...entry };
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

    const [, , nextRev] = await Promise.all([
      writeSettingsJson('challenge_responses', safeMap),
      patchChallengeRow(),
      touchRevision(),
    ]);
    return nextRev;
  }

  async function acceptChallenge(id, respondedBy = null, options = {}) {
    const { challenge: current, sMap, revBefore, isLegacy } =
      options?.preloaded || (await loadChallengeWithMeta(id));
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
    const nextRev = await persistChallengeResponse(
      current.id,
      entry,
      { acceptance_status: 'accepted', accepted_at: now },
      {
        preloadedRespMap: sMap.challenge_responses,
        preloadedStoreList: sMap.challenges_store,
        isLegacy,
      },
    );
    return {
      challenge: { ...current, ...entry },
      revisionBefore: revBefore,
      revision: nextRev,
    };
  }

  async function declineChallenge(id, respondedBy = null, options = {}) {
    const { challenge: current, sMap, revBefore, isLegacy } =
      options?.preloaded || (await loadChallengeWithMeta(id));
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
    const nextRev = await persistChallengeResponse(
      current.id,
      entry,
      { status: 'declined', resolved_at: now },
      {
        fallbackPatchBody: { status: 'cancelled', resolved_at: now },
        preloadedRespMap: sMap.challenge_responses,
        preloadedStoreList: sMap.challenges_store,
        isLegacy,
      },
    );
    return {
      challenge: { ...current, ...entry },
      revisionBefore: revBefore,
      revision: nextRev,
    };
  }

  async function cancelChallenge(id) {
    const { challenge: current, sMap, revBefore, isLegacy } = await loadChallengeWithMeta(id);
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    if (current.status !== 'open') {
      return { error: 'Este desafio já foi encerrado.', status: 400 };
    }
    const now = new Date().toISOString();
    const attrMap = normalizeObjectMap(sMap.challenges_attribution);
    const respMap = normalizeObjectMap(sMap.challenge_responses);
    if (!isLegacy) {
      const [rows, nextRev] = await Promise.all([
        restRequest(`/challenges?id=eq.${current.id}`, {
          method: 'PATCH',
          prefer: 'return=representation',
          body: { status: 'cancelled', resolved_at: now },
        }),
        touchRevision(),
      ]);
      return {
        challenge: {
          ...mapChallengeRow(rows[0], attrMap, respMap),
          bets: current.bets || {},
        },
        revisionBefore: revBefore,
        revision: nextRev,
      };
    }
    const list = Array.isArray(sMap.challenges_store) ? [...sMap.challenges_store] : [];
    const idx = list.findIndex((c) => Number(c.id) === current.id);
    if (idx === -1) return { error: 'Desafio não encontrado.', status: 404 };
    list[idx] = { ...list[idx], status: 'cancelled', resolvedAt: now };
    const [, nextRev] = await Promise.all([
      writeSettingsJson('challenges_store', list),
      touchRevision(),
    ]);
    return {
      challenge: buildLegacyChallengeItem(list[idx], respMap, normalizeObjectMap(sMap.challenge_bets)),
      revisionBefore: revBefore,
      revision: nextRev,
    };
  }

  async function deleteChallenge(id) {
    const { challenge: current, sMap, revBefore, isLegacy } = await loadChallengeWithMeta(id);
    if (!current) {
      return { error: 'Desafio não encontrado.', status: 404 };
    }
    const betsMap = normalizeObjectMap(sMap.challenge_bets);
    let saveBetsPromise = null;
    if (betsMap[String(current.id)]) {
      const nextBets = { ...betsMap };
      delete nextBets[String(current.id)];
      saveBetsPromise = writeSettingsJson('challenge_bets', nextBets).catch(() => {});
    }
    if (!isLegacy) {
      const [, , nextRev] = await Promise.all([
        restRequest(`/challenges?id=eq.${current.id}`, {
          method: 'DELETE',
          prefer: 'return=representation',
        }),
        saveBetsPromise,
        touchRevision(),
      ]);
      return { deleted: current, revisionBefore: revBefore, revision: nextRev };
    }
    const arr = (Array.isArray(sMap.challenges_store) ? sMap.challenges_store : []).filter(
      (c) => Number(c.id) !== current.id,
    );
    const [, , nextRev] = await Promise.all([
      writeSettingsJson('challenges_store', arr),
      saveBetsPromise,
      touchRevision(),
    ]);
    return { deleted: current, revisionBefore: revBefore, revision: nextRev };
  }

  async function betOnChallenge(id, { winnerId, voter }) {
    const { challenge: current, sMap, revBefore } = await loadChallengeWithMeta(id);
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

    const safeMap = { ...normalizeObjectMap(sMap.challenge_bets) };
    const key = String(current.id);
    const currentBets =
      safeMap[key] && typeof safeMap[key] === 'object' ? { ...safeMap[key] } : {};
    currentBets[voterKey] = {
      playerId: targetWinnerId,
      voterName: normalizeName(voter?.name || 'Jogador'),
      votedAt: new Date().toISOString(),
    };
    safeMap[key] = currentBets;
    const [, nextRev] = await Promise.all([
      writeSettingsJson('challenge_bets', safeMap),
      touchRevision(),
    ]);
    return {
      challenge: { ...current, bets: currentBets },
      revisionBefore: revBefore,
      revision: nextRev,
    };
  }

  async function getSnapshotInputs({ knownRevision } = {}) {
    const settingsKeys = [
      'championship_rules',
      'season_config',
      'archived_editions_index',
      'match_attribution',
      'doubles_attribution',
      'challenge_bets',
      'challenge_responses',
      'challenges_attribution',
      'doubles_team_names',
      'player_photo_history',
      'doubles_matches_store',
      'challenges_store',
      ...(knownRevision ? [] : ['state_revision']),
    ];

    const [sMap, players, matchRows, doublesRows, challengeRows] = await Promise.all([
      readSettingsMap(settingsKeys),
      listPlayers(),
      restRequest(
        '/matches?select=id,player1_id,player2_id,score1,score2,notes,played_at,created_at&order=played_at.desc,id.desc',
      ),
      restRequest(
        '/doubles_matches?select=id,team1_player1_id,team1_player2_id,team2_player1_id,team2_player2_id,score1,score2,notes,played_at,created_at&order=played_at.desc,id.desc',
      ).catch((error) => (isMissingRelationError(error) ? null : Promise.reject(error))),
      restRequest(
        '/challenges?select=id,challenger_id,challenged_id,message,status,match_id,created_at,resolved_at&order=created_at.desc,id.desc',
      ).catch((error) => (isMissingRelationError(error) ? null : Promise.reject(error))),
    ]);

    const rawSeason = setCachedSeason(sMap.season_config);
    if (shouldAutoRolloverSeason(rawSeason)) {
      const rolled = await processSeasonRolloverIfDue();
      if (rolled?.rolledOver) {
        return getSnapshotInputs({ knownRevision: undefined });
      }
    }
    const season = rawSeason;
    const editions = Array.isArray(sMap.archived_editions_index) ? sMap.archived_editions_index : [];

    const settings = setCachedSettings(normalizeSettingsValue(sMap.championship_rules));
    const matchAttr = normalizeObjectMap(sMap.match_attribution);
    const matches = (matchRows || []).map((row) => mapMatchRow(row, matchAttr));

    const doublesAttr = normalizeObjectMap(sMap.doubles_attribution);
    const doublesMatches =
      doublesRows === null
        ? Array.isArray(sMap.doubles_matches_store)
          ? sMap.doubles_matches_store
          : []
        : (doublesRows || []).map((row) => mapDoublesMatchRow(row, doublesAttr));

    const betsMap = normalizeObjectMap(sMap.challenge_bets);
    const respMap = normalizeObjectMap(sMap.challenge_responses);
    const challengeAttr = normalizeObjectMap(sMap.challenges_attribution);
    const challenges =
      challengeRows === null
        ? (Array.isArray(sMap.challenges_store) ? sMap.challenges_store : []).map((c) =>
            buildLegacyChallengeItem(c, respMap, betsMap),
          )
        : (challengeRows || []).map((row) => ({
            ...mapChallengeRow(row, challengeAttr, respMap),
            bets: betsMap[String(row.id)] || {},
          }));

    const teamNames = normalizeObjectMap(sMap.doubles_team_names);
    const photoHistory = normalizeObjectMap(sMap.player_photo_history);
    const revision = knownRevision || formatDbRevision(sMap.state_revision) || null;
    if (revision) lastRevision = revision;

    return {
      settings,
      season,
      editions,
      players,
      matches,
      doublesMatches,
      challenges,
      teamNames,
      photoHistory,
      revision,
    };
  }

  async function importSnapshot(snapshot) {
    settingsCache = null;
    playersCache = null;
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
    const cached = userCacheByEmail.get(cleanEmail);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.user;
    }
    const rows = await restRequest(
      `/settings?key=eq.${encodeURIComponent(`auth_user:${cleanEmail}`)}&select=value&limit=1`,
    );
    const user = Array.isArray(rows) && rows[0]?.value ? rows[0].value : null;
    if (user) {
      if (userCacheByEmail.size >= 200) userCacheByEmail.clear();
      userCacheByEmail.set(cleanEmail, { user, expiresAt: Date.now() + USER_CACHE_TTL_MS });
    }
    return user;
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
    if (prevEmailClean) userCacheByEmail.delete(prevEmailClean);
    userCacheByEmail.set(cleanEmail, { user: nextUser, expiresAt: Date.now() + USER_CACHE_TTL_MS });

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

  async function getSeasonConfig() {
    const cached = getCachedSeason();
    if (cached) return cached;
    const raw = await readSettingsJson('season_config', DEFAULT_SEASON_CONFIG);
    return setCachedSeason(raw);
  }

  async function setSeasonConfig(patchOrConfig) {
    const current = await getSeasonConfig();
    const next = normalizeSeasonConfig({ ...current, ...patchOrConfig });
    await writeSettingsJson('season_config', next);
    setCachedSeason(next);
    await touchRevision();
    return next;
  }

  async function listArchivedEditions() {
    const list = await readSettingsJson('archived_editions_index', []);
    return Array.isArray(list) ? list : [];
  }

  async function getArchivedEditionById(id) {
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) return null;
    const data = await readSettingsJson(`archived_edition:${numericId}`, null);
    return data && typeof data === 'object' ? data : null;
  }

  async function clearOpenChallenges() {
    const sMap = await readSettingsMap([
      'challenge_bets',
      'challenge_responses',
      'challenges_attribution',
      'challenges_store',
    ]);
    let deletedIds = [];
    try {
      const deletedRows = await restRequest('/challenges?status=eq.open', {
        method: 'DELETE',
        prefer: 'return=representation',
      });
      deletedIds = Array.isArray(deletedRows) ? deletedRows.map((r) => String(r.id)) : [];
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const store = Array.isArray(sMap.challenges_store) ? sMap.challenges_store : [];
      deletedIds = store.filter((c) => c.status === 'open').map((c) => String(c.id));
      const kept = store.filter((c) => c.status !== 'open');
      await writeSettingsJson('challenges_store', kept);
    }

    const writeOps = [];
    if (deletedIds.length > 0) {
      const idSet = new Set(deletedIds);
      const prune = (mapObj) => {
        const clean = { ...normalizeObjectMap(mapObj) };
        let changed = false;
        for (const key of idSet) {
          if (key in clean) {
            delete clean[key];
            changed = true;
          }
        }
        return changed ? clean : null;
      };
      const nextBets = prune(sMap.challenge_bets);
      const nextResp = prune(sMap.challenge_responses);
      const nextAttr = prune(sMap.challenges_attribution);
      if (nextBets) writeOps.push(writeSettingsJson('challenge_bets', nextBets).catch(() => {}));
      if (nextResp) writeOps.push(writeSettingsJson('challenge_responses', nextResp).catch(() => {}));
      if (nextAttr) writeOps.push(writeSettingsJson('challenges_attribution', nextAttr).catch(() => {}));
    }
    await Promise.all(writeOps);
    return deletedIds.length;
  }

  async function saveEditionArchiveFromInputs(inputs, seasonCfg, endedAt = null) {
    const edNum = Number(seasonCfg?.currentEdition) || 1;
    const archive = buildEditionArchiveSnapshot({
      editionNumber: edNum,
      label: seasonCfg?.currentEditionLabel || `${edNum}ª Edição`,
      startedAt: seasonCfg?.startedAt || null,
      endedAt: endedAt || seasonCfg?.freezeStartedAt || new Date().toISOString(),
      settings: inputs.settings,
      players: inputs.players,
      matches: inputs.matches,
      doublesMatches: inputs.doublesMatches,
      challenges: inputs.challenges,
      teamNames: inputs.teamNames,
    });
    const nextIndex = upsertEditionSummary(inputs.editions || [], archive);
    await Promise.all([
      writeSettingsJson(`archived_edition:${edNum}`, archive),
      writeSettingsJson('archived_editions_index', nextIndex),
    ]);
    return { archive, nextIndex };
  }

  async function freezeSeason({
    label,
    reopensAt = DEFAULT_REOPEN_AT_ISO,
    freezeStartedAt = new Date().toISOString(),
    clearOpen = true,
    archiveCurrent = true,
  } = {}) {
    seasonCache = null;
    if (clearOpen) {
      await clearOpenChallenges();
    }
    const [currentSeason, snapshotInputs] = await Promise.all([
      getSeasonConfig(),
      archiveCurrent ? getSnapshotInputs() : Promise.resolve(null),
    ]);
    const nextSeason = normalizeSeasonConfig({
      ...currentSeason,
      currentEditionLabel:
        label || currentSeason.currentEditionLabel || `${currentSeason.currentEdition}ª Edição`,
      isFrozen: true,
      freezeStartedAt,
      reopensAt,
      rolloverCompletedAt: null,
    });
    if (archiveCurrent && snapshotInputs) {
      await saveEditionArchiveFromInputs(snapshotInputs, nextSeason, freezeStartedAt);
    }
    await writeSettingsJson('season_config', nextSeason);
    setCachedSeason(nextSeason);
    const nextRev = await touchRevision();
    return { season: nextSeason, revision: nextRev };
  }

  async function processSeasonRolloverIfDue(nowMs = Date.now()) {
    if (rolloverPromise) return rolloverPromise;
    rolloverPromise = (async () => {
      const rawSeason = await readSettingsJson('season_config', DEFAULT_SEASON_CONFIG);
      const current = normalizeSeasonConfig(rawSeason);
      if (!shouldAutoRolloverSeason(current, nowMs)) {
        setCachedSeason(current);
        return { rolledOver: false, season: current };
      }

      const nowIso = new Date(nowMs).toISOString();
      const [settings, players, matchRows, doublesRows, challengeRows, sMap] = await Promise.all([
        getSettings(),
        listPlayers(),
        restRequest(
          '/matches?select=id,player1_id,player2_id,score1,score2,notes,played_at,created_at&order=played_at.desc,id.desc',
        ),
        restRequest(
          '/doubles_matches?select=id,team1_player1_id,team1_player2_id,team2_player1_id,team2_player2_id,score1,score2,notes,played_at,created_at&order=played_at.desc,id.desc',
        ).catch((err) => (isMissingRelationError(err) ? null : Promise.reject(err))),
        restRequest(
          '/challenges?select=id,challenger_id,challenged_id,message,status,match_id,created_at,resolved_at&order=created_at.desc,id.desc',
        ).catch((err) => (isMissingRelationError(err) ? null : Promise.reject(err))),
        readSettingsMap([
          'archived_editions_index',
          'match_attribution',
          'doubles_attribution',
          'challenge_bets',
          'challenge_responses',
          'challenges_attribution',
          'doubles_team_names',
          'doubles_matches_store',
          'challenges_store',
        ]),
      ]);

      const matchAttr = normalizeObjectMap(sMap.match_attribution);
      const matches = (matchRows || []).map((row) => mapMatchRow(row, matchAttr));
      const doublesAttr = normalizeObjectMap(sMap.doubles_attribution);
      const doublesMatches =
        doublesRows === null
          ? Array.isArray(sMap.doubles_matches_store)
            ? sMap.doubles_matches_store
            : []
          : (doublesRows || []).map((row) => mapDoublesMatchRow(row, doublesAttr));
      const betsMap = normalizeObjectMap(sMap.challenge_bets);
      const respMap = normalizeObjectMap(sMap.challenge_responses);
      const challengeAttr = normalizeObjectMap(sMap.challenges_attribution);
      const challenges =
        challengeRows === null
          ? (Array.isArray(sMap.challenges_store) ? sMap.challenges_store : []).map((c) =>
              buildLegacyChallengeItem(c, respMap, betsMap),
            )
          : (challengeRows || []).map((row) => ({
              ...mapChallengeRow(row, challengeAttr, respMap),
              bets: betsMap[String(row.id)] || {},
            }));
      const teamNames = normalizeObjectMap(sMap.doubles_team_names);
      const existingEditions = Array.isArray(sMap.archived_editions_index)
        ? sMap.archived_editions_index
        : [];

      const { archive } = await saveEditionArchiveFromInputs(
        {
          settings,
          players,
          matches,
          doublesMatches,
          challenges,
          teamNames,
          editions: existingEditions,
        },
        current,
        current.freezeStartedAt || nowIso,
      );

      await Promise.all([
        restRequest('/challenges?id=gt.0', { method: 'DELETE' }).catch(() => {}),
        restRequest('/matches?id=gt.0', { method: 'DELETE' }),
        restRequest('/doubles_matches?id=gt.0', { method: 'DELETE' }).catch(() => {}),
        writeSettingsJson('match_attribution', {}).catch(() => {}),
        writeSettingsJson('doubles_attribution', {}).catch(() => {}),
        writeSettingsJson('challenges_attribution', {}).catch(() => {}),
        writeSettingsJson('challenge_responses', {}).catch(() => {}),
        writeSettingsJson('challenge_bets', {}).catch(() => {}),
        writeSettingsJson('doubles_team_names', {}).catch(() => {}),
        sMap.doubles_matches_store !== undefined
          ? writeSettingsJson('doubles_matches_store', []).catch(() => {})
          : null,
        sMap.challenges_store !== undefined
          ? writeSettingsJson('challenges_store', []).catch(() => {})
          : null,
      ]);

      const nextEd = (Number(current.currentEdition) || 1) + 1;
      const nextSeason = normalizeSeasonConfig({
        currentEdition: nextEd,
        currentEditionLabel: `${nextEd}ª Edição • ${new Date(nowMs).getFullYear()}`,
        isFrozen: false,
        freezeStartedAt: null,
        reopensAt: null,
        rolloverCompletedAt: nowIso,
        startedAt: nowIso,
      });
      await writeSettingsJson('season_config', nextSeason);
      settingsCache = null;
      playersCache = null;
      setCachedSeason(nextSeason);
      const nextRev = await touchRevision();
      return {
        rolledOver: true,
        archivedEditionId: archive.id,
        season: nextSeason,
        revision: nextRev,
      };
    })().finally(() => {
      rolloverPromise = null;
    });
    return rolloverPromise;
  }

  return {
    storageMode: 'supabase',
    getRevision,
    getLastKnownRevision,
    getSnapshotInputs,
    preloadAuthContext,
    getAuthSecretSeed,
    broadcastStateChange,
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
    getChallengeById,
    loadChallengeWithMeta,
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
