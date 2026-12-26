// Import a list from AniList (by username) or MyAnimeList (its own export file).
//
// Names, files and answers are untrusted. Only an id, a status, an episode count and two dates are taken
// from each entry, each checked, and nothing is stored before the user has seen the preview.
const ListImport = (() => {
  const MAX_FILE = 10 * 1024 * 1024;
  const MAX_UNPACKED = 40 * 1024 * 1024;
  const MAX_ENTRIES = 20000;
  const MAX_EP = 20000;
  const BATCH = 250;                    // MyAnimeList ids per request

  // Messages made here are for the user. Anything else is turned into one by explain().
  const problem = text => Object.assign(new Error(text), { shown: true });
  const int = (v, max) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= max ? n : 0; };
  const idOf = v => int(v, 999999999);
  const text = v => (typeof v === 'string' ? v.replace(/[\u202A-\u202E\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200) : '');

  // A date as milliseconds, never in the future. 0 when there is none.
  const past = ms => (ms > 0 && Number.isFinite(ms) ? Math.min(ms, Date.now()) : 0);
  function dayOf(y, m, d) {
    y = int(y, 9999);
    return y > 1900 ? past(Date.UTC(y, (int(m, 12) || 1) - 1, int(d, 31) || 1, 12)) : 0;
  }

  function explain(err) {
    if (err?.shown) return err.message;
    if (err?.status === 429) return 'AniList is limiting requests right now. Wait a minute, then try again.';
    if (err?.status) return 'AniList isn\'t responding properly right now. Try again in a moment.';
    if (err instanceof TypeError) return 'Couldn\'t reach AniList. Check your connection, then try again.';
    return 'Something went wrong while reading that list. Nothing was changed.';
  }

  /* ---------- one list entry ----------
     { id, title, s: status here, n: watched up to, ep: where Continue is, total, at: last watched, changed }
     `changed` is when the entry was last edited on the other site, 0 when that isn't known. */
  function entry(media, { s, n, place, at = 0, changed = 0 }) {
    const id = idOf(media?.id);
    if (!id || !STATUSES_ORDER.includes(s)) return null;
    const total = int(media.episodes, MAX_EP), T = media.title || {};
    n = Math.min(int(n, Infinity), total || MAX_EP);
    if (s === 'completed' && total && media.status === 'FINISHED') n = total;
    // Watching it again: all of it was seen before, and `place` is only where they are this time.
    const ep = Math.min(int(place, MAX_EP) || n, n);
    // What the status here works out as with that many episodes watched.
    s = Store.fitStatus(s, n ? { ep: n, upto: n } : null, total) || s;
    return { id, title: text(T.english) || text(T.romaji) || text(T.native) || `AniList entry ${id}`, s, n, ep, total, at: n ? past(at) : 0, changed: past(changed) };
  }

  /* ---------- AniList ---------- */
  const AL_STATUS = { CURRENT: 'watching', REPEATING: 'completed', COMPLETED: 'completed', PAUSED: 'hold', DROPPED: 'dropped', PLANNING: 'planned' };

  // A name, or the address of a profile or list. Null when it can't be a username.
  function userFrom(input) {
    let s = String(input).trim().slice(0, 300);
    if (/myanimelist\.net/i.test(s)) throw problem('That\'s a MyAnimeList address. Go back and choose MyAnimeList instead.');
    s = /anilist\.co\/user\/([^/?#\s]+)/i.exec(s)?.[1] || s.replace(/^@/, '');
    return /^[A-Za-z0-9_-]{2,40}$/.test(s) ? s : null;
  }

  async function anilist(input, { signal, onWait, onProgress }) {
    const name = userFrom(input);
    if (!name) throw problem('That doesn\'t look like an AniList username. They have only letters and numbers.');
    const items = new Map(), lost = new Map();
    let more = true;
    for (let chunk = 1; more && chunk <= 60; chunk++) {
      let got;
      try { got = await AL.userList(name, chunk, { signal, onWait }); }
      catch (err) {
        if (/private/i.test(err.detail || err.message)) throw problem(`${name}'s list is private. In AniList's settings, make the profile public, then try again.`);
        if (err.status === 404) throw problem(`There's no AniList user called ${name}. Check the spelling.`);
        throw err;
      }
      const before = items.size + lost.size;
      // Custom lists repeat entries from the normal ones, so go by title.
      for (const e of (Array.isArray(got?.lists) ? got.lists : []).flatMap(l => (Array.isArray(l?.entries) ? l.entries : []))) {
        const id = idOf(e?.mediaId);
        if (!id || items.has(id) || lost.has(id)) continue;
        if (items.size + lost.size >= MAX_ENTRIES) throw problem('That list is too long to import.');
        const c = e.completedAt || {}, edited = Number(e.updatedAt) * 1000;
        const it = entry(e.media && { ...e.media, id }, {
          s: AL_STATUS[e.status], n: e.progress, place: e.status === 'REPEATING' ? e.progress : 0, changed: edited,
          at: (e.status === 'COMPLETED' && dayOf(c.year, c.month, c.day)) || edited
        });
        if (it) items.set(id, it); else lost.set(id, `AniList entry ${id}`);
      }
      onProgress?.(items.size, 0);
      more = !!got?.hasNextChunk && items.size + lost.size > before;
    }
    if (!items.size) throw problem(`${name}'s anime list is empty, or its entries are private.`);
    return { from: 'AniList', name, items: [...items.values()], unmatched: [...lost.values()] };
  }

  /* ---------- MyAnimeList ---------- */
  // The export writes statuses as words; older ones used numbers.
  const MAL_STATUS = { watching: 'watching', 1: 'watching', completed: 'completed', 2: 'completed', onhold: 'hold', 3: 'hold', dropped: 'dropped', 4: 'dropped', plantowatch: 'planned', 6: 'planned' };
  const badFile = () => problem('That isn\'t a MyAnimeList export. Choose the .xml.gz or .xml file it gave you.');

  // The file as text, unpacked if needed. Goes by what's in it, since browsers and phones rename downloads.
  async function unpack(file) {
    if (file.size > MAX_FILE) throw problem('That file is too large to be a MyAnimeList export.');
    let bytes;
    try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { throw problem('That file couldn\'t be read.'); }
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw problem('That\'s a zip file. Unzip it first, then choose the .xml file inside.');
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
    if (!window.DecompressionStream) throw problem('This browser can\'t open .gz files. Unpack it first, then choose the .xml file inside.');
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const decoder = new TextDecoder();
    let out = '', size = 0;
    for (;;) {
      let part;
      try { part = await reader.read(); } catch { throw problem('That file is damaged or incomplete. Download it from MyAnimeList again.'); }
      if (part.done) return out + decoder.decode();
      if ((size += part.value.length) > MAX_UNPACKED) { reader.cancel().catch(() => {}); throw problem('That file is too large to be a MyAnimeList export.'); }
      out += decoder.decode(part.value, { stream: true });
    }
  }

  // XML text -> [{ mal, title, s, n, place, at }]
  function parseMal(xml) {
    // Only an XML declaration and comments may come before the list itself. That rules out a DOCTYPE, the
    // one place entities can be declared, before any parser sees the file.
    let rest = xml.replace(/^\uFEFF/, ''), m;
    while ((m = /^(?:\s+|<\?[^>]{0,500}\?>|<!--[\s\S]*?-->)/.exec(rest))) rest = rest.slice(m[0].length);
    if (!/^<myanimelist[\s>]/.test(rest)) throw badFile();
    // Comments typed on the site can hold control characters, which XML doesn't allow.
    const root = new DOMParser().parseFromString(rest.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''), 'application/xml').documentElement;
    if (root?.localName !== 'myanimelist' || root.getElementsByTagName('parsererror').length) throw problem('That file is damaged or incomplete. Download it from MyAnimeList again.');
    const list = [...root.children].filter(el => el.localName === 'anime');
    if (!list.length) throw problem([...root.children].some(el => el.localName === 'manga') ? 'That\'s a manga list. Export your anime list instead.' : 'That anime list is empty.');
    if (list.length > MAX_ENTRIES) throw problem('That list is too long to import.');

    const out = new Map(), odd = [];
    for (const el of list) {
      const f = {};
      for (const c of el.children) f[c.localName] = c.textContent;
      const mal = idOf(f.series_animedb_id), title = text(f.series_title) || `MyAnimeList entry ${mal || '?'}`;
      const again = f.my_rewatching === '1', s = again ? 'completed' : MAL_STATUS[String(f.my_status).toLowerCase().replace(/[^a-z\d]/g, '')];
      if (!mal || !s) { odd.push(title); continue; }
      if (!out.has(mal)) out.set(mal, { mal, title, s, n: f.my_watched_episodes, place: again ? f.my_rewatching_ep : 0, at: dayOf(...String(f.my_finish_date).split('-')) });
    }
    return { list: [...out.values()], odd };
  }

  // Lookups survive an error or a cancel, so trying again carries on from there.
  const known = new Map();

  async function mal(file, { signal, onWait, onProgress }) {
    const { list, odd } = parseMal(await unpack(file));
    signal.throwIfAborted();
    let need = list.map(e => e.mal).filter(id => !known.has(id));
    const total = list.length, report = () => onProgress?.(list.reduce((n, e) => n + known.has(e.mal), 0), total);
    report();
    for (let n = 0; need.length; n++) {
      const ids = need.slice(0, BATCH);
      need = need.slice(BATCH);
      // AniList allows 30 requests a minute at times. A short list goes straight through.
      if (n >= 10) await pause(2100, signal);
      const found = await AL.byMal(ids, { signal, onWait }), wanted = new Set(ids);
      for (const m of found) if (wanted.has(m?.idMal) && !known.get(m.idMal)) known.set(m.idMal, m);
      const missing = ids.filter(id => !known.has(id));
      // Two entries can share an id and push another off the page. Ask once more for what's missing then.
      if (missing.length && found.length > ids.length - missing.length) {
        for (const m of await AL.byMal(missing, { signal, onWait })) if (wanted.has(m?.idMal) && !known.get(m.idMal)) known.set(m.idMal, m);
      }
      ids.forEach(id => { if (!known.has(id)) known.set(id, null); });
      report();
    }
    const items = [], unmatched = [...odd];
    for (const e of list) {
      const media = known.get(e.mal), it = media && entry(media, e);
      if (it) items.push(it); else unmatched.push(e.title);
    }
    // Look for the missing ones again next time; they may be added to AniList.
    list.forEach(e => { if (!known.get(e.mal)) known.delete(e.mal); });
    if (!items.length) throw problem('None of the shows in that file are on AniList, so there\'s nothing to import.');
    return { from: 'MyAnimeList', name: file.name.slice(0, 80), items, unmatched };
  }

  /* ---------- what an import would change ---------- */

  // Local history with "watched up to n" added. Returns `e` itself when that adds nothing.
  function further(e, it, now) {
    let n = it.n;
    if (!n) return e;
    if (!e) return { ep: it.ep, at: it.at, eps: {}, upto: n, ua: now };
    const old = e.eps || {}, was = Store._top(e);
    while (n && old[n]?.u) n--;                    // marked unwatched here, on purpose
    let adds = false;
    for (let k = (e.upto || 0) + 1; k <= n && !adds; k++) adds = !old[k]?.u && !Store._recSeen(old[k]);
    if (!adds) return e;
    const out = { ...e, eps: { ...old }, upto: Math.max(e.upto || 0, n), ua: now };
    // Half-watched episodes below the line count as watched, and keep their position.
    for (const [k, p] of Object.entries(old)) if (+k <= n && !p.u && !Store._recSeen(p)) out.eps[k] = { ...p, w: 1 };
    if (it.n > was) {
      const cur = old[e.ep], ahead = cur && !cur.u && e.ep > n;
      if (!ahead) out.ep = it.ep;
      out.at = Math.max(e.at || 0, it.at);
    }
    return out;
  }

  // Compare the list with what is here now. Statuses:
  //  - set by hand here: kept, unless `override`
  //  - automatic, and more has been watched here than the list says: kept
  //  - otherwise the list's, or for the same number of episodes the later of the two changes, if known
  function plan({ items }, override = false) {
    Store.fresh();
    const now = Date.now(), count = {}, changes = [], hand = [], full = [];
    const have = new Set([...Object.keys(Store.statuses), ...Object.keys(Store.progress)]);
    let room = MAX_TITLES - have.size, same = 0, fresh = 0, updated = 0, kept = 0;

    // If not everything fits, the shows being watched matter most and plans least.
    const rank = { watching: 0, hold: 1, completed: 2, dropped: 3, planned: 4 };
    const order = items.length > room ? [...items].sort((a, b) => rank[a.s] - rank[b.s] || Math.max(b.at, b.changed) - Math.max(a.at, a.changed)) : items;
    for (const it of order) {
      count[it.s] = (count[it.s] || 0) + 1;
      const cur = Store.statuses[it.id], e = Store.progress[it.id], isNew = !have.has(String(it.id));
      if (isNew && room-- <= 0) { full.push(it.title); continue; }
      const next = further(e, it, now), top = Store._top(e), reach = Math.max(top, e?.ep || 0);
      const fit = s => Store.fitStatus(s, next, it.total) || s;
      let s = cur?.s;
      if (!cur) s = fit(it.s);
      else if (cur.m) {
        const theirs = fit(it.s);
        if (theirs !== s) { hand.push({ title: it.title, here: s, list: theirs }); if (override) s = theirs; }
      } else s = fit(reach <= it.n && (it.n > top || !it.changed || it.changed > (cur.at || 0)) ? it.s : s);

      if (next !== e || s !== cur?.s) { changes.push({ it, s, set: s !== cur?.s, e: next }); if (isNew) fresh++; else updated++; }
      else if (it.s !== cur.s || it.n !== top) kept++;
      else same++;
    }
    return { count, changes, hand, full, same, fresh, updated, kept, total: items.length };
  }

  // Work it out again from what is here at this moment, then write all of it or nothing.
  function apply(list, override) {
    const { changes } = plan(list, override);
    if (!changes.length) return 0;
    const now = Date.now(), status = { ...Store.statuses }, progress = { ...Store.progress }, mine = new Set(Store.watchlist);
    // Statuses change now, whatever dates the list has. A millisecond apart keeps the list's own order.
    changes.sort((a, b) => Math.max(b.it.at, b.it.changed) - Math.max(a.it.at, a.it.changed));
    changes.forEach(({ it, s, set, e }, i) => {
      if (set) status[it.id] = { s, m: 0, at: now - i };
      if (e) progress[it.id] = e;
      mine.add(it.id);
    });
    Backup.saveShared({ watchlist: [...mine], status, progress }, changes.map(c => c.it.id));
    return changes.length;
  }

  return { anilist, mal, plan, apply, explain, parseMal, userFrom };
})();
