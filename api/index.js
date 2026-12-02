import { handleApiRequest } from '../src/api.js';
import { createSupabaseStore, getSupabaseConfig } from '../src/supabaseStore.js';
import { createUpstashStore, getUpstashConfig } from '../src/upstashStore.js';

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

export default async function handler(req, res) {
  const url = resolveRequestUrl(req);
  const supabaseConfig = getSupabaseConfig();
  const upstashConfig = getUpstashConfig();

  let store = null;
  if (supabaseConfig) {
    store = createSupabaseStore(supabaseConfig);
  } else if (upstashConfig) {
    store = createUpstashStore(upstashConfig);
  }

  if (!store) {
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, storageMode: 'browser-fallback' }));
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
        message: 'Banco em nuvem não configurado; usando armazenamento local do navegador.',
      }),
    );
    return;
  }

  await handleApiRequest(req, res, url, store);
}
