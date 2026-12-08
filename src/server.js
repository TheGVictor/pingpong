import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { handleApiRequest, SECURITY_HEADERS } from './api.js';
import { createDatabase } from './db.js';
import {
  createSupabaseStore,
  getSupabaseConfig,
  getSupabaseRealtimeConfig,
} from './supabaseStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const DEFAULT_DB_PATH = path.resolve(__dirname, '..', 'data', 'pingpong.db');

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'application/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
]);

const COMPRESSIBLE_STATIC_EXTS = new Set(['.html', '.css', '.js', '.json', '.webmanifest', '.svg']);
const GZIP_STATIC_MIN_BYTES = 512;
const staticAssetCache = new Map();

function resolveSafeStaticPath(publicDir, reqPathname) {
  const decoded = decodeURIComponent(reqPathname);
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(publicDir, relative);
  if (resolved !== publicDir && !resolved.startsWith(`${publicDir}${path.sep}`)) {
    return null;
  }
  return resolved;
}

async function loadCachedStaticAsset(filePath, stat) {
  const cached = staticAssetCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES.get(ext) || 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=300';
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const content = await fs.readFile(filePath);
  const gzipContent =
    COMPRESSIBLE_STATIC_EXTS.has(ext) && content.length >= GZIP_STATIC_MIN_BYTES
      ? zlib.gzipSync(content)
      : null;

  const entry = {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    contentType,
    cacheControl,
    etag,
    content,
    gzipContent,
  };
  if (staticAssetCache.size >= 128) {
    staticAssetCache.clear();
  }
  staticAssetCache.set(filePath, entry);
  return entry;
}

function sendStaticAsset(req, res, asset) {
  const ifNoneMatch = req?.headers?.['if-none-match'] || '';
  if (
    ifNoneMatch &&
    String(ifNoneMatch)
      .split(',')
      .some((tag) => tag.trim().replace(/^W\//i, '') === asset.etag)
  ) {
    res.writeHead(304, {
      ETag: asset.etag,
      'Cache-Control': asset.cacheControl,
      Vary: 'Accept-Encoding, If-None-Match',
      ...SECURITY_HEADERS,
    });
    res.end();
    return;
  }

  const acceptEncoding = req?.headers?.['accept-encoding'];
  const useGzip =
    asset.gzipContent && typeof acceptEncoding === 'string' && /\bgzip\b/i.test(acceptEncoding);

  res.writeHead(200, {
    'Content-Type': asset.contentType,
    'Cache-Control': asset.cacheControl,
    ETag: asset.etag,
    Vary: 'Accept-Encoding, If-None-Match',
    ...(useGzip ? { 'Content-Encoding': 'gzip' } : {}),
    ...SECURITY_HEADERS,
  });
  res.end(useGzip ? asset.gzipContent : asset.content);
}

async function serveStaticFile(req, res, publicDir, reqPathname) {
  let filePath = resolveSafeStaticPath(publicDir, reqPathname);
  if (!filePath) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...SECURITY_HEADERS,
    });
    res.end('Acesso negado');
    return;
  }

  try {
    let stat = await fs.stat(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = await fs.stat(filePath);
    }

    const asset = await loadCachedStaticAsset(filePath, stat);
    sendStaticAsset(req, res, asset);
  } catch (error) {
    if (error.code === 'ENOENT' && !path.extname(reqPathname)) {
      try {
        const indexPath = path.join(publicDir, 'index.html');
        const indexStat = await fs.stat(indexPath);
        const indexAsset = await loadCachedStaticAsset(indexPath, indexStat);
        sendStaticAsset(req, res, indexAsset);
        return;
      } catch {
        // Fall through to 404.
      }
    }
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...SECURITY_HEADERS,
    });
    res.end('Não encontrado');
  }
}

/**
 * Create the HTTP server and SQLite repository without immediately binding to a port.
 * @param {{ dbPath?: string, publicDir?: string }} options
 */
export function createAppServer({
  dbPath,
  publicDir = DEFAULT_PUBLIC_DIR,
} = {}) {
  const explicitDbPath = dbPath || process.env.PINGPONG_DB_PATH;
  const supabaseConfig = !explicitDbPath ? getSupabaseConfig() : null;
  const db = supabaseConfig
    ? createSupabaseStore(supabaseConfig)
    : createDatabase(explicitDbPath || DEFAULT_DB_PATH);
  const resolvedPublicDir = path.resolve(publicDir);

  const sseClients = new Set();
  const realtime = supabaseConfig
    ? getSupabaseRealtimeConfig() || { mode: 'poll', pollMs: 1500 }
    : { mode: 'sse', eventsUrl: '/api/events', pollMs: 25000 };

  function notifySseClients(payload) {
    if (sseClients.size === 0) return;
    const message = `event: state-changed\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const clientRes of sseClients) {
      try {
        clientRes.write(message);
      } catch {
        sseClients.delete(clientRes);
      }
    }
  }

  const sseHeartbeat = setInterval(() => {
    for (const clientRes of sseClients) {
      try {
        clientRes.write(': keep-alive\n\n');
      } catch {
        sseClients.delete(clientRes);
      }
    }
  }, 20000);
  if (typeof sseHeartbeat.unref === 'function') sseHeartbeat.unref();

  const server = http.createServer(async (req, res) => {
    const host = req.headers.host || 'localhost';
    const url = new URL(req.url || '/', `http://${host}`);

    if (url.pathname === '/api/events' && (req.method || 'GET') === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        ...SECURITY_HEADERS,
      });
      res.write('event: connected\ndata: {"ok":true}\n\n');
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    const handled = await handleApiRequest(req, res, url, db, {
      realtime,
      onMutation: notifySseClients,
    });
    if (handled) return;

    await serveStaticFile(req, res, resolvedPublicDir, url.pathname);
  });

  server.on('close', () => {
    clearInterval(sseHeartbeat);
    for (const clientRes of sseClients) {
      try {
        clientRes.end();
      } catch {
        // Ignore already-closed sockets.
      }
    }
    sseClients.clear();
    if (typeof db.close === 'function') db.close();
  });

  return { server, db };
}

function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(interfaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = createAppServer();

  server.listen(port, host, () => {
    const address = server.address();
    const activePort = typeof address === 'object' && address ? address.port : port;
    console.log(`Ping Pong Championship rodando em:`);
    console.log(`  Local:   http://localhost:${activePort}`);
    for (const ip of getLanAddresses()) {
      console.log(`  Celular: http://${ip}:${activePort}`);
    }
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
