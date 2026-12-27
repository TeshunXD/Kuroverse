// Notifications for new episodes, sent to browsers while the site is closed (Web Push).
//
// Browsers register at /api/push with their push subscription and the AniList ids they follow. Once a
// minute scheduled() calls runPush(), which asks AniList now and then what has aired, notes it in
// push_episode, and works through the browsers that follow any of it, a few per run.
//
// The free plan gives a scheduled run 10 ms of CPU, and D1 is shared with sync. So a run does little, an
// idle one reads four rows, and what doesn't fit waits for the next minute. Any failure here ends the run
// quietly; nothing else on the site depends on it.

const ANILIST = 'https://graphql.anilist.co';
const MAX_DEVICES = 2000;
const NEW_PER_DAY = 300;             // new browsers a day, everyone together
const EDITS_PER_DAY = 40;            // changes one browser may save a day
const MAX_IDS = 500;
const MAX_BODY = 16000;
const KEEP_DAYS = 180;               // a browser not heard from for this long is removed
const KEEP_EPISODES = 60 * 86400;    // seconds; long enough that a rescheduled episode isn't announced again
const SETTLE = 30 * 60;              // seconds after its start time that an episode counts as aired
const OVERLAP = 24 * 3600;           // seconds asked about again each time, for schedules corrected afterwards
const MAX_AGE = 48 * 3600;           // seconds; older episodes are never announced, whatever happened
const CHECK_EVERY = 10 * 60000;
const PAGES = 6;                     // of 50 episodes; AniList lists 15 to 40 a day
const LEASE = 3 * 60000;
const CHUNK = 6;                     // sent at once; a Worker can wait for six connections
const CHUNKS = 2;                    // per run
const TIMEOUT = 10000;
const MAX_TRIES = 5;
const TTL = 86400;                   // seconds a push service keeps a message for a device that is off
const DAY = 86400000;

const today = () => Math.floor(Date.now() / DAY);
const isInt = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const reply = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra },
});

/* ---------- bytes ---------- */
const utf8 = s => new TextEncoder().encode(s);
const toB64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/* ---------- encryption (RFC 8291) and identification (RFC 8292) ---------- */
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// `salt` and `pair` are new for every message. They can be given to check this against the RFC's example.
export async function encrypt(text, { p256dh, auth }, salt = crypto.getRandomValues(new Uint8Array(16)), pair = null) {
  const theirs = fromB64(p256dh);
  const [publicKey, { publicKey: ours, privateKey }] = await Promise.all([
    crypto.subtle.importKey('raw', theirs, CURVE, false, []),
    pair || crypto.subtle.generateKey(CURVE, true, ['deriveBits']),
  ]);
  const [mine, shared] = await Promise.all([
    crypto.subtle.exportKey('raw', ours).then(b => new Uint8Array(b)),
    crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256),
  ]);
  const secret = await hkdf(fromB64(auth), shared, join(utf8('WebPush: info\0'), theirs, mine), 32);
  const [key, iv] = await Promise.all([
    hkdf(salt, secret, utf8('Content-Encoding: aes128gcm\0'), 16),
    hkdf(salt, secret, utf8('Content-Encoding: nonce\0'), 12),
  ]);
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, join(utf8(text), [2]));
  return join(salt, [0, 0, 16, 0, mine.length], mine, new Uint8Array(sealed)); // record size 4096
}

// The private key stays in the database and in here. No answer or log ever contains it.
let signer = null;

async function loadKey(db, origin) {
  const read = () => db.prepare('SELECT public, private, site FROM push_key WHERE id = 1').first();
  let row = await read();
  if (!row) {
    if (!origin) return null;
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const [pub, { d }] = await Promise.all([crypto.subtle.exportKey('raw', pair.publicKey), crypto.subtle.exportKey('jwk', pair.privateKey)]);
    // Of several requests doing this at once, the first to store its pair wins and all use that one.
    await db.prepare('INSERT INTO push_key (id, public, private, site) VALUES (1, ?1, ?2, ?3) ON CONFLICT (id) DO NOTHING').bind(toB64(pub), d, origin.replace(/^http:/, 'https:')).run();
    row = await read();
  }
  if (signer?.public !== row.public || signer.site !== row.site) {
    const point = fromB64(row.public);
    const jwk = { kty: 'EC', crv: 'P-256', x: toB64(point.slice(1, 33)), y: toB64(point.slice(33)), d: row.private };
    signer = { public: row.public, site: row.site, tokens: new Map(), key: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
  }
  return signer;
}

// One token per push service, used for half a day.
async function authorization(key, aud) {
  const now = Math.floor(Date.now() / 1000);
  let t = key.tokens.get(aud);
  if (!t || t.exp < now + 3600) {
    const exp = now + 12 * 3600, part = o => toB64(utf8(JSON.stringify(o)));
    const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp, sub: key.site })}`;
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.key, utf8(text));
    key.tokens.set(aud, t = { exp, header: `vapid t=${text}.${toB64(sig)}, k=${key.public}` });
  }
  return t.header;
}

/* ---------- push services ---------- */
// Endpoints come from browsers, so anyone can send anything. The Worker only ever connects to these hosts.
const SERVICES = [
  /^(fcm\.googleapis|jmt17\.google)\.com$/,        // Chrome, Edge on Android, Brave, Opera, Samsung Internet
  /^updates\.push\.services\.mozilla\.com$/,       // Firefox
  /^[a-z0-9-]+\.push\.apple\.com$/,                // Safari
  /^[a-z0-9-]+\.notify\.windows\.com$/,            // Edge
];

// The endpoint as a URL, or null when it isn't one of a known push service.
export function pushURL(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return null;
  let u;
  try { u = new URL(endpoint); } catch { return null; }
  const ok = u.protocol === 'https:' && !u.port && !u.username && !u.password && !u.hash && u.pathname.length > 1 && u.href.length <= 1200 && SERVICES.some(re => re.test(u.hostname));
  return ok ? u : null;
}

// Seconds to wait, from a Retry-After header holding seconds or a date.
function retryAfter(res) {
  const v = res.headers.get('Retry-After') || '';
  const s = /^\d+$/.test(v) ? Number(v) : (Date.parse(v) - Date.now()) / 1000;
  return s > 0 ? Math.min(s, 86400) : 0;
}

// 'ok', 'gone' (the subscription has ended), 'later' (worth another try) or 'no' (this message won't be taken).
async function send(key, device, message, ttl, urgency = 'normal') {
  const url = pushURL(device.endpoint);
  if (!url) return { result: 'gone' };
  try {
    const body = await encrypt(JSON.stringify(message), device);
    const res = await fetch(url.href, {
      method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT),
      headers: { Authorization: await authorization(key, url.origin), TTL: String(ttl), Urgency: urgency, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' },
    });
    res.body?.cancel().catch(() => {});
    if (res.ok) return { result: 'ok' };
    if (res.status === 404 || res.status === 410) return { result: 'gone' };
    // Windows answers 406 when it is asked to slow down.
    if (res.status === 429 || res.status === 406 || res.status === 503) return { result: 'later', slow: url.origin, wait: retryAfter(res) };
    return { result: res.status >= 500 || res.status === 408 ? 'later' : 'no' };
  } catch {
    return { result: 'later' };
  }
}

/* ---------- /api/push ---------- */

// { endpoint, p256dh, auth } from what a browser sent, or null.
function readKeys(sub) {
  const url = pushURL(sub?.endpoint), { p256dh, auth } = sub?.keys || {};
  if (!url || typeof auth !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(auth)) return null;
  return { endpoint: url.href, auth, p256dh: typeof p256dh === 'string' && /^B[A-Za-z0-9_-]{86}$/.test(p256dh) ? p256dh : null };
}

// GET: the public key, for subscribing. PUT: add or update this browser. DELETE: forget it.
// POST /api/push/test: send it a test notification.
// The subscription's `auth` secret, which only the browser itself has, is what allows a change.
export async function handlePush(request, env, url, { allow, readBody }) {
  const origin = request.headers.get('Origin'), site = request.headers.get('Sec-Fetch-Site');
  const method = request.method, test = url.pathname === '/api/push/test';
  if ((origin ? origin !== url.origin : method !== 'GET') || (site && site !== 'same-origin')) return reply({ error: 'forbidden' }, 403);
  const methods = test ? ['POST'] : ['GET', 'PUT', 'DELETE'];
  if (!methods.includes(method)) return reply({ error: 'method not allowed' }, 405, { Allow: methods.join(', ') });
  const db = env.DB;
  if (!db || (env.PUSH === 'off' && method !== 'DELETE')) return reply({ error: 'unavailable' }, 503);
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const busy = seconds => reply({ error: 'busy' }, 429, { 'Retry-After': String(seconds) });
  if (!allow('p' + ip, 60, 60000)) return busy(60);

  let body = null, sub = null;
  if (method !== 'GET') {
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get('Content-Type') || '')) return reply({ error: 'json only' }, 415);
    const text = await readBody(request, MAX_BODY);
    if (text === null) return reply({ error: 'too large' }, 413);
    try { body = JSON.parse(text); } catch {}
    sub = readKeys(body?.sub);
    if (!sub) return reply({ error: 'bad request' }, 400);
  }

  try {
    if (method === 'GET') return reply(await info(db, url.origin));

    if (method === 'DELETE') {
      // The same answer whether or not there was anything to delete.
      await db.prepare('DELETE FROM push_device WHERE endpoint = ?1 AND auth = ?2').bind(sub.endpoint, sub.auth).run();
      return reply({ ok: true });
    }

    if (test) {
      if (!allow('pt' + ip, 5, 60000)) return busy(60);
      const device = await db.prepare('SELECT n, endpoint, p256dh, auth FROM push_device WHERE endpoint = ?1 AND auth = ?2').bind(sub.endpoint, sub.auth).first();
      if (!device) return reply({ error: 'gone' }, 404);
      const { result } = await send(await loadKey(db, url.origin), device, { t: 'test' }, 300, 'high');
      if (result === 'gone') await db.prepare('DELETE FROM push_device WHERE n = ?1').bind(device.n).run();
      return result === 'ok' ? reply({ ok: true }) : reply({ error: result === 'gone' ? 'gone' : 'refused' }, result === 'gone' ? 404 : 502);
    }

    // PUT
    const ids = body.ids;
    if (!sub.p256dh || !Array.isArray(ids) || ids.length > MAX_IDS || !ids.every(id => isInt(id, 1, 999999999))) return reply({ error: 'bad request' }, 400);
    // Not a point on the curve: nothing could ever be encrypted for it.
    try { await crypto.subtle.importKey('raw', fromB64(sub.p256dh), CURVE, false, []); } catch { return reply({ error: 'bad request' }, 400); }
    const list = ids.length ? `,${[...new Set(ids)].join()},` : ',';
    const refused = await save(db, sub, list, readKeys(body.old), () => allow('pn' + ip, 10, 3600000));
    if (refused) return refused === 'forbidden' ? reply({ error: refused }, 403) : refused === 'full' ? reply({ error: refused }, 503) : busy(3600);
    return reply({ ok: true, ...await info(db, url.origin) });
  } catch {
    // Database missing its tables, over its daily allowance, or down.
    return reply({ error: 'unavailable' }, 503);
  }
}

// `checked` lets the page say so when airing times can't be read.
async function info(db, origin) {
  const key = await loadKey(db, origin);
  const state = await db.prepare('SELECT checked FROM push_state WHERE id = 1').first();
  return { key: key.public, checked: state.checked };
}

// Store a browser's subscription and list. Returns why not, if not.
async function save(db, sub, ids, old, mayAdd) {
  const day = today(), moved = old && old.endpoint !== sub.endpoint ? old : null;
  const row = await db.prepare('SELECT n, ids, used, edits, auth = ?2 AS mine FROM push_device WHERE endpoint = ?1').bind(sub.endpoint, sub.auth).first();
  if (row && !row.mine) return 'forbidden';
  if (row) {
    if (moved) await db.prepare('DELETE FROM push_device WHERE endpoint = ?1 AND auth = ?2').bind(moved.endpoint, moved.auth).run();
    if (row.ids === ids && row.used > day - 7) return null;
    if (row.used === day && row.edits >= EDITS_PER_DAY) return 'busy';
    await db.prepare('UPDATE push_device SET ids = ?1, p256dh = ?2, edits = CASE used WHEN ?3 THEN edits + 1 ELSE 1 END, used = ?3 WHERE n = ?4').bind(ids, sub.p256dh, day, row.n).run();
    return null;
  }
  // The browser replaced its subscription. Keep what it has been told about.
  if (moved) {
    const kept = await db.prepare('UPDATE push_device SET endpoint = ?1, p256dh = ?2, auth = ?3, ids = ?4, edits = CASE used WHEN ?5 THEN edits + 1 ELSE 1 END, used = ?5 WHERE endpoint = ?6 AND auth = ?7 AND (used <> ?5 OR edits < ?8)')
      .bind(sub.endpoint, sub.p256dh, sub.auth, ids, day, moved.endpoint, moved.auth, EDITS_PER_DAY).run();
    if (kept.meta.changes) return null;
  }
  if (!mayAdd()) return 'busy';
  if (await db.prepare('SELECT count(*) AS n FROM push_device').first('n') >= MAX_DEVICES) return 'full';
  const counted = await db.prepare('UPDATE push_state SET added = CASE day WHEN ?1 THEN added + 1 ELSE 1 END, day = ?1 WHERE id = 1 AND (day <> ?1 OR added < ?2)').bind(day, NEW_PER_DAY).run();
  if (!counted.meta.changes) return 'full';
  await db.prepare('INSERT INTO push_device (endpoint, p256dh, auth, ids, made, used) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (endpoint) DO NOTHING')
    .bind(sub.endpoint, sub.p256dh, sub.auth, ids, Math.floor(Date.now() / 1000), day).run();
  return null;
}

/* ---------- AniList ---------- */
// Titles are kept in this instance's memory only, never stored.
const titles = new Map();
function remember(media) {
  if (!isInt(media?.id, 1, 999999999)) return;
  const t = media.title?.english || media.title?.romaji || media.title?.native;
  if (titles.size > 500) titles.clear();
  if (typeof t === 'string') titles.set(media.id, t.length > 90 ? t.slice(0, 89).trimEnd() + '…' : t);
}

async function anilist(query) {
  const res = await fetch(ANILIST, {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Kuroverse' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw Object.assign(new Error('AniList ' + res.status), { wait: retryAfter(res) });
  const { data } = await res.json();
  if (!data?.Page) throw new Error('AniList: no data');
  return data.Page;
}

// Everything that aired between two times (seconds). Asking about all shows costs the same few entries
// however many are followed, and AniList isn't told which those are.
async function aired(from, to) {
  const out = [];
  for (let page = 1; page <= PAGES; page++) {
    const got = await anilist(`{ Page(page: ${page}, perPage: 50) { pageInfo { hasNextPage } airingSchedules(airingAt_greater: ${from}, airingAt_lesser: ${to}, sort: TIME) { mediaId episode airingAt media { id isAdult title { english romaji native } } } } }`);
    for (const a of got.airingSchedules || []) {
      if (!isInt(a?.mediaId, 1, 999999999) || !isInt(a.episode, 1, 20000) || !isInt(a.airingAt, from, to) || a.media?.isAdult !== false) continue;
      remember(a.media);
      out.push([a.mediaId, a.episode, a.airingAt]);
    }
    if (!got.pageInfo?.hasNextPage) break;
  }
  return out;
}

/* ---------- the scheduled run ---------- */

export async function runPush(env) {
  if (!env.DB || env.PUSH === 'off') return;
  try { await run(env.DB); }
  catch (err) {
    // No tables yet, the daily allowance used up, or the database down. The next minute tries again.
    console.warn('Notifications: run ended early.', err?.message);
  }
}

async function run(db) {
  const now = Date.now(), sec = Math.floor(now / 1000);
  const s = await db.prepare(`SELECT *, (SELECT max(seq) FROM push_episode) AS top, EXISTS (SELECT 1 FROM push_device) AS someone,
    EXISTS (SELECT 1 FROM push_device WHERE retry_at <= ?1) AS retry FROM push_state WHERE id = 1`).bind(now).first();
  if (!s?.someone || s.lock > now) return;
  const top = s.top || 0;
  if (now < s.check_at && top <= s.done && !s.retry) return;

  // One run at a time. If one is cut off, the next can start once its time is up.
  const lock = now + LEASE;
  const mine = await db.prepare('UPDATE push_state SET lock = ?1 WHERE id = 1 AND lock <= ?2 RETURNING *').bind(lock, now).first();
  if (!mine) return;
  Object.assign(s, mine); // another run may have moved it on in between

  if (now >= s.check_at) {
    try {
      const to = sec - SETTLE;
      const list = await aired(Math.max(Math.min(s.checked, to - OVERLAP), sec - MAX_AGE), to);
      if (list.length) {
        await db.prepare(`INSERT INTO push_episode (media, episode, aired) SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(?1) WHERE true
          ON CONFLICT (media, episode) DO NOTHING`).bind(JSON.stringify(list)).run();
      }
      Object.assign(s, { checked: to, check_at: now + CHECK_EVERY, fails: 0 });
    } catch (err) {
      // Refused, limited or down: wait as long as it asks, or twice as long each time up to two hours.
      s.fails = Math.min(s.fails + 1, 10);
      s.check_at = now + Math.max((err.wait || 0) * 1000, Math.min(2 * 3600000, 60000 * 2 ** s.fails));
    }
    if (s.swept !== today()) {
      await db.batch([
        db.prepare('DELETE FROM push_device WHERE used < ?1').bind(today() - KEEP_DAYS),
        db.prepare('DELETE FROM push_episode WHERE aired < ?1').bind(sec - KEEP_EPISODES),
      ]);
      s.swept = today();
    }
  } else {
    // Sending waits for a minute without an AniList check, to share out the CPU time.
    if (s.aim <= s.done && top > s.done) Object.assign(s, { aim: top, pos: 0 });
    await deliver(db, s, now);
  }

  await db.prepare('UPDATE push_state SET lock = 0, checked = ?1, check_at = ?2, fails = ?3, swept = ?4, done = ?5, aim = ?6, pos = ?7 WHERE id = 1 AND lock = ?8')
    .bind(s.checked, s.check_at, s.fails, s.swept, s.done, s.aim, s.pos, lock).run();
}

const FIELDS = 'n, endpoint, p256dh, auth, ids, made, prev, tries';

// Send to a few browsers and move s.pos, or s.done when that was everyone.
//
// A browser's `upto` moves before its message is sent. So nothing can send it twice, neither a run that
// overlaps nor one that starts again after being cut off; the price is that a run cut off at that moment
// loses up to CHUNK messages. A message known to have failed puts `upto` back.
async function deliver(db, s, now) {
  const from = s.retry ? Math.min(s.done, s.aim - 500) : s.done;
  const episodes = (await db.prepare('SELECT seq, media, episode, aired FROM push_episode WHERE seq > ?1 AND seq <= ?2 AND aired > ?3 ORDER BY seq')
    .bind(from, s.aim, Math.floor(now / 1000) - MAX_AGE).all()).results;
  const media = JSON.stringify([...new Set(episodes.filter(e => e.seq > s.done).map(e => e.media))]);
  if (media === '[]') s.done = s.aim;
  const key = await loadKey(db), slow = new Map();
  if (!key) return;

  for (let i = 0; i < CHUNKS; i++) {
    let batch;
    if (s.retry) {
      batch = (await db.prepare(`UPDATE push_device SET prev = upto, upto = ?1, retry_at = NULL WHERE n IN (SELECT n FROM push_device WHERE retry_at <= ?2 ORDER BY retry_at LIMIT ${CHUNK}) RETURNING ${FIELDS}`)
        .bind(s.aim, now).all()).results;
      if (batch.length < CHUNK) s.retry = 0;
    } else if (s.aim > s.done) {
      batch = (await db.prepare(`UPDATE push_device SET prev = max(upto, ?1), upto = ?2 WHERE n IN (
          SELECT d.n FROM push_device d WHERE d.n > ?3 AND d.upto < ?2 AND d.retry_at IS NULL
            AND EXISTS (SELECT 1 FROM json_each(?4) j WHERE instr(d.ids, ',' || j.value || ',')) ORDER BY d.n LIMIT ${CHUNK}) RETURNING ${FIELDS}`)
        .bind(s.done, s.aim, s.pos, media).all()).results;
      if (batch.length < CHUNK) s.done = s.aim; else s.pos = Math.max(...batch.map(d => d.n));
    } else break;

    const jobs = batch.map(d => ({ d, news: episodes.filter(e => e.seq > d.prev && e.aired > d.made - SETTLE && d.ids.includes(`,${e.media},`)) })).filter(j => j.news.length);
    if (!jobs.length) continue;
    await loadTitles(new Set(jobs.flatMap(j => j.news.map(e => e.media))), s.fails > 0);

    const after = await Promise.all(jobs.map(async ({ d, news }) => {
      const { origin } = new URL(d.endpoint), wait = slow.get(origin);
      const got = wait ? { result: 'later', wait } : await send(key, d, message(news), TTL);
      if (got.slow) slow.set(got.slow, Math.max(got.wait, 300));
      if (got.result === 'ok' || got.result === 'no') return d.tries ? db.prepare('UPDATE push_device SET tries = 0 WHERE n = ?1').bind(d.n) : null;
      if (got.result === 'gone') return db.prepare('DELETE FROM push_device WHERE n = ?1 AND endpoint = ?2').bind(d.n, d.endpoint);
      if (d.tries >= MAX_TRIES) return db.prepare('UPDATE push_device SET tries = 0 WHERE n = ?1').bind(d.n);
      return db.prepare('UPDATE push_device SET upto = prev, tries = tries + 1, retry_at = ?1 WHERE n = ?2 AND upto = ?3')
        .bind(now + 1000 * Math.max(got.wait || 0, 300 * 2 ** d.tries), d.n, s.aim);
    }));
    const writes = after.filter(Boolean);
    if (writes.length) await db.batch(writes);
  }
}

// Titles this instance hasn't seen. Without an answer the browser uses its own, or none.
async function loadTitles(ids, down) {
  const need = [...ids].filter(id => !titles.has(id)).slice(0, 50);
  if (!need.length || down) return;
  try { (await anilist(`{ Page(perPage: 50) { media(id_in: [${need}], type: ANIME) { id title { english romaji native } } } }`)).media.forEach(remember); } catch {}
}

// { t: 'new', n: shows, list: [[id, first episode, last episode, title]] }, latest first. At most ten
// shows, which stays under the 4 KB that push services take.
function message(news) {
  const shows = new Map();
  for (const { media, episode } of news) {
    const r = shows.get(media);
    shows.delete(media);
    shows.set(media, r ? [Math.min(r[0], episode), Math.max(r[1], episode)] : [episode, episode]);
  }
  return { t: 'new', n: shows.size, list: [...shows].reverse().slice(0, 10).map(([id, r]) => [id, ...r, titles.get(id) || '']) };
}
