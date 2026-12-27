// Sync between devices.
//
// A device that syncs has a random code. It is typed in by hand, or comes with an account (account.js). Two values are derived from it in the browser: a credential,
// which the server knows only as a hash, and an encryption key, which never leaves the device.
//
// The page always works from the normal localStorage data (store.js). Next to it this file keeps a
// record of the same shows and history where every value also has the time it last changed, and
// removed things stay as "removed at". After each change here, observe() compares the two and stamps
// what differs. Combining two records takes the later of each value, so any two devices end up with
// the same result in any order, and an older copy can't undo a removal.
const Sync = (() => {
  const STATE = 'kv_sync';        // { code, okAt, skew, err, tries } while on, { gone } after the server copy went away
  const RECORD = 'kv_syncdoc';    // { tag, acct, ver, n, sent, stopped, doc }: n counts local changes, sent is the last one uploaded
  const API = '/api/sync';
  // Format 2 is the same, but holds things that versions from before list imports would undo: they keep only
  // 500 titles of history, and turn an automatic On hold or Dropped into Watching. They leave format 2 alone.
  const FORMAT = 2;
  const MAX = { shows: 10000, eps: 5000, ep: 20000, stamp: 4e12, bytes: 24 * 1024 * 1024, upload: 1000000 }; // upload: SYNC_MAX in worker.js
  const KEEP_REMOVED = 400 * 86400000;      // how long "removed" is remembered
  const SOON = 3000;                        // upload this long after a change
  const WATCHING = 5 * 60 * 1000;           // or this long while an episode plays, which saves every 5 seconds
  const KEEPALIVE_MAX = 60000;              // browsers allow about 64 KB for a request that outlives its page

  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  const emptyDoc = () => ({ f: 1, shows: {}, hist: {} });
  function setFormat(doc) {
    let n = 0;
    for (const id in doc.hist) { const E = doc.hist[id]; if (E.c || E.u.length || Object.keys(E.e).length) n++; }
    doc.f = n > 500 || Object.values(doc.shows).some(s => !s[2] && (s[4] === 'hold' || s[4] === 'dropped')) ? 2 : 1;
    return doc;
  }

  /* ---------- the record ----------
     shows: { [id]: [inList, at, chosenStatus, at, autoStatus, at] }
     hist:  { [id]: { x, u, e, c, h } }
       x  history removed at
       u  [[n, at], ...]   episodes 1..n were marked watched in one go
       e  { [ep]: [t, d, at, state, at] }   state: 1 watched, 2 marked unwatched, 0 neither
       c  [ep, lastWatched, at]   where Continue picks up
       h  hidden from Continue watching at; playing again makes c newer, which shows it again */

  const wins = (a, aAt, b, bAt) => bAt > aAt || (bAt === aAt && String(b) > String(a));
  const newest = E => Math.max(E.x, E.h, E.c ? E.c[2] : 0, ...E.u.map(r => r[1]), ...Object.values(E.e).map(e => Math.max(e[2], e[4])));
  const noHist = () => ({ x: 0, u: [], e: {}, c: null, h: 0 });

  // Keep a run only if no longer run is at least as new. Longest first, so times go up.
  function runs(list) {
    const out = [];
    for (const r of [...list].sort((a, b) => b[0] - a[0] || b[1] - a[1])) if (!out.length || r[1] > out[out.length - 1][1]) out.push(r);
    return out;
  }

  function runAt(E, n) {
    let at = 0;
    for (const r of E.u) if (r[0] >= n) at = r[1];
    return at;
  }

  function stateOf(E, n) {
    const run = runAt(E, n), e = E.e[n];
    if (e && e[4] && e[4] >= run) return e[3];
    return run ? 1 : 0;
  }

  // Forget everything from before the history was removed.
  function trim(E) {
    if (!E.x) return E;
    E.u = E.u.filter(r => r[1] > E.x);
    if (E.c && E.c[2] <= E.x) E.c = null;
    if (E.h <= E.x) E.h = 0;
    for (const [n, e] of Object.entries(E.e)) {
      if (e[2] <= E.x) e[0] = e[1] = e[2] = 0;
      if (e[4] <= E.x) e[3] = e[4] = 0;
      if (!e[2] && !e[4]) delete E.e[n];
    }
    return E;
  }

  function mergeHist(a, b) {
    const eps = {};
    for (const n of Object.keys({ ...a.e, ...b.e })) {
      const p = a.e[n] || [0, 0, 0, 0, 0], q = b.e[n] || [0, 0, 0, 0, 0];
      const pos = wins([p[0], p[1]], p[2], [q[0], q[1]], q[2]) ? q : p, st = wins(p[3], p[4], q[3], q[4]) ? q : p;
      eps[n] = [pos[0], pos[1], pos[2], st[3], st[4]];
    }
    const c = !a.c ? b.c : !b.c ? a.c : wins([a.c[0], a.c[1]], a.c[2], [b.c[0], b.c[1]], b.c[2]) ? b.c : a.c;
    return trim({ x: Math.max(a.x, b.x), u: runs([...a.u, ...b.u]).map(r => [...r]), e: eps, c: c && [...c], h: Math.max(a.h, b.h) });
  }

  function mergeShow(a, b) {
    const out = [];
    for (const i of [0, 2, 4]) { const p = wins(a[i], a[i + 1], b[i], b[i + 1]) ? b : a; out.push(p[i], p[i + 1]); }
    return out;
  }

  // Combine two records. The result doesn't depend on the order, and combining twice changes nothing.
  function merge(a, b) {
    const old = now() - KEEP_REMOVED, out = emptyDoc();
    for (const id of Object.keys({ ...a.shows, ...b.shows })) {
      const s = mergeShow(a.shows[id] || b.shows[id], b.shows[id] || a.shows[id]);
      if (s[0] || s[2] || s[4] || Math.max(s[1], s[3], s[5]) > old) out.shows[id] = s;
    }
    for (const id of Object.keys({ ...a.hist, ...b.hist })) {
      const E = mergeHist(a.hist[id] || noHist(), b.hist[id] || noHist());
      if (E.c || E.u.length || Object.keys(E.e).length || E.x > old) out.hist[id] = E;
    }
    return setFormat(out);
  }

  // The part of store.js's data one record entry stands for, or null for a removed one.
  function toShow(s) {
    if (!s) return null;
    if (s[2]) return { w: s[0], s: s[2], m: 1, at: s[3] };
    if (s[4]) return { w: s[0], s: s[4], m: 0, at: s[5] };
    return s[0] ? { w: 1, s: 'planned', m: 0, at: s[1] } : null;
  }

  function toEntry(E) {
    if (!E) return null;
    const last = E.u[0]?.[0] || 0, eps = {};
    let upto = last;
    for (const n of Object.keys(E.e)) if (+n <= upto && stateOf(E, +n) === 0) upto = n - 1;
    for (const n of Object.keys(E.e)) {
      const [t, d] = E.e[n], s = stateOf(E, +n);
      if (s === 2) eps[n] = { t, d, u: 1 };
      else if (s === 1 && d) eps[n] = t / d < FINISHED_AT ? { t, d, w: 1 } : { t, d };
      else if (s === 1 && +n > upto) eps[n] = { t: 1, d: 1 };
      else if (!s && d) eps[n] = { t, d };
    }
    for (let n = upto + 1; n <= last; n++) if (!E.e[n]) eps[n] = { t: 1, d: 1 };
    const out = { ep: E.c?.[0] || 0, at: E.c?.[1] || 0, eps };
    if (upto) out.upto = upto;
    const top = Store._tidy(out);
    if (!out.upto && !Object.keys(eps).length) return null;
    if (!out.ep || (!eps[out.ep] && out.ep > (out.upto || 0))) out.ep = top || Math.max(...Object.keys(eps).map(Number));
    if (E.h && E.h >= (E.c?.[2] || 0)) out.hidden = true;
    return out;
  }

  // A whole record as the data store.js and backup.js use.
  function toData(doc) {
    const status = {}, progress = {}, list = [];
    for (const [id, s] of Object.entries(doc.shows)) {
      const v = toShow(s);
      if (!v) continue;
      status[id] = { s: v.s, m: v.m, at: v.at };
      if (v.w) list.push([Number(id), s[1]]);
    }
    for (const [id, E] of Object.entries(doc.hist)) { const e = toEntry(E); if (e) progress[id] = e; }
    return { watchlist: list.sort((a, b) => a[1] - b[1]).map(r => r[0]), status, progress };
  }

  // Bring the record up to date with `data`, stamping what differs. Returns true when anything did.
  // With `only`, a set of ids, other titles are left alone.
  // Changes noticed as they happen are stamped with the time now. For ones made while this device wasn't
  // syncing, `since` is given: they get the time store.js saved with them, or `since` where it has none.
  function record(doc, data, since, only) {
    let changed = false;
    const t = now();
    // Always later than what is already known about the title, even if another device's clock is ahead.
    const stamp = (at, known) => Math.max(known + 1, since === undefined ? t : at ? Math.min(at + skew(), t) : since);

    const inList = new Set(data.watchlist.map(String));
    for (const id of only || new Set([...Object.keys(doc.shows), ...Object.keys(data.status), ...inList])) {
      const w = inList.has(id) ? 1 : 0, L = data.status[id] || (w ? { s: 'planned', m: 0 } : null);
      const s = doc.shows[id], R = toShow(s) || { w: 0, s: null, m: 0 };
      if (R.w === w && R.s === (L?.s || null) && R.m === (L?.m || 0)) {
        // While sync was off it may have been changed and set back, or imported again. That is newer than
        // what another device did in between.
        const at = since === undefined || !L ? 0 : Math.min((L.at || 0) + skew(), t);
        if (at > Math.max(since, s[1], s[3], s[5])) {
          doc.shows[id] = s.map((v, i) => ((w && i === 1) || i === (L.m ? 3 : 5) ? at : v));
          changed = true;
        }
        continue;
      }
      const next = s ? [...s] : [0, 0, null, 0, null, 0];
      const T = stamp(L?.at, Math.max(next[1], next[3], next[5]));
      if (!L) next.splice(0, 6, 0, T, null, T, null, T);
      else {
        if (R.w !== w) { next[0] = w; next[1] = T; }
        if (L.m) { if (!R.m || R.s !== L.s) { next[2] = L.s; next[3] = T; } }
        else {
          if (R.m) { next[2] = null; next[3] = T; }
          if (R.m || R.s !== L.s) { next[4] = L.s; next[5] = T; }
        }
      }
      doc.shows[id] = next;
      changed = true;
    }

    const pruned = Store.pruned(data.progress);
    // An import keeps the date from the list. That is when the title was last watched, so where Continue
    // picks up there doesn't beat something watched later on another device.
    const placed = (at, known, T) => (since === undefined ? Math.max(known + 1, Math.min((at || 0) + skew(), t)) : T);
    for (const id of only || new Set([...Object.keys(doc.hist), ...Object.keys(data.progress)])) {
      const L = data.progress[id];
      if (recordTitle(doc, id, L, { stamp, placed, pruned, later: since !== undefined })) changed = true;
    }
    if (changed) setFormat(doc);
    return changed;
  }

  function recordTitle(doc, id, L, { stamp, placed, pruned, later }) {
    const E = doc.hist[id] || noHist(), R = toEntry(E), known = newest(E);
    if (!L) {
      if (!R) return false;
      // store.js drops the oldest titles past its limit. That isn't the user removing them, so anything
      // newer elsewhere still counts.
      E.x = pruned(R) ? known : stamp(0, known);
      trim(E);
      return true;
    }
    const T = stamp(!R || L.at > R.at ? L.at : 0, known);
    let changed = false;
    const lu = L.upto || 0, ru = R?.upto || 0;
    // An import made while sync was off counts from then, not from the list's dates, even where it only
    // brought back what the record already had.
    if (lu > ru || (later && lu && L.ua > runAt(E, lu))) { E.u = runs([...E.u, [lu, L.ua ? stamp(Math.max(L.ua, L.at), known) : T]]); changed = true; }
    const eps = new Set([...Object.keys(L.eps), ...Object.keys(R?.eps || {})].map(Number));
    for (let n = lu + 1; n <= ru; n++) eps.add(n);
    for (const n of eps) {
      const l = L.eps[n], r = R?.eps[n];
      const pos = (l?.t || 0) !== (r?.t || 0) || (l?.d || 0) !== (r?.d || 0);
      const want = l?.u ? 2 : Store._recSeen(l) || n <= lu ? 1 : 0, have = stateOf(E, n);
      // Watching an episode to the end counts as watching it again, even if it already was.
      const again = pos && want === 1 && l?.d && l.t / l.d >= FINISHED_AT;
      // "Marked unwatched" past the furthest watched episode is dropped by store.js; that's no change.
      const state = want !== have && !(want === 0 && have === 2 && !r?.u);
      if (!pos && !state) continue;
      const e = E.e[n] = E.e[n] || [0, 0, 0, 0, 0];
      if (pos) { e[0] = l?.t || 0; e[1] = l?.d || 0; e[2] = T; }
      if (state || again) { e[3] = want; e[4] = T; }
      changed = true;
    }
    const moved = !R || (L.ep !== R.ep && L.ep !== E.c?.[0]) || L.at > R.at;
    if (moved || (!L.hidden && R.hidden)) { E.c = [L.ep, L.at, !R || L.at > R.at ? placed(L.at, known, T) : T]; changed = true; }
    if (L.hidden && !(E.h && E.h >= (E.c?.[2] || 0))) { E.h = Math.max(T, E.c?.[2] || 0); changed = true; }
    if (changed) doc.hist[id] = E;
    return changed;
  }

  // A record from the server was written by someone with the code, but it is still checked and rebuilt.
  // What it stands for goes through backup.js's checks too before it is stored.
  function check(raw) {
    if (!isObj(raw) || !Number.isInteger(raw.f)) throw problem('damaged');
    if (raw.f > FORMAT) throw problem('newer');
    if (raw.f < 1 || !isObj(raw.shows) || !isObj(raw.hist)) throw problem('damaged');
    const at = v => int(v, MAX.stamp), out = emptyDoc(), idOk = id => /^[1-9]\d{0,8}$/.test(id);
    const status = v => v === null || STATUSES_ORDER.includes(v);
    for (const [id, s] of Object.entries(raw.shows).slice(0, MAX.shows * 2)) {
      if (idOk(id) && Array.isArray(s) && (s[0] === 0 || s[0] === 1) && at(s[1]) && status(s[2]) && at(s[3]) && status(s[4]) && at(s[5])) out.shows[id] = s.slice(0, 6);
    }
    const epOk = n => /^[1-9]\d{0,4}$/.test(n) && n <= MAX.ep;
    for (const [id, r] of Object.entries(raw.hist).slice(0, MAX.shows * 2)) {
      if (!idOk(id) || !isObj(r)) continue;
      const E = noHist();
      if (at(r.x)) E.x = r.x;
      if (at(r.h)) E.h = r.h;
      if (Array.isArray(r.c) && epOk(String(r.c[0])) && int(r.c[1], MAX.stamp) && at(r.c[2])) E.c = r.c.slice(0, 3);
      if (Array.isArray(r.u)) E.u = runs(r.u.slice(0, 50).filter(u => Array.isArray(u) && epOk(String(u[0])) && at(u[1]) && u[1]).map(u => u.slice(0, 2)));
      for (const [n, e] of Object.entries(isObj(r.e) ? r.e : {}).slice(0, MAX.eps)) {
        if (epOk(n) && Array.isArray(e) && int(e[0], 1e6) && int(e[1], 1e6) && at(e[2]) && [0, 1, 2].includes(e[3]) && at(e[4])) E.e[n] = e.slice(0, 5);
      }
      out.hist[id] = E;
    }
    return merge(out, emptyDoc());
  }

  /* ---------- code, credential, encryption ---------- */
  // 26 random characters of 5 bits each (130 bits), then 2 that catch typing mistakes.
  const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const sum = body => { let s = 0; for (const c of body) s = (s * 32 + LETTERS.indexOf(c) + 1) % 1021; return LETTERS[s >> 5] + LETTERS[s & 31]; };
  const pretty = code => code.match(/.{4}/g).join('-');
  const link = code => `${location.origin}${location.pathname}#/sync/${pretty(code)}`;

  function newCode() {
    const body = [...crypto.getRandomValues(new Uint8Array(26))].map(b => LETTERS[b & 31]).join('');
    return body + sum(body);
  }

  // Accepts any case and spacing, a whole link, and letters that look like digits. Null when it can't be a code.
  function readCode(text) {
    const c = String(text).slice(0, 500).replace(/^.*#\/sync\//s, '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    return c.length === 28 && [...c].every(ch => LETTERS.includes(ch)) && sum(c.slice(0, 26)) === c.slice(26) ? c : null;
  }

  const supported = () => !!(window.crypto?.subtle && window.CompressionStream && window.DecompressionStream);
  const bytes = s => new TextEncoder().encode(s);
  const AAD = bytes('kuroverse sync 1');

  const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
  const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  let derived = null;
  async function keys(code) {
    if (derived?.code === code) return derived;
    const base = await crypto.subtle.importKey('raw', bytes(code), 'HKDF', false, ['deriveBits', 'deriveKey']);
    const how = info => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: bytes(info) });
    const id = new Uint8Array(await crypto.subtle.deriveBits(how('kuroverse sync credential'), base, 256));
    const key = await crypto.subtle.deriveKey(how('kuroverse sync encryption'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const cred = toB64(id).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    // Recognises "the same code as before" without keeping the code.
    const tag = toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes('tag ' + cred)))).slice(0, 24);
    return (derived = { code, cred, key, tag });
  }

  async function encode(doc, key) {
    const zipped = await new Response(new Blob([JSON.stringify(doc)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, zipped));
    const out = new Uint8Array(12 + sealed.length);
    out.set(iv);
    out.set(sealed, 12);
    const text = toB64(out);
    if (text.length > MAX.upload) throw problem('big');
    return text;
  }

  async function decode(data, key) {
    let raw;
    try {
      const all = fromB64(data);
      const zipped = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: AAD }, key, all.subarray(12));
      const reader = new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
      const parts = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((size += value.length) > MAX.bytes) { reader.cancel(); throw 0; }
        parts.push(value);
      }
      raw = JSON.parse(await new Blob(parts).text());
    } catch { throw problem('damaged'); }
    return check(raw);
  }

  /* ---------- what's saved on this device ---------- */
  const readJson = key => { try { const v = JSON.parse(localStorage.getItem(key)); return isObj(v) ? v : null; } catch { return null; } };
  const tell = () => document.dispatchEvent(new CustomEvent('sync'));
  let busy = false;

  const state = () => readJson(STATE) || {};
  const isOn = () => !!state().code;
  function setState(change) {
    try { localStorage.setItem(STATE, JSON.stringify({ ...state(), ...change })); } catch {}
    tell();
  }

  // Server time minus this device's clock, used when the clock is clearly wrong.
  let skewCache = null;
  const skew = () => skewCache ?? (skewCache = Number(state().skew) || 0);
  const now = () => Date.now() + skew();

  let recordCache = { raw: null, rec: null };
  function loadRecord() {
    const raw = localStorage.getItem(RECORD);
    if (raw !== recordCache.raw) {
      const rec = readJson(RECORD);
      let ok = false;
      try { if (rec) { rec.doc = check(rec.doc); ok = true; } } catch {}
      recordCache = { raw, rec: ok ? rec : null };
    }
    return recordCache.rec;
  }

  function saveRecord(rec) {
    const raw = JSON.stringify(rec);
    try { Store.put(RECORD, raw); }
    catch { recordCache = { raw: null, rec: null }; throw problem('room'); }
    recordCache = { raw, rec };
    seen = { raw, tag: rec.tag, doc: rec.doc };
  }

  // The record as it was when this tab last compared it with the data.
  let seen = null;

  // Note what changed on this device since last time. Runs right after every change.
  //
  // Tabs learn of each other's writes a moment late, so one tab can save older data over what another just
  // received. That must not pass for a deletion. So each tab notes only the titles it changed itself,
  // compared with the record it last saw, and adds that to whatever the record holds now.
  // Stored data that is missing or unreadable, though the record says there was some.
  function vanished(doc) {
    const lost = (key, part) => Object.keys(part).length && !(v => v && typeof v === 'object')(readAny(key));
    return lost('kv_progress', doc.hist) || lost('kv_status', doc.shows) || lost('kv_watchlist', doc.shows);
  }

  function observe() {
    if (!isOn()) return null;
    const rec = loadRecord();
    if (!rec) return null;
    // Data that vanished or can't be read is a fault, not the user deleting everything. Put it back.
    if (vanished(rec.doc)) {
      Backup.replaceShared(toData(rec.doc));
      return rec;
    }
    Store.fresh();
    const { raw } = recordCache, known = seen?.tag === rec.tag ? seen : null, moved = !!known && known.raw !== raw;
    const data = Backup.shared(), only = known ? Store.touched : null;
    Store.touched = new Set();
    let changed;
    try {
      if (!moved) changed = record(rec.doc, data, undefined, only);
      else {
        const before = JSON.stringify(rec.doc), mine = merge(known.doc, emptyDoc());
        record(mine, data, undefined, only);
        rec.doc = merge(rec.doc, mine);
        changed = JSON.stringify(rec.doc) !== before;
        if (record(merge(rec.doc, emptyDoc()), data)) { Backup.replaceShared(toData(rec.doc)); arrived(); }
      }
      if (changed) { rec.n++; saveRecord(rec); }
      else seen = { raw, tag: rec.tag, doc: rec.doc };
    } catch (err) {
      // Not saved: start over from what is stored, and look at every title next time.
      recordCache = { raw: null, rec: null };
      seen = null;
      Store.touched = null;
      throw err;
    }
    return rec;
  }
  const readAny = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };

  const pending = rec => !!rec && rec.n !== rec.sent;

  /* ---------- server ---------- */
  const problem = kind => Object.assign(new Error(kind), { kind });

  async function api(method, cred, { body, query = '', keepalive = false } = {}) {
    if (navigator.onLine === false) throw problem('offline');
    const sentAt = Date.now();
    let res, out = null;
    try {
      res = await fetch(API + query, {
        method, body, cache: 'no-store', credentials: 'omit', keepalive: keepalive && (body?.length || 0) < KEEPALIVE_MAX, signal: AbortSignal.timeout(20000),
        headers: { Authorization: `Bearer ${cred}`, ...(body && { 'Content-Type': 'application/json' }) }
      });
      out = await res.json();
    } catch { if (!res) throw problem(navigator.onLine === false ? 'offline' : 'down'); }
    if (Number.isFinite(out?.now)) {
      const off = Math.round(out.now - (sentAt + Date.now()) / 2);
      skewCache = Math.abs(off) > 60000 ? off : 0;
    }
    // Only this exact answer means the data is gone. Any other 404 is the site misbehaving.
    if (res.status === 404 && out?.error === 'no_sync') throw problem('gone');
    if (res.status === 409 && out?.version) return { conflict: true, version: out.version, data: out.data };
    if (res.ok && (out?.version || out?.ok)) return out;
    throw problem(res.status === 413 ? 'big' : res.status === 429 || out?.error === 'full' ? 'busy' : 'down');
  }

  // One at a time, across every tab of this browser.
  let line = Promise.resolve();
  function alone(fn) {
    const p = line.then(() => (navigator.locks ? navigator.locks.request(STATE, fn) : fn()));
    line = p.catch(() => {});
    return p;
  }

  /* ---------- syncing ---------- */
  // Take in a copy from the server. Everything after decode happens in one go, so no change slips between.
  async function absorb({ version, data }, k) {
    const remote = await decode(data, k.key);
    if (state().code !== k.code) return;
    const rec = observe() || { tag: k.tag, ver: 0, n: 0, sent: 0, doc: null };
    const before = JSON.stringify(rec.doc);
    // No usable record on this device (its storage was damaged): combine as on the first link.
    const base = rec.doc || firstLink(remote);
    const doc = merge(base, remote);
    // Store first. If this device ran out of room between the two, the old record would only see the
    // new data as changes made here, while the other order would look like the user undoing them.
    if (JSON.stringify(doc) !== before) { Backup.replaceShared(toData(doc)); arrived(); }
    const same = JSON.stringify(doc) === JSON.stringify(remote);
    const n = rec.n + 1;
    saveRecord({ tag: k.tag, acct: rec.acct, ver: version, n, sent: same ? n : -1, doc });
  }

  function firstLink(remote) {
    const doc = merge(remote, emptyDoc());
    record(doc, Backup.combine(toData(remote)), 1);
    return doc;
  }

  let timer = 0, dueAt = Infinity, sending = 0, ready = null;

  function plan(wait) {
    const at = Date.now() + wait;
    if (at >= dueAt) return;
    clearTimeout(timer);
    dueAt = at;
    timer = setTimeout(() => { dueAt = Infinity; run(); }, wait);
  }
  function unplan() { clearTimeout(timer); dueAt = Infinity; }

  // Run a sync now. Never throws; the outcome is in state().
  let waiting = null, leaving = false;
  function run(opts) {
    if (!isOn()) return Promise.resolve();
    leaving = !!opts?.leaving;
    unplan();
    // One that hasn't started yet will do for this call too.
    return waiting || (waiting = alone(async () => {
      waiting = null;
      const { code } = state();
      if (!code) return;
      busy = true;
      tell();
      try {
        const k = await keys(code);
        for (let i = 0; ; i++) {
          if (i > 6) throw problem('down');
          const rec = observe();
          if (rec && !pending(rec) && i > 0) break;
          if (!pending(rec) || !rec.ver) {
            const got = await api('GET', k.cred, { query: rec?.ver ? `?have=${rec.ver}` : '' });
            if (state().code !== code) return;
            if (!got.data) break;
            await absorb(got, k);
            continue;
          }
          const n = rec.n, body = JSON.stringify({ version: rec.ver, data: await encode(rec.doc, k.key) });
          sending = leaving && body.length < KEEPALIVE_MAX ? n : 0; // still arrives if the page closes
          const got = await api('PUT', k.cred, { body, keepalive: leaving });
          if (state().code !== code) return;
          if (got.conflict) { await absorb(got, k); await sleepFor(Math.random() * 200 * i); continue; }
          const cur = observe();
          if (cur) saveRecord({ ...cur, ver: got.version, sent: n });
          break;
        }
        setState({ okAt: Date.now(), skew: skew(), err: undefined, tries: undefined });
      } catch (err) {
        if (state().code !== code) return;
        if (err.kind === 'gone') {
          // With an account, the copy may only have moved, or this browser was logged out from another one.
          try {
            const now = await Account.moved();
            if (!now) { forget({ gone: Date.now() }); return; }
            if (state().code !== code) return;
            if (now === 'out') { park(); return; }
            await take(now.code, now.id, true);
            setState({ okAt: Date.now(), err: undefined, tries: undefined });
            return;
          } catch (e) { err = e; }
        }
        if (!err.kind) console.error(err);
        const tries = (state().tries || 0) + 1;
        setState({ err: err.kind || 'down', tries, skew: skew() });
        plan(Math.min(15 * 60000, 30000 * 2 ** (tries - 1)));
      } finally {
        busy = false;
        sending = 0;
        tell();
        if (isOn() && !state().err && pending(loadRecord())) plan(delay());
      }
    }));
  }
  const sleepFor = ms => new Promise(r => setTimeout(r, ms));
  const delay = () => (Player.isOpen() ? WATCHING : SOON);

  // Sync is over on this device. Shows and history stay.
  function forget(left = null) {
    unplan();
    ready = null;
    localStorage.removeItem(RECORD);
    if (left) localStorage.setItem(STATE, JSON.stringify(left)); else localStorage.removeItem(STATE);
    skewCache = null;
    tell();
  }

  // New data came in from another device.
  function arrived() {
    showsChanged();
    document.dispatchEvent(new CustomEvent('synced'));
  }

  /* ---------- turning it on and off ---------- */
  function need() {
    if (!supported()) throw problem('unsupported');
  }

  // Make a new code and upload what's here.
  async function start() {
    need();
    return alone(async () => {
      if (isOn()) return;
      const code = newCode(), k = await keys(code), doc = emptyDoc();
      Store.fresh();
      record(doc, Backup.shared(), 1);
      const got = await api('POST', k.cred, { body: JSON.stringify({ data: await encode(doc, k.key) }) });
      if (got.conflict) throw problem('down');
      try {
        saveRecord({ tag: k.tag, ver: got.version, n: 1, sent: 1, doc });
        setState({ code, okAt: Date.now(), skew: skew(), gone: undefined });
        if (!isOn()) throw problem('room');
      } catch (err) {
        localStorage.removeItem(RECORD);
        api('DELETE', k.cred).catch(() => {});
        throw err;
      }
      if (pending(observe())) plan(SOON);
    });
  }

  // Look up a code without changing anything here.
  async function preview(code) {
    need();
    const k = await keys(code), got = await api('GET', k.cred), remote = await decode(got.data, k.key);
    const { mine, doc } = joined(k, remote);
    const count = d => ({ shows: Object.keys(d.status).length, history: Object.keys(d.progress).length });
    const back = Object.keys(mine.status).filter(id => remote.shows[id] && !toShow(remote.shows[id]) && toShow(doc.shows[id])).length;
    return { code, k, version: got.version, remote, there: count(toData(remote)), here: count(mine), after: count(toData(doc)), back };
  }

  function joined(k, remote, acct) {
    Store.fresh();
    const mine = Backup.shared(), rec = loadRecord();
    // This device synced with the same code or account before, so its record tells older copies from new changes.
    if (rec && (rec.tag === k.tag || (acct && rec.acct === acct))) {
      const doc = merge(rec.doc, emptyDoc());
      if (!vanished(rec.doc)) record(doc, mine, rec.stopped ? rec.stopped + 1 : undefined);
      return { mine, doc: merge(doc, remote) };
    }
    return { mine, doc: firstLink(remote) };
  }

  async function join(p) {
    return alone(async () => combine(p)).then(() => run());
  }

  function combine({ code, k, remote, version }, acct) {
    const { doc } = joined(k, remote, acct);
    Backup.replaceShared(toData(doc));
    const same = JSON.stringify(doc) === JSON.stringify(remote);
    saveRecord({ tag: k.tag, acct, ver: version, n: 1, sent: same ? 1 : 0, doc });
    setState({ code, okAt: undefined, err: undefined, tries: undefined, gone: undefined, skew: skew() });
    if (state().code !== code) { localStorage.removeItem(RECORD); throw problem('room'); }
    arrived();
  }

  /* ---------- for account.js ---------- */
  // Use an account's code here. What this device has is combined with what is there, never put over it, and
  // nothing is uploaded before the account's copy has been read.
  async function adopt(code, acct) {
    need();
    if (isOn() && state().code !== code && loadRecord()?.acct !== acct) await stop();
    await alone(() => take(code, acct));
    return run();
  }

  async function take(code, acct, again) {
    if (state().code === code && !again) {
      const rec = loadRecord();
      if (rec && rec.acct !== acct) saveRecord({ ...rec, acct });
      return;
    }
    const k = await keys(code);
    let got = null;
    try { got = await api('GET', k.cred); } catch (err) { if (err.kind !== 'gone') throw err; }
    if (!got) {
      // A new account, or its copy was deleted with the sync code. The server only takes this if there is none.
      const first = joined(k, emptyDoc(), acct).doc, made = await api('POST', k.cred, { body: JSON.stringify({ data: await encode(first, k.key) }) });
      got = made.conflict ? made : { version: made.version, remote: first };
    }
    combine({ code, k, version: got.version, remote: got.remote || await decode(got.data, k.key) }, acct);
  }

  // Copy the data to a new code. `finish` has the server switch the account to it and delete the old copy,
  // which it refuses with 'changed' if another device wrote to that in the meantime.
  async function move(code, finish) {
    need();
    const k = await keys(code);
    for (let i = 0; ; i++) {
      let got = null;
      try { got = await api('GET', k.cred); } catch (err) { if (err.kind !== 'gone') throw err; }
      const doc = got ? await decode(got.data, k.key) : emptyDoc(), next = newCode(), to = await keys(next);
      const made = await api('POST', to.cred, { body: JSON.stringify({ data: await encode(doc, to.key) }) });
      if (made.conflict) throw problem('down');
      try { return { code: next, ...await finish(next, k.cred, got ? got.version : null) }; }
      catch (err) {
        // Without an answer the account may have moved after all, so the new copy has to stay.
        if (err.answered) api('DELETE', to.cred).catch(() => {});
        if (err.kind !== 'changed' || i > 3) throw err;
      }
    }
  }

  // Log out and remove the shows and history here. Only once everything is safely uploaded.
  async function wipe() {
    if (isOn()) {
      await run();
      await alone(async () => {
        const rec = observe();
        if (!rec || !rec.ver || pending(rec)) throw problem('unsent');
        forget();
        Backup.replaceShared(toData(emptyDoc()));
      });
    } else throw problem('unsent');
    arrived();
  }

  const credential = async code => (await keys(code)).cred;

  // Leave the group. Sends what's pending first if it can, and keeps the record for a later return.
  async function stop() {
    let rec = null;
    try { rec = observe(); } catch {}
    if (pending(rec)) await Promise.race([run(), sleepFor(5000)]);
    park();
  }

  function park() {
    const rec = loadRecord(), t = now();
    unplan();
    ready = null;
    localStorage.removeItem(STATE);
    try { if (rec) saveRecord({ ...rec, stopped: t }); } catch {}
    tell();
  }

  async function erase() {
    return alone(async () => {
      const { code } = state();
      if (!code) return;
      try { await api('DELETE', (await keys(code)).cred); }
      catch (err) { if (err.kind !== 'gone') throw err; }
      forget();
    });
  }

  /* ---------- when to sync ---------- */
  let queued = false;
  document.addEventListener('saved', () => {
    if (queued || !isOn()) return;
    queued = true;
    queueMicrotask(() => { queued = false; noticed(); });
  });

  function noticed() {
    let rec;
    try { rec = observe(); } catch (err) { if (!err.kind) throw err; setState({ err: err.kind }); return; }
    if (!pending(rec)) return;
    if (!state().err) plan(delay());
    prepare();
  }

  // Encrypting takes a moment that a closing page doesn't have, so keep the latest upload ready to go.
  let preparing = false;
  async function prepare() {
    if (preparing) return;
    preparing = true;
    try {
      for (let rec; pending(rec = loadRecord()) && isOn() && !(ready?.n === rec.n && ready.ver === rec.ver);) {
        const { code } = state(), { n, ver } = rec, k = await keys(code);
        const body = JSON.stringify({ version: ver, data: await encode(rec.doc, k.key) });
        ready = { n, ver, code, cred: k.cred, body };
      }
    } catch {}
    preparing = false;
  }

  // On window, so the player's own listener has saved the position first.
  addEventListener('visibilitychange', () => {
    if (!isOn()) return;
    let rec = null;
    try { rec = observe(); } catch {}
    if (document.hidden) { if (pending(rec)) run({ leaving: true }); }
    else if (pending(rec) || state().err || Date.now() - (state().okAt || 0) > 15000) run();
  });
  addEventListener('pagehide', () => {
    const st = state(), rec = st.code && loadRecord();
    if (!ready || ready.body.length >= KEEPALIVE_MAX || !pending(rec) || ready.code !== st.code || ready.ver !== rec.ver || ready.n <= rec.sent || sending >= ready.n) return;
    // Nobody is left to read the answer. The next visit finds out, and a repeat does no harm.
    fetch(API, { method: 'PUT', keepalive: true, credentials: 'omit', body: ready.body, headers: { Authorization: `Bearer ${ready.cred}`, 'Content-Type': 'application/json' } }).catch(() => {});
    ready = null;
  });
  addEventListener('pageshow', e => { if (e.persisted) { Store.reload(); run(); } });
  addEventListener('online', () => run());
  addEventListener('offline', tell);
  document.addEventListener('player:close', () => { if (isOn() && pending(loadRecord()) && !state().err) plan(SOON); });
  document.addEventListener('route', () => { if (!document.hidden && !state().err && Date.now() - (state().okAt || 0) > 5 * 60000) plan(0); });
  addEventListener('storage', e => { if (e.key === STATE || e.key === null) { skewCache = null; tell(); } });

  addEventListener('DOMContentLoaded', () => run());

  /* ---------- link from another device ---------- */
  // The code sits after the #, which browsers don't send to servers. Take it out of the address bar too.
  let linked = null;
  function takeLink() {
    if (!location.hash.startsWith('#/sync/')) return false;
    linked = location.hash.slice(7);
    history.replaceState(null, '', location.pathname + location.search + '#/');
    return true;
  }
  takeLink();
  addEventListener('hashchange', () => { if (takeLink()) document.dispatchEvent(new CustomEvent('synclink')); });

  return {
    start, preview, join, stop, erase, run, adopt, move, wipe, forget, credential, newCode, toB64, fromB64, readCode, pretty, link, isOn, supported,
    code: () => state().code || null,
    status: () => { const s = state(); return { on: !!s.code, busy, okAt: s.okAt || 0, err: s.code && navigator.onLine === false ? 'offline' : s.err || '', gone: s.gone || 0, waiting: isOn() && pending(loadRecord()) }; },
    clearGone: () => { if (state().gone) { localStorage.removeItem(STATE); tell(); } },
    takeLinked: () => { const c = linked; linked = null; return c; }
  };
})();
