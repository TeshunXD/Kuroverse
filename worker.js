import { handlePlayback } from './server/playback.mjs';
import { handleAnivexa } from './server/anivexa.mjs';
const KUROTO = 'https://kuroto.vercel.app';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
};

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });

async function handleWatch(url) {
  // /api/watch/:id  or  /api/watch/:id/:ep
  const m = url.pathname.match(/^\/api\/watch\/(\d+)(?:\/(\d+(?:\.\d+)?))?\/?$/);
  if (!m) return json({ error: 'not found' }, 404);
  const ttl = m[2] ? 300 : 1800;
  let upstream;
  try {
    upstream = await fetch(`${KUROTO}/api/watch/${m[1]}${m[2] ? '/' + m[2] : ''}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(25000),
      cf: { cacheTtl: ttl, cacheEverything: true },
    });
  } catch {
    return json({ error: 'upstream unreachable' }, 502);
  }
  const headers = new Headers(JSON_HEADERS);
  headers.set('Cache-Control', upstream.ok ? `public, max-age=${ttl}` : 'no-store');
  return new Response(upstream.body, { status: upstream.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' },
        });
      }
      if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
      if (url.pathname === '/api/health') {
        return json({ status: 'ok', service: 'kuroverse', assets: !!env?.ASSETS }, 200, { 'Cache-Control': 'no-store' });
      }
      if (url.pathname.startsWith('/api/v1/')) return handlePlayback(url.pathname);
      if (url.pathname.startsWith('/api/watch/')) {
        if (env?.PLAYBACK_BACKEND === 'anivexa') return handleAnivexa(url.pathname, env);
        return handleWatch(url);
      }
      return json({ error: 'not found' }, 404);
    }

    if (!env?.ASSETS) return json({ error: 'asset binding unavailable' }, 503, { 'Cache-Control': 'no-store' });
    return env.ASSETS.fetch(request);
  },
};
