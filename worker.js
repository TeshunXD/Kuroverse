import { Room, handleRoom } from './rooms.js';
import { handlePush, runPush } from './push.js';
import { handleAccount } from './account.js';

export { Room };

const KUROTO = 'https://kuroto-production.up.railway.app';
const ANIVAULT = 'https://anivault-api-production.up.railway.app';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
};

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });

// Base64url-encode a JSON object into the /e/ format the frontend expects.
function encodeSource(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let b64 = '';
  for (let i = 0; i < bytes.length; i++) b64 += String.fromCharCode(bytes[i]);
  return '/e/' + btoa(b64).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const httpsUrl = u => {
  try { return typeof u === 'string' && new URL(u).protocol === 'https:' ? u : ''; } catch { return ''; }
};

async function anivaultJson(path, ms) {
  try {
    const res = await fetch(ANIVAULT + path, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(ms),
      cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 300, '404': 60, '500-599': 0 } },
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Anivault's episode list in Kuroto's format.
async function anivaultEpisodes(anilistId) {
  const data = await anivaultJson(`/api/episodes?anilistId=${anilistId}`, 15000);
  if (!Array.isArray(data?.episodes)) return null;
  const episodes = data.episodes
    .map(e => ({ number: Number(e?.num ?? e?.number), title: /^episode \d+$/i.test(e?.title || '') ? '' : String(e?.title || '') }))
    .filter(e => e.number > 0)
    .map(e => ({ ...e, airDate: '', thumbnail: '', filler: false, recap: false, overview: '' }));
  return episodes.length ? { source: 'anivault', malId: data.malId || null, episodes } : null;
}

// One Anivault answer as the payload the player reads, or null when it holds nothing playable.
function anivaultPayload(d) {
  const hls = d?.playbackMode !== 'mp4' && (httpsUrl(d?.hlsProxyUrl) || httpsUrl(d?.m3u8));
  const stream = hls || httpsUrl(d?.mp4ProxyUrl);
  if (!stream) return null;
  const subs = (Array.isArray(d.subtitles) ? d.subtitles : [])
    .filter(t => httpsUrl(t?.url) && !/thumbnails\.vtt/i.test(t.url))
    .map(t => ({
      url: t.url, lang: '', default: !!t.default,
      // "Portuguese (- Portuguese(Brazil))" -> "Portuguese (Brazil)"
      label: String(t.lang || t.label || 'Unknown').replace(/^(.+?)\s*\(-\s*(?:\1\s*)?\((.+)\)\)$/, '$1 ($2)'),
    }));
  const mark = (m, title) => (m && Number.isFinite(+m.start) && +m.end > +m.start ? { start: +m.start, end: +m.end, title } : undefined);
  return { stream, type: hls ? 'hls' : 'mp4', subs, intro: mark(d.intro, 'Intro'), outro: mark(d.outro, 'Outro') };
}

// Anivault's streams for one episode in Kuroto's format, or null. Anikoto and MegaPlay nearly always hold the same
// stream, so MegaPlay is only asked when Anikoto has none: Anivault allows 60 requests a minute. DesiDub is left out,
// it takes over 8 seconds to answer and rarely has a show.
async function anivaultStreams(anilistId, ep) {
  const ask = async (src, mode) => anivaultPayload(await anivaultJson(`/api/watch/${src}/${anilistId}/${ep}/${mode}`, 8000));
  const [sub, dub] = await Promise.all(['sub', 'dub'].map(async mode => {
    const [main, mp4] = await Promise.all([
      ask('anikoto', mode).then(p => p || ask('megaplay', mode)),
      ask('animeheaven', mode),
    ]);
    return {
      ...(main && { Anivault: encodeSource(main) }),
      ...(mp4 && mp4.stream !== main?.stream && { [`Anivault ${mp4.type === 'mp4' ? 'MP4' : '2'}`]: encodeSource(mp4) }),
    };
  }));
  const out = { ...(Object.keys(sub).length && { sub }), ...(Object.keys(dub).length && { dub }) };
  return Object.keys(out).length ? out : null;
}

// /api/anivault/:id/:ep: the same streams on their own, which the player asks for alongside /api/watch.
async function handleAnivault(url) {
  const m = url.pathname.match(/^\/api\/anivault\/(\d+)\/(\d+(?:\.\d+)?)\/?$/);
  if (!m) return json({ error: 'not found' }, 404);
  const body = await anivaultStreams(m[1], m[2]);
  return body ? json(body, 200, { 'Cache-Control': 'public, max-age=300' }) : json({ error: 'no streams' }, 404);
}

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
    upstream = null;
  }

  if (upstream?.ok) {
    const headers = new Headers(JSON_HEADERS);
    headers.set('Cache-Control', `public, max-age=${ttl}`);
    return new Response(upstream.body, { status: upstream.status, headers });
  }

  // Kuroto failed. Kept only for a few minutes, so its own answer comes back soon after it does.
  const body = await (m[2] ? anivaultStreams(m[1], m[2]) : anivaultEpisodes(m[1]));
  return body ? json(body, 200, { 'Cache-Control': 'public, max-age=300' }) : json({ error: 'upstream unreachable' }, 502);
}

/* ---------- sync between devices ---------- */
// The browser encrypts everything before sending it. This side stores the result under a hash of the
// credential and checks versions, so two devices can't overwrite each other. Unlike /api/watch these
// routes never send CORS headers.

const SYNC_MAX = 1_000_000;             // characters of encrypted data per code; D1 allows 2 MB per row
const SYNC_KEEP_DAYS = 400;             // unused data is removed after this
const SYNC_NEW_PER_DAY = 1000;          // new codes per day, everyone together
const SYNC_DB_FULL = 400 * 1024 * 1024; // no new codes past this size; the free plan stops at 500 MB
const DAY = 86400000;
const today = () => Math.floor(Date.now() / DAY);

const syncJson = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra },
});

// The same answer whether a code is unknown, deleted, malformed or missing.
const noSync = () => syncJson({ error: 'no_sync' }, 404);

// Rough limits kept in this instance's memory only. Addresses are never stored.
const hits = new Map();
function allow(key, max, ms) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, h] of hits) if (h.until < now) hits.delete(k);
  if (hits.size > 20000) hits.clear();
  let h = hits.get(key);
  if (!h || h.until < now) hits.set(key, h = { n: 0, until: now + ms });
  return ++h.n <= max;
}

// Read at most `max` bytes, whatever Content-Length says. Null when there is more.
async function readBody(request, max) {
  if (Number(request.headers.get('Content-Length')) > max) return null;
  if (!request.body) return '';
  const decoder = new TextDecoder();
  let text = '', size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > max) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

let sweptOn = 0;
async function sweep(db) {
  if (sweptOn === today()) return;
  sweptOn = today();
  try {
    await db.batch([
      db.prepare('DELETE FROM sync WHERE used < ?1').bind(today() - SYNC_KEEP_DAYS),
      db.prepare('DELETE FROM sync_new WHERE day < ?1').bind(today() - 2),
    ]);
  } catch { sweptOn = 0; }
}

async function handleSync(request, env, ctx, url) {
  const origin = request.headers.get('Origin'), site = request.headers.get('Sec-Fetch-Site');
  if ((origin && origin !== url.origin) || (site && site !== 'same-origin')) return syncJson({ error: 'forbidden' }, 403);

  const method = request.method;
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) return syncJson({ error: 'method not allowed' }, 405, { Allow: 'GET, POST, PUT, DELETE' });
  const db = env.DB;
  if (!db) return syncJson({ error: 'unavailable' }, 503);
  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!allow('r' + ip, 240, 60000)) return syncJson({ error: 'busy' }, 429, { 'Retry-After': '60' });

  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return noSync();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const id = [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');

  let body = null;
  if (method === 'POST' || method === 'PUT') {
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get('Content-Type') || '')) return syncJson({ error: 'json only' }, 415);
    const text = await readBody(request, SYNC_MAX + 200);
    if (text === null) return syncJson({ error: 'too large' }, 413);
    try { body = JSON.parse(text); } catch {}
    const ok = body && typeof body.data === 'string' && body.data.length >= 40 && /^[A-Za-z0-9+/]+={0,2}$/.test(body.data)
      && (method === 'POST' || (Number.isSafeInteger(body.version) && body.version > 0));
    if (!ok) return syncJson({ error: 'bad request' }, 400);
    if (body.data.length > SYNC_MAX) return syncJson({ error: 'too large' }, 413);
  }

  // Marks the row as used, at most weekly, since every write counts against the daily allowance.
  const touch = row => {
    if (row.used < today() - 6) ctx.waitUntil(db.prepare('UPDATE sync SET used = ?1 WHERE id = ?2').bind(today(), id).run().catch(() => {}));
  };
  const read = have => db.prepare('SELECT version, used, CASE WHEN version = ?2 THEN NULL ELSE data END AS data FROM sync WHERE id = ?1').bind(id, have).first();
  const copy = row => ({ version: row.version, ...(row.data !== null && { data: row.data }), now: Date.now() });

  try {
    ctx.waitUntil(sweep(db));

    if (method === 'GET') {
      const row = await read(Number(url.searchParams.get('have')) || 0);
      if (!row) return noSync();
      touch(row);
      return syncJson(copy(row));
    }

    if (method === 'PUT') {
      const done = await db.prepare('UPDATE sync SET version = version + 1, data = ?1 WHERE id = ?2 AND version = ?3 RETURNING version, used')
        .bind(body.data, id, body.version).first();
      if (done) { touch(done); return syncJson({ version: done.version, now: Date.now() }); }
      const row = await read(0);
      return row ? syncJson({ error: 'conflict', ...copy(row) }, 409) : noSync();
    }

    if (method === 'DELETE') {
      const gone = await db.prepare('DELETE FROM sync WHERE id = ?1').bind(id).run();
      return gone.meta.changes ? syncJson({ ok: true }) : noSync();
    }

    // POST: a new code.
    if (!allow('n' + ip, 10, 3600000)) return syncJson({ error: 'busy' }, 429, { 'Retry-After': '3600' });
    const count = await db.prepare('INSERT INTO sync_new (day, n) VALUES (?1, 1) ON CONFLICT (day) DO UPDATE SET n = n + 1 WHERE n < ?2 RETURNING n')
      .bind(today(), SYNC_NEW_PER_DAY).all();
    if (!count.results.length || count.meta.size_after > SYNC_DB_FULL) return syncJson({ error: 'full' }, 503, { 'Retry-After': '86400' });
    const made = await db.prepare('INSERT INTO sync (id, version, data, used) VALUES (?1, 1, ?2, ?3) ON CONFLICT (id) DO NOTHING')
      .bind(id, body.data, today()).run();
    if (made.meta.changes) return syncJson({ version: 1, now: Date.now() }, 201);
    return syncJson({ error: 'conflict', ...copy(await read(0)) }, 409);
  } catch {
    // Database missing its tables, over its daily allowance, or down.
    return syncJson({ error: 'unavailable' }, 503);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/sync') return handleSync(request, env, ctx, url);
    if (url.pathname === '/api/account' || url.pathname.startsWith('/api/account/')) return handleAccount(request, env, ctx, url, { allow, readBody });
    if (url.pathname === '/api/room') return handleRoom(request, env, url, allow);
    if (url.pathname === '/api/push' || url.pathname === '/api/push/test') return handlePush(request, env, url, { allow, readBody });

    if (url.pathname.startsWith('/api/')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' },
        });
      }
      if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
      if (url.pathname.startsWith('/api/watch/')) return handleWatch(url);
      if (url.pathname.startsWith('/api/anivault/')) return handleAnivault(url);
      return json({ error: 'not found' }, 404);
    }

    return env.ASSETS.fetch(request);
  },

  // Once a minute, for notifications. See push.js.
  scheduled(event, env) { return runPush(env); },
};
