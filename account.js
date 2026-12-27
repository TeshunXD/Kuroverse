// Accounts: a username and password on top of sync (see worker.js and public/src/js/account.js).
//
// An account holds a person's sync code, so any browser that logs in gets the same data. The code arrives
// here already encrypted. The browser turns the password into two values: one it sends, to prove who it is,
// and one it keeps, which is the key. A browser that is logged in has a random token in an HttpOnly cookie;
// this side stores only its hash, next to a copy of the code encrypted with a key made from the token. So the
// database alone opens nothing. While answering a logged-in browser the running Worker does hold the token.

const DAY = 86400000;
const KEEP_DAYS = 400;                  // accounts and sessions not used for this long are removed, as with sync
const NEW_PER_DAY = 300;                // new accounts per day, everyone together
const NEW_PER_ADDRESS = 10;             // of which from one address
const DB_FULL = 400 * 1024 * 1024;      // as in worker.js
const MAX_SESSIONS = 50;                // per account; the ones unused longest go first
const MAX_BODY = 8192;
const COOKIE = '__Host-kv_session';
const MARK = 'kv_in';                   // readable by the page: "there is a session", so it knows to ask for it

// Guesses per 15 minutes. One address can't use up an account's allowance, so it can't lock its owner out,
// and someone with many addresses can only block logging in with the password: the recovery code still works,
// and so does every browser that is already logged in.
const WINDOW = 15 * 60000;
const PER_ADDRESS = 20, PER_ADDRESS_AND_NAME = 6, PER_NAME = 40;

const today = () => Math.floor(Date.now() / DAY);
const enc = new TextEncoder();
const hex = u8 => [...u8].map(b => b.toString(16).padStart(2, '0')).join('');
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async text => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text))));
const hashed = (salt, value) => sha(`${salt}\n${value}`);
const sessionId = token => sha(`kuroverse session id\n${token}`);

// Compares every character, so the time taken says nothing about where two hashes differ.
function same(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

// The key that opens a session's copy of the sync code. account.js in the browser makes the same one.
async function sessionKey(token) {
  const base = await crypto.subtle.importKey('raw', enc.encode(token), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('kuroverse session key') }, base, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

const answer = (body, status = 200, cookies = []) => {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  cookies.forEach(c => headers.append('Set-Cookie', c));
  return new Response(JSON.stringify(body), { status, headers });
};
const fail = (error, status, cookies) => answer({ error }, status, cookies);

const cookiesFor = token => {
  const how = `; Path=/; Max-Age=${KEEP_DAYS * 86400}; Secure; SameSite=Lax`;
  return [`${COOKIE}=${token}${how}; HttpOnly`, `${MARK}=1${how}`];
};
const NO_COOKIES = [`${COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax; HttpOnly`, `${MARK}=; Path=/; Max-Age=0; Secure; SameSite=Lax`];

/* ---------- checking what comes in ---------- */
const is = {
  user: v => typeof v === 'string' && /^[A-Za-z0-9_-]{3,20}$/.test(v),
  secret: v => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v),        // 32 bytes
  wrap: v => typeof v === 'string' && /^[A-Za-z0-9+/]{40,200}={0,2}$/.test(v),
  extra: v => v === null || (typeof v === 'string' && /^[A-Za-z0-9+/]{40,1000}={0,2}$/.test(v)),
  version: v => v === null || (Number.isSafeInteger(v) && v > 0),
};
const RESET = { login: is.secret, pw_wrap: is.wrap, rec: is.secret, rec_wrap: is.wrap, token: is.secret, wrap: is.wrap, extra: is.extra, old: is.secret, version: is.version };
const SHAPES = {
  signup: { user: is.user, login: is.secret, pw_wrap: is.wrap, rec: is.secret, rec_wrap: is.wrap, token: is.secret, wrap: is.wrap, extra: is.extra },
  login: { user: is.user, login: is.secret, token: is.secret },
  keep: { wrap: is.wrap },
  extra: { extra: is.extra },
  logout: {},
  change: { ...RESET, now: is.secret, },
  recover: { user: is.user, code: is.secret },
  reset: { ...RESET, user: is.user, code: is.secret },
  delete: { now: is.secret, old: is.secret },
};
const fits = (body, shape) => !!body && typeof body === 'object' && !Array.isArray(body) && Object.entries(shape).every(([k, ok]) => Object.hasOwn(body, k) && ok(body[k]));

/* ---------- limits ---------- */
let salted = { day: 0, salt: '' };
async function daySalt(db) {
  const day = today();
  if (salted.day === day) return salted.salt;
  const read = () => db.prepare('SELECT salt FROM account_day WHERE day = ?1').bind(day).first();
  let row = await read();
  if (!row) {
    await db.prepare('INSERT INTO account_day (day, n, salt) VALUES (?1, 0, ?2) ON CONFLICT (day) DO NOTHING').bind(day, random(16)).run();
    row = await read();
  }
  salted = { day, salt: row.salt };
  return row.salt;
}

// An IPv6 customer has a whole /64, so that counts as one address.
function address(request) {
  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::'), a = head.split(':'), b = tail ? tail.split(':') : [];
  return (tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b]).slice(0, 4).join(':');
}

// Count one attempt. False when there have been too many; those aren't counted, and write nothing.
async function count(db, key, max, ms) {
  const now = Date.now();
  const row = await db.prepare(`INSERT INTO account_try (id, n, until) VALUES (?1, 1, ?3)
    ON CONFLICT (id) DO UPDATE SET n = CASE WHEN until < ?4 THEN 1 ELSE n + 1 END, until = CASE WHEN until < ?4 THEN ?3 ELSE until END
    WHERE until < ?4 OR n < ?2 RETURNING n`).bind(key, max, now + ms, now).first();
  return !!row;
}

// Counted before the check, so sending many at once doesn't help. A right answer gives the attempt back.
// Unknown names are counted the same way. The name's own limit is for passwords tried from outside.
async function attempt(db, request, name, how) {
  const salt = await daySalt(db), ip = address(request);
  const keys = [[await hashed(salt, `ip ${ip}`), PER_ADDRESS], [await hashed(salt, `both ${how} ${name} ${ip}`), PER_ADDRESS_AND_NAME]];
  if (how === 'password') keys.push([await hashed(salt, `name ${name}`), PER_NAME]);
  for (const [key, max] of keys) if (!await count(db, key, max, WINDOW)) return null;
  return () => db.batch(keys.map(([key]) => db.prepare('UPDATE account_try SET n = n - 1 WHERE id = ?1 AND n > 0').bind(key)));
}

let sweptOn = 0;
async function sweep(db) {
  if (sweptOn === today()) return;
  sweptOn = today();
  try {
    await db.batch([
      db.prepare('DELETE FROM account_session WHERE used < ?1').bind(today() - KEEP_DAYS),
      db.prepare('DELETE FROM account WHERE used < ?1').bind(today() - KEEP_DAYS),
      db.prepare('DELETE FROM account_try WHERE until < ?1').bind(Date.now()),
      db.prepare('DELETE FROM account_day WHERE day < ?1').bind(today() - 2),
    ]);
  } catch { sweptOn = 0; }
}

/* ---------- requests ---------- */
export async function handleAccount(request, env, ctx, url, { allow, readBody }) {
  const act = url.pathname === '/api/account' ? '' : url.pathname.slice('/api/account/'.length);
  const origin = request.headers.get('Origin'), site = request.headers.get('Sec-Fetch-Site');
  if ((origin && origin !== url.origin) || (site && site !== 'same-origin')) return fail('forbidden', 403);
  if (act && !Object.hasOwn(SHAPES, act)) return fail('not found', 404);
  if (request.method !== (act ? 'POST' : 'GET')) return fail('method not allowed', 405);
  if (act && !origin) return fail('forbidden', 403);           // browsers always send it with a POST

  const db = env.DB;
  if (!db) return fail('unavailable', 503);
  if (!allow('a' + (request.headers.get('CF-Connecting-IP') || ''), 90, 60000)) return fail('busy', 429);

  let body = null;
  if (act) {
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get('Content-Type') || '')) return fail('json only', 415);
    const text = await readBody(request, MAX_BODY);
    if (text === null) return fail('too large', 413);
    try { body = JSON.parse(text); } catch {}
    if (!fits(body, SHAPES[act])) return fail('bad request', 400);
  }

  const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(request.headers.get('Cookie') || '')?.[1];
  try {
    ctx.waitUntil(sweep(db));
    return await ACTIONS[act]({ db, request, ctx, body, token });
  } catch {
    // Tables missing, over the daily allowance, or down. Nothing about the request is logged.
    return fail('unavailable', 503);
  }
}

// The account the cookie belongs to, or null.
async function current(db, token) {
  if (!token) return null;
  const sid = await sessionId(token);
  const row = await db.prepare(`SELECT a.*, s.wrap AS wrap, s.used AS seen FROM account_session s JOIN account a ON a.id = s.account
    WHERE s.id = ?1 AND s.used >= ?2`).bind(sid, today() - KEEP_DAYS).first();
  return row && { ...row, sid };
}

// Checks a password's or recovery code's value. Takes the same steps whether or not the name exists.
async function prove(c, name, value, how = 'password') {
  const byCode = how === 'code', giveBack = await attempt(c.db, c.request, name, how);
  if (!giveBack) return { error: fail('slow', 429) };
  const row = await c.db.prepare('SELECT * FROM account WHERE name = ?1').bind(name).first();
  const right = same(await hashed(row ? row[byCode ? 'rec_salt' : 'salt'] : '0', value), row ? row[byCode ? 'rec' : 'login'] : '0'.repeat(64));
  if (!row || !right) return { error: fail('wrong', 401) };
  c.ctx.waitUntil(giveBack().catch(() => {}));
  return { row };
}

const addSession = (db, id, account, wrap) => db.prepare('INSERT INTO account_session (id, account, wrap, used) VALUES (?1, ?2, ?3, ?4)').bind(id, account, wrap, today());

const ACTIONS = {
  // Who is logged in here. Asked for on a visit, so this also renews the cookie.
  async ''({ db, token, ctx }) {
    if (!token) { await db.prepare('SELECT 1 FROM account LIMIT 1').first(); return answer({ user: null }, 200, NO_COOKIES); }
    const me = await current(db, token);
    if (!me) return answer({ user: null }, 200, NO_COOKIES);
    if (Math.min(me.seen, me.used) < today() - 6) ctx.waitUntil(db.batch([
      db.prepare('UPDATE account_session SET used = ?1 WHERE id = ?2').bind(today(), me.sid),
      db.prepare('UPDATE account SET used = ?1 WHERE id = ?2').bind(today(), me.id),
    ]).catch(() => {}));
    return answer({ user: me.shown, id: me.id, wrap: me.wrap, key: await sessionKey(token), extra: me.extra }, 200, cookiesFor(token));
  },

  async signup({ db, request, body }) {
    const name = body.user.toLowerCase();
    if (await db.prepare('SELECT 1 FROM account WHERE name = ?1').bind(name).first()) return fail('taken', 409);
    const key = await hashed(await daySalt(db), `new ${address(request)}`);
    if (!await count(db, key, NEW_PER_ADDRESS, DAY)) return fail('slow', 429);
    const made = await db.prepare('UPDATE account_day SET n = n + 1 WHERE day = ?1 AND n < ?2 RETURNING n').bind(today(), NEW_PER_DAY).all();
    if (!made.results.length || made.meta.size_after > DB_FULL) return fail('full', 503);

    const id = random(16), salt = random(16), recSalt = random(16), sid = await sessionId(body.token);
    const [added] = await db.batch([
      db.prepare(`INSERT INTO account (id, name, shown, salt, login, pw_wrap, rec_salt, rec, rec_wrap, extra, used)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) ON CONFLICT (name) DO NOTHING`)
        .bind(id, name, body.user, salt, await hashed(salt, body.login), body.pw_wrap, recSalt, await hashed(recSalt, body.rec), body.rec_wrap, body.extra, today()),
      db.prepare('INSERT INTO account_session (id, account, wrap, used) SELECT ?1, id, ?3, ?4 FROM account WHERE id = ?2').bind(sid, id, body.wrap, today()),
    ]);
    if (!added.meta.changes) return fail('taken', 409);
    return answer({ user: body.user, id }, 201, cookiesFor(body.token));
  },

  // The browser needs the answer to open the code, so it sends the session's copy of it afterwards (keep).
  async login(c) {
    const { db, body, token } = c, { row, error } = await prove(c, body.user.toLowerCase(), body.login);
    if (error) return error;
    await db.batch([
      ...(token ? [db.prepare('DELETE FROM account_session WHERE id = ?1').bind(await sessionId(token))] : []),
      db.prepare('DELETE FROM account_session WHERE id IN (SELECT id FROM account_session WHERE account = ?1 ORDER BY used DESC, rowid DESC LIMIT -1 OFFSET ?2)').bind(row.id, MAX_SESSIONS - 1),
      addSession(db, await sessionId(body.token), row.id, null),
      db.prepare('UPDATE account SET used = ?1 WHERE id = ?2').bind(today(), row.id),
    ]);
    return answer({ user: row.shown, id: row.id, pw_wrap: row.pw_wrap, extra: row.extra }, 200, cookiesFor(body.token));
  },

  async keep({ db, body, token }) {
    const done = token && await db.prepare('UPDATE account_session SET wrap = ?1 WHERE id = ?2 AND wrap IS NULL').bind(body.wrap, await sessionId(token)).run();
    return done?.meta.changes ? answer({ ok: true }) : fail('no_session', 401);
  },

  async extra({ db, body, token }) {
    const done = token && await db.prepare('UPDATE account SET extra = ?1 WHERE id = (SELECT account FROM account_session WHERE id = ?2)').bind(body.extra, await sessionId(token)).run();
    return done?.meta.changes ? answer({ ok: true }) : fail('no_session', 401);
  },

  async logout({ db, token }) {
    if (token) await db.prepare('DELETE FROM account_session WHERE id = ?1').bind(await sessionId(token)).run();
    return answer({ ok: true }, 200, NO_COOKIES);
  },

  // A new password, or the same one again to log out every other browser. Needs the current password.
  async change(c) {
    const me = await current(c.db, c.token);
    if (!me) return fail('no_session', 401);
    const { row, error } = await prove(c, me.name, c.body.now, 'inside');
    return error || replace(c, row);
  },

  async recover(c) {
    const { row, error } = await prove(c, c.body.user.toLowerCase(), c.body.code, 'code');
    return error || answer({ rec_wrap: row.rec_wrap, extra: row.extra });
  },

  async reset(c) {
    const { row, error } = await prove(c, c.body.user.toLowerCase(), c.body.code, 'code');
    return error || replace(c, row);
  },

  async delete(c) {
    const { db, body } = c, me = await current(db, c.token);
    if (!me) return fail('no_session', 401);
    const { error } = await prove(c, me.name, body.now, 'inside');
    if (error) return error;
    await db.batch([
      db.prepare('DELETE FROM account_session WHERE account = ?1').bind(me.id),
      db.prepare('DELETE FROM account WHERE id = ?1').bind(me.id),
      db.prepare('DELETE FROM sync WHERE id = ?1').bind(await sha(body.old)),
    ]);
    return answer({ ok: true }, 200, NO_COOKIES);
  },
};

// Logging out other browsers has to do more than end their sessions, since each has the sync code. So the
// browser has moved the data to a new code. Here the account switches to that and the old copy goes, all or
// nothing, and only if the old copy is still the one the browser read and nobody else did this meanwhile.
async function replace({ db, body }, row) {
  const old = await sha(body.old), salt = random(16), recSalt = random(16);
  const done = 'EXISTS (SELECT 1 FROM account WHERE id = ?1 AND pw_wrap = ?2)';
  const [changed] = await db.batch([
    db.prepare(`UPDATE account SET salt = ?2, login = ?3, pw_wrap = ?4, rec_salt = ?5, rec = ?6, rec_wrap = ?7, extra = ?8, used = ?9
      WHERE id = ?1 AND salt = ?10 AND (SELECT version FROM sync WHERE id = ?11) IS ?12`)
      .bind(row.id, salt, await hashed(salt, body.login), body.pw_wrap, recSalt, await hashed(recSalt, body.rec), body.rec_wrap, body.extra, today(), row.salt, old, body.version),
    db.prepare(`DELETE FROM sync WHERE id = ?3 AND ${done}`).bind(row.id, body.pw_wrap, old),
    db.prepare(`DELETE FROM account_session WHERE account = ?1 AND ${done}`).bind(row.id, body.pw_wrap),
    db.prepare(`INSERT INTO account_session (id, account, wrap, used) SELECT ?3, ?1, ?4, ?5 WHERE ${done}`).bind(row.id, body.pw_wrap, await sessionId(body.token), body.wrap, today()),
  ]);
  if (!changed.meta.changes) return fail('changed', 409);
  return answer({ user: row.shown, id: row.id }, 200, cookiesFor(body.token));
}
