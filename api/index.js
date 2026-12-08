import { handleApiRequest } from '../src/api.js';
import {
  createSupabaseStore,
  getSupabaseConfig,
  getSupabaseRealtimeConfig,
} from '../src/supabaseStore.js';
import { createUpstashStore, getUpstashConfig } from '../src/upstashStore.js';

const SUPABASE_STORE_CACHE = new Map();

function getCachedSupabaseStore(config) {
  const key = `${config.url}\n${config.key}`;
  let store = SUPABASE_STORE_CACHE.get(key);
  if (!store) {
    if (SUPABASE_STORE_CACHE.size >= 8) SUPABASE_STORE_CACHE.clear();
    store = createSupabaseStore(config);
    SUPABASE_STORE_CACHE.set(key, store);
  }
  return store;
}

function resolveRequestUrl(req) {
  const host = req.headers.host || 'localhost';
  const rawUrl = new URL(req.url || '/', `https://${host}`);

  const routeParam = rawUrl.searchParams.get('__route');
  if (routeParam !== null) {
    rawUrl.searchParams.delete('__route');
    const cleanSubpath = routeParam.replace(/^\/+/, '');
    rawUrl.pathname = cleanSubpath ? `/api/${cleanSubpath}` : '/api/';
  }

  return rawUrl;
}

function getSafeEnvDiagnostics(env = process.env) {
  return {
    hasSupabaseUrl: Boolean(
      String(env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim(),
    ),
    hasSupabaseSecretKey: Boolean(
      String(
        env.SUPABASE_SECRET_KEY ||
          env.SUPABASE_SERVICE_ROLE_KEY ||
          env.SUPABASE_SERVICE_KEY ||
          '',
      ).trim(),
    ),
    hasAnonOrPublishableKey: Boolean(
      String(
        env.SUPABASE_PUBLISHABLE_KEY ||
          env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
          env.SUPABASE_ANON_KEY ||
          env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
          '',
      ).trim(),
    ),
    hasPostgresUrl: Boolean(String(env.POSTGRES_URL || env.DATABASE_URL || '').trim()),
    hasUpstash: Boolean(getUpstashConfig(env)),
  };
}

export default async function handler(req, res) {
  const url = resolveRequestUrl(req);
  const supabaseConfig = getSupabaseConfig();
  const upstashConfig = getUpstashConfig();
  const diagnostics = getSafeEnvDiagnostics();

  let store = null;
  let realtime = null;
  if (supabaseConfig) {
    store = getCachedSupabaseStore(supabaseConfig);
    realtime = getSupabaseRealtimeConfig() || { mode: 'poll', pollMs: 1500 };
  } else if (upstashConfig) {
    store = createUpstashStore(upstashConfig);
    realtime = { mode: 'poll', pollMs: 1500 };
  }

  if (!store) {
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, storageMode: 'browser-fallback', diagnostics }));
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(
      JSON.stringify({
        storageMode: 'browser-fallback',
        unconfigured: true,
        diagnostics,
        message: 'Banco em nuvem não configurado; usando armazenamento local do navegador.',
      }),
    );
    return;
  }

  await handleApiRequest(req, res, url, store, { realtime });
}
