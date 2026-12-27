// Notifications for new episodes, sent to browsers while the site is closed (Web Push).
//
// Browsers register at /api/push with their push subscription, the AniList ids they follow and when the
// coming episodes of those air. They get the times from AniList themselves, which may refuse requests from
// a Worker. Anyone can send anything, so what a browser sends only ever decides what that browser is told.
// Once a minute scheduled() calls runPush(), which works through the browsers that have something due.
//
// The free plan gives a scheduled run 10 ms of CPU, and D1 is shared with sync. So a run does little, an
// idle one reads a row or two, and what doesn't fit waits for the next minute. Any failure here ends the
// run quietly; nothing else on the site depends on it.

const MAX_DEVICES = 2000;
const NEW_PER_DAY = 300;             // new browsers a day, everyone together
const EDITS_PER_DAY = 40;            // changes one browser may save a day
const MAX_IDS = 500;
const MAX_TIMES = 600;               // episodes one browser may send
const MAX_BODY = 32000;
const KEEP_DAYS = 180;               // a browser not heard from for this long is removed
const SETTLE = 30 * 60;              // seconds after its start time that an episode counts as aired
const MAX_AGE = 48 * 3600;           // seconds; older episodes are never announced, whatever happened
const MAX_AHEAD = 400 * 86400;       // seconds
const CHUNK = 6;                     // sent at once; a Worker can wait for six connections
const CHUNKS = 2;                    // per run
const TIMEOUT = 10000;
const MAX_TRIES = 5;
const TTL = 86400;                   // seconds a push service keeps a message for a device that is off
const DAY = 86400000;

const seconds = () => Math.floor(Date.now() / 1000);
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
  const now = seconds();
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
    const times = body.times === undefined ? null : readTimes(body.times);
    if (times === false) return reply({ error: 'bad request' }, 400);
    // Not a point on the curve: nothing could ever be encrypted for it.
    try { await crypto.subtle.importKey('raw', fromB64(sub.p256dh), CURVE, false, []); } catch { return reply({ error: 'bad request' }, 400); }
    const list = ids.length ? `,${[...new Set(ids)].join()},` : ',';
    const refused = await save(db, sub, list, readKeys(body.old), () => allow('pn' + ip, 10, 3600000));
    if (refused) return refused === 'forbidden' ? reply({ error: refused }, 403) : refused === 'full' ? reply({ error: refused }, 503) : busy(3600);
    // `times` tells the page whether these were kept. The rest works without them.
    const kept = !!times && await saveTimes(db, sub, times).catch(() => false);
    return reply({ ok: true, times: kept, ...await info(db, url.origin) });
  } catch {
    // Database missing its tables, over its daily allowance, or down.
    return reply({ error: 'unavailable' }, 503);
  }
}

const info = async (db, origin) => ({ key: (await loadKey(db, origin)).public });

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
    .bind(sub.endpoint, sub.p256dh, sub.auth, ids, seconds(), day).run();
  return null;
}

/* ---------- air times ---------- */

// [[id, episode, air time]] from what a browser sent, or false. Times that make no sense are left out.
function readTimes(list) {
  if (!Array.isArray(list) || list.length > MAX_TIMES) return false;
  if (!list.every(t => Array.isArray(t) && t.length === 3 && isInt(t[0], 1, 999999999) && isInt(t[1], 1, 20000) && isInt(t[2], 0, 99999999999))) return false;
  const now = seconds();
  return list.filter(t => t[2] > now - MAX_AGE && t[2] < now + MAX_AHEAD);
}

const parse = (text, empty) => { try { return JSON.parse(text) || empty; } catch { return empty; } };

// The episodes this browser has yet to be told about. `known` has the last one announced of each show, so
// none is announced twice, whatever happens to its air time. It also has when the show was added:
// episodes that had aired by then aren't news.
function pending(times, known, ids, now) {
  return times.filter(([id, episode, at]) => {
    const k = known[id];
    return k && episode > k[0] && at + SETTLE > k[1] && at > now - MAX_AGE && ids.includes(`,${id},`);
  });
}
const nextDue = (list, wait) => (list.length ? Math.max(wait, Math.min(...list.map(t => t[2])) + SETTLE) : null);

// Change a browser's row, unless something else does at the same moment; then look again. `edit` gets the
// row and returns its new values, null to leave it, or false to refuse.
async function change(db, where, args, edit) {
  for (let i = 0; i < 4; i++) {
    const row = await db.prepare(`SELECT d.n, d.ids, t.times, t.known, t.wait, t.tries, t.rev, t.day, t.edits FROM push_device d LEFT JOIN push_times t ON t.n = d.n WHERE ${where}`).bind(...args).first();
    if (!row) return false;
    const old = { times: row.times, known: row.known };
    const to = edit(Object.assign(row, { times: parse(row.times, []), known: parse(row.known, {}) }), seconds());
    if (!to) return to === null;
    const times = JSON.stringify(to.times), known = JSON.stringify(to.known), wait = to.wait ?? row.wait ?? 0;
    if (to.same && times === old.times && known === old.known) return true;
    const values = [row.n, times, known, nextDue(pending(to.times, to.known, row.ids, seconds()), wait), wait, to.tries ?? row.tries ?? 0, to.day ?? row.day ?? 0, to.edits ?? row.edits ?? 0];
    const done = row.rev === null
      ? await db.prepare('INSERT INTO push_times (n, times, known, due, wait, tries, day, edits) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (n) DO NOTHING').bind(...values).run()
      : await db.prepare('UPDATE push_times SET times = ?2, known = ?3, due = ?4, wait = ?5, tries = ?6, day = ?7, edits = ?8, rev = rev + 1 WHERE n = ?1 AND rev = ?9').bind(...values, row.rev).run();
    if (done.meta.changes) return true;
  }
  return false;
}

// Take over the times a browser sent.
const saveTimes = (db, sub, sent) => change(db, 'd.endpoint = ?1 AND d.auth = ?2', [sub.endpoint, sub.auth], (row, now) => {
  const day = today(), known = {}, all = new Map();
  if (row.day === day && row.edits >= EDITS_PER_DAY) return false;
  for (const id in row.known) if (row.ids.includes(`,${id},`)) known[id] = row.known[id];
  // Browsers send what is still to come. What has aired and waits to be sent stays, unless it was moved.
  for (const t of [...row.times.filter(t => t[2] <= now), ...sent]) if (row.ids.includes(`,${t[0]},`)) all.set(`${t[0]} ${t[1]}`, t);
  for (const [id] of all.values()) known[id] ||= [0, now];
  const times = pending([...all.values()], known, row.ids, now).sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]).slice(0, MAX_TIMES);
  return { times, known, day, edits: row.day === day ? row.edits + 1 : 1, same: true };
});

/* ---------- the scheduled run ---------- */

export async function runPush(env) {
  if (!env.DB || env.PUSH === 'off') return;
  try { await run(env.DB); }
  catch (err) {
    // No tables yet, the daily allowance used up, or the database down. The next minute tries again.
    console.warn('Notifications: run ended early.', err?.message);
  }
}

// Send to the browsers that have waited longest.
//
// A browser's row changes before its message is sent, and only if nothing changed it since it was read. So
// nothing can send a message twice, neither a run that overlaps nor one that starts again after being cut
// off; the price is that a run cut off at that moment loses up to CHUNK messages. A message known to have
// failed is put back.
async function run(db) {
  const now = seconds();
  const s = await db.prepare('SELECT (SELECT swept FROM push_state WHERE id = 1) AS swept, EXISTS (SELECT 1 FROM push_times WHERE due <= ?1) AS due').bind(now).first();
  if (s.swept !== null && s.swept !== today()) {
    await db.batch([
      db.prepare('DELETE FROM push_device WHERE used < ?1').bind(today() - KEEP_DAYS),
      db.prepare('UPDATE push_state SET swept = ?1 WHERE id = 1').bind(today()),
    ]);
  }
  if (!s.due) return;
  const key = await loadKey(db), slow = new Map();
  if (!key) return;

  for (let i = 0; i < CHUNKS; i++) {
    const rows = (await db.prepare(`SELECT d.n, d.endpoint, d.p256dh, d.auth, d.ids, t.times, t.known, t.tries, t.rev FROM push_times t JOIN push_device d ON d.n = t.n WHERE t.due <= ?1 ORDER BY t.due LIMIT ${CHUNK}`).bind(now).all()).results;
    if (!rows.length) return;
    const jobs = rows.map(d => {
      const known = parse(d.known, {}), list = pending(parse(d.times, []), known, d.ids, now);
      const news = list.filter(t => t[2] + SETTLE <= now), before = {};
      for (const [id, episode] of news) {
        before[id] ??= known[id][0];
        known[id] = [Math.max(known[id][0], episode), known[id][1]];
      }
      const rest = pending(list, known, d.ids, now);
      return { d, news, before, claim: db.prepare('UPDATE push_times SET times = ?1, known = ?2, due = ?3, wait = 0, rev = rev + 1 WHERE n = ?4 AND rev = ?5').bind(JSON.stringify(rest), JSON.stringify(known), nextDue(rest, 0), d.n, d.rev) };
    });
    const claimed = await db.batch(jobs.map(j => j.claim));

    await Promise.allSettled(jobs.filter((j, k) => claimed[k].meta.changes && j.news.length).map(async ({ d, news, before }) => {
      const { origin } = new URL(d.endpoint), hold = slow.get(origin);
      const got = hold ? { result: 'later', wait: hold } : await send(key, d, message(news), TTL);
      if (got.slow) slow.set(got.slow, Math.max(got.wait, 300));
      if (got.result === 'gone') await db.prepare('DELETE FROM push_device WHERE n = ?1 AND endpoint = ?2').bind(d.n, d.endpoint).run();
      else if (got.result === 'later' && d.tries < MAX_TRIES) await putBack(db, d, news, before, now + Math.max(Math.ceil(got.wait || 0), 300 * 2 ** d.tries));
      else if (d.tries) await db.prepare('UPDATE push_times SET tries = 0 WHERE n = ?1').bind(d.n).run();
    }));
    // Long lists take their share of the CPU time too. The rest gets the next minute.
    if (rows.reduce((n, d) => n + d.ids.length + d.times.length, 0) > 40000) return;
  }
}

const putBack = (db, d, news, before, wait) => change(db, 'd.n = ?1', [d.n], ({ times, known }) => {
  for (const id in before) if (known[id]) known[id] = [Math.min(known[id][0], before[id]), known[id][1]];
  const has = new Set(times.map(t => `${t[0]} ${t[1]}`));
  return { times: [...news.filter(t => !has.has(`${t[0]} ${t[1]}`)), ...times], known, wait, tries: d.tries + 1 };
});

// { t: 'new', n: shows, list: [[id, first episode, last episode, '']] }, latest first. The service worker has
// the titles. At most ten shows, which stays under the 4 KB that push services take.
function message(news) {
  const shows = new Map();
  for (const [id, episode] of [...news].sort((a, b) => a[2] - b[2])) {
    const r = shows.get(id);
    shows.delete(id);
    shows.set(id, r ? [Math.min(r[0], episode), Math.max(r[1], episode)] : [episode, episode]);
  }
  return { t: 'new', n: shows.size, list: [...shows].reverse().slice(0, 10).map(([id, r]) => [id, ...r, '']) };
}
