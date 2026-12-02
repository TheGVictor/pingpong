import { createJsonStateStore } from '../public/js/jsonStore.js';

const STATE_KEY = 'pingpong:championship:v1';

/**
 * Resolve Upstash Redis / Vercel KV REST credentials from environment variables.
 */
export function getUpstashConfig(env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '';
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '';
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

/**
 * Create a repository backed by Upstash Redis / Vercel KV REST API (zero npm dependencies).
 */
export function createUpstashStore({ url, token }) {
  async function execRedisCommand(args) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Erro ao acessar Redis (${response.status}): ${text}`);
    }
    return response.json();
  }

  return createJsonStateStore({
    storageMode: 'cloud',
    async load() {
      const data = await execRedisCommand(['GET', STATE_KEY]);
      if (!data || data.result === null || data.result === undefined) {
        return null;
      }
      return typeof data.result === 'string' ? JSON.parse(data.result) : data.result;
    },
    async save(doc) {
      await execRedisCommand(['SET', STATE_KEY, JSON.stringify(doc)]);
    },
  });
}
