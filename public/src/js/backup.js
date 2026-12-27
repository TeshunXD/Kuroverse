// Backup and transfer: export everything Kuroverse saves in this browser, and import it elsewhere.
// An imported file is untrusted. Every value is checked and rebuilt field by field, so nothing
// from the file is stored that isn't listed here.
const Backup = (() => {
  const APP = 'kuroverse', FORMAT = 1;
  const MAX_BYTES = 8 * 1024 * 1024;
  const JOURNAL = 'kv_import_undo';
  const MAX = { shows: 10000, eps: 5000, ep: 20000 };
  // section name in the file -> localStorage key
  const KEYS = { watchlist: 'kv_watchlist', status: 'kv_status', progress: 'kv_progress', player: 'kv_player', settings: 'kv_settings', searches: 'kv_searches', notInterested: 'kv_notinterested' };

  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const idOf = k => (/^[1-9]\d{0,8}$/.test(String(k)) ? Number(k) : 0);
  const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const epNum = v => Number.isInteger(v) && v >= 1 && v <= MAX.ep;
  const when = v => (num(v, 0, Number.MAX_SAFE_INTEGER) ? Math.min(Math.round(v), Date.now()) : 0);

  // Each cleaner returns { value, skipped } or throws when the section isn't the right kind of thing.
  const clean = {
    watchlist(raw) {
      if (!Array.isArray(raw)) throw new Error('watchlist');
      const good = [...new Set(raw.filter(v => typeof v === 'number').map(idOf).filter(Boolean))].slice(0, MAX.shows);
      return { value: good, skipped: raw.length - good.length };
    },

    status(raw) {
      if (!isObj(raw)) throw new Error('status');
      const value = {};
      let skipped = 0, n = 0;
      for (const [k, r] of Object.entries(raw)) {
        const id = idOf(k);
        if (!id || n >= MAX.shows || !isObj(r) || !STATUSES_ORDER.includes(r.s)) { skipped++; continue; }
        value[id] = { s: r.s, m: r.m === 1 ? 1 : 0, at: when(r.at) };
        n++;
      }
      return { value, skipped };
    },

    progress(raw) {
      if (!isObj(raw)) throw new Error('progress');
      const value = {};
      let skipped = 0, n = 0;
      for (const [k, r] of Object.entries(raw)) {
        const id = idOf(k);
        if (!id || n >= MAX.shows || !isObj(r)) { skipped++; continue; }
        const eps = {};
        let count = 0;
        for (const [ek, p] of Object.entries(isObj(r.eps) ? r.eps : {})) {
          const ep = idOf(ek);
          if (!epNum(ep) || count >= MAX.eps || !isObj(p) || !num(p.t, 0, 1e6) || !num(p.d, 0, 1e6)) { skipped++; continue; }
          const rec = { t: Math.round(p.t), d: Math.round(p.d) };
          if (p.u === 1) rec.u = 1; else if (p.w === 1) rec.w = 1;
          if (!rec.d && !rec.u) { skipped++; continue; }
          eps[ep] = rec;
          count++;
        }
        const upto = epNum(r.upto) ? r.upto : 0;
        const ep = epNum(r.ep) ? r.ep : Math.max(upto, 0, ...Object.keys(eps).map(Number));
        if (!ep) { skipped++; continue; }
        value[id] = { ep, at: when(r.at), eps };
        if (upto) value[id].upto = upto;
        if (upto && when(r.ua)) value[id].ua = when(r.ua);
        if (r.hidden === true) value[id].hidden = true;
        n++;
      }
      return { value, skipped };
    },

    player(raw) {
      if (!isObj(raw)) throw new Error('player');
      const text = (v, max = 60) => typeof v === 'string' && v.length <= max;
      const bool = v => typeof v === 'boolean';
      const rules = {
        volume: v => num(v, 0, 1), muted: bool, rate: v => num(v, 0.25, 3), quality: v => Number.isInteger(v) && v >= -1 && v <= 10000,
        lang: v => v === 'sub' || v === 'dub', subLabel: v => text(v), subSize: v => ['s', 'm', 'l', 'xl'].includes(v), subBg: bool,
        autoNext: bool, autoSkipIntro: bool, autoSkipOutro: bool, theater: bool
      };
      const value = {};
      for (const k of Object.keys(rules)) if (own(raw, k) && rules[k](raw[k])) value[k] = raw[k];
      const pair = (k, ok) => {
        if (!own(raw, k) || !isObj(raw[k])) return;
        const out = {};
        for (const l of ['sub', 'dub']) if (own(raw[k], l) && ok(raw[k][l])) out[l] = raw[k][l];
        value[k] = out;
      };
      pair('subsOn', bool);
      pair('preferred', v => text(v));
      return { value, skipped: 0 };
    },

    settings(raw) {
      if (!isObj(raw)) throw new Error('settings');
      const value = {};
      if (typeof raw.accent === 'string' && own(ACCENTS, raw.accent)) value.accent = raw.accent;
      if (typeof raw.stars === 'boolean') value.stars = raw.stars;
      return { value, skipped: 0 };
    },

    searches(raw) {
      if (!Array.isArray(raw)) throw new Error('searches');
      const good = raw.filter(v => typeof v === 'string').map(v => v.trim()).filter(v => v.length >= 2 && v.length <= 200);
      return { value: [...new Set(good)].slice(0, 10), skipped: 0 };
    },

    // Files from before this existed don't have it, and versions from before it skip it.
    notInterested(raw) {
      if (!isObj(raw)) throw new Error('notInterested');
      const good = Object.entries(raw).filter(([k, r]) => idOf(k) && isObj(r)).map(([k, r]) => [idOf(k), { at: when(r.at), t: typeof r.t === 'string' ? r.t.trim().slice(0, 200) : '' }]);
      const kept = good.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_NOT_INTERESTED);
      return { value: Object.fromEntries(kept), skipped: Object.keys(raw).length - kept.length };
    }
  };

  // Current data, passed through the same checks an import gets.
  function current() {
    const src = { watchlist: Store.watchlist, status: Store.statuses, progress: Store.progress, player: Store.prefs, settings: Store.settings, searches: Store.searches, notInterested: Store.notInterested };
    const out = {};
    for (const k of Object.keys(KEYS)) out[k] = clean[k](src[k]).value;
    return out;
  }

  function build() {
    return JSON.stringify({ app: APP, format: FORMAT, exportedAt: new Date().toISOString(), data: current() });
  }

  function download() {
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(new Blob([build()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `kuroverse-backup-${day}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  // Text of a file -> { data, skipped, exportedAt, counts }. Throws an Error with a message for the user.
  function parse(text) {
    let raw;
    try { raw = JSON.parse(text); } catch { throw new Error('That file isn\'t a Kuroverse backup, or it was damaged.'); }
    if (!isObj(raw) || raw.app !== APP || !isObj(raw.data)) throw new Error('That file isn\'t a Kuroverse backup.');
    if (raw.format !== FORMAT) throw new Error('This backup was made by a different version of Kuroverse and can\'t be read here.');
    const data = {};
    let skipped = 0;
    for (const k of Object.keys(KEYS)) {
      if (!own(raw.data, k)) continue;
      let r;
      try { r = clean[k](raw.data[k]); } catch { throw new Error(`This backup is damaged: its ${k} section can't be read.`); }
      data[k] = r.value;
      skipped += r.skipped;
    }
    if (!Object.keys(data).length) throw new Error('That backup is empty.');
    // Every saved title has a status. A file without statuses gets them from its history too.
    data.status = Store.fillStatuses(data.status || {}, data.watchlist || [], data.status ? {} : data.progress || {});
    const t = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(raw.exportedAt) ? Date.parse(raw.exportedAt) : NaN;
    return {
      data, skipped, exportedAt: Number.isFinite(t) ? t : null,
      counts: { shows: Object.keys(data.status).length, history: Object.keys(data.progress || {}).length }
    };
  }

  async function read(file) {
    if (file.size > MAX_BYTES) throw new Error('That file is too large to be a Kuroverse backup.');
    let text;
    try { text = await file.text(); } catch { throw new Error('That file couldn\'t be read.'); }
    return parse(text);
  }

  // Keep the furthest progress for each episode. Where one side marked it unwatched, the later side decides.
  function mergeEntry(a, b) {
    const [newer, older] = (b.at || 0) > (a.at || 0) ? [b, a] : [a, b];
    const seen = p => Store._recSeen(p);
    const eps = { ...older.eps };
    for (const [n, p] of Object.entries(newer.eps)) {
      const o = eps[n];
      const oFurther = o && !o.u && !p.u && (seen(o) && !seen(p) || seen(o) === seen(p) && o.d > 0 && p.d > 0 && o.t / o.d > p.t / p.d);
      if (!oFurther) eps[n] = p;
    }
    const upto = Math.max(a.upto || 0, b.upto || 0);
    // A half-watched episode below the "watched up to" line counts as watched.
    for (const [n, p] of Object.entries(eps)) if (+n <= upto && !p.u && !seen(p)) eps[n] = { ...p, w: 1 };
    const out = { ep: newer.ep, at: newer.at, eps };
    if (upto) out.upto = upto;
    if (upto && (a.ua || b.ua)) out.ua = Math.max(a.ua || 0, b.ua || 0);
    if (newer.hidden) out.hidden = true;
    Store._tidy(out);
    return out;
  }

  // Shows and history from both sides. Player settings, accent and starfield stay as they are here.
  function merged(cur, inc) {
    const status = { ...cur.status };
    for (const [id, r] of Object.entries(inc.status || {})) {
      const c = status[id];
      if (!c || (r.m !== c.m ? r.m > c.m : r.at > c.at)) status[id] = r;
    }
    const progress = { ...cur.progress };
    for (const [id, e] of Object.entries(inc.progress || {})) progress[id] = progress[id] ? mergeEntry(progress[id], e) : e;
    const searches = [...cur.searches];
    (inc.searches || []).forEach(q => { if (!searches.some(x => x.toLowerCase() === q.toLowerCase())) searches.push(q); });
    const notInterested = clean.notInterested({ ...inc.notInterested, ...cur.notInterested }).value;
    return { ...cur, status, progress, watchlist: [...new Set([...cur.watchlist, ...(inc.watchlist || [])])], searches: searches.slice(0, 10), notInterested };
  }

  const snapshot = () => Object.fromEntries(Object.values(KEYS).map(k => [k, localStorage.getItem(k)]));

  function restore(snap) {
    // Clear first, so putting the old data back can't run out of room.
    Object.values(KEYS).forEach(k => localStorage.removeItem(k));
    Object.values(KEYS).forEach(k => { if (typeof snap[k] === 'string') localStorage.setItem(k, snap[k]); });
  }

  // Write these keys, or none of them. A null removes the key. The old data is saved first; if a write
  // fails it goes back, and if the browser dies halfway, recover() puts it back on the next load.
  function commit(values) {
    const before = snapshot();
    const noRoom = Object.assign(new Error('There isn\'t enough storage space in this browser. Nothing was changed.'), { kind: 'room' });
    try { Store.put(JOURNAL, JSON.stringify(before)); }
    catch { localStorage.removeItem(JOURNAL); throw noRoom; }
    // Write over the old values, statuses first. Removing them before writing let another open tab see shows without
    // statuses for a moment. It then made new ones, and On hold, Dropped and Planned were lost.
    const write = () => Object.entries(values).sort(([a], [b]) => (b === KEYS.status) - (a === KEYS.status))
      .forEach(([k, v]) => { if (v === null) localStorage.removeItem(k); else Store.put(k, v); });
    try {
      // Short of room, it may still fit once the old data is out of the way.
      try { write(); } catch { Object.keys(values).forEach(k => localStorage.removeItem(k)); write(); }
    } catch {
      restore(before);
      localStorage.removeItem(JOURNAL);
      throw noRoom;
    }
    localStorage.removeItem(JOURNAL);
    Store.reload();
  }

  const updateStatuses = ids => ids.forEach(id => { if (Store.status(id)) Store.resolveStatus(id, Track.known(id)); });

  function apply(parsed, mode) {
    const next = mode === 'merge' ? merged(current(), parsed.data) : parsed.data;
    const none = { watchlist: '[]', status: '{}', progress: '{}' }; // sections the file doesn't have
    commit(Object.fromEntries(Object.entries(KEYS).map(([k, key]) => [key, next[k] === undefined ? none[k] ?? null : JSON.stringify(next[k])])));
    Store.touched = null;
    updateStatuses(Object.keys(Store.progress));
    document.dispatchEvent(new CustomEvent('saved'));
  }

  /* For sync.js: shows and history only, through the same checks, merge and write as an import. */
  const SHARED = ['watchlist', 'status', 'progress'];

  const pick = data => Object.fromEntries(SHARED.map(k => [k, clean[k](data[k]).value]));
  const shared = () => pick({ watchlist: Store.watchlist, status: Store.statuses, progress: Store.progress });

  // What this device has, combined with a copy from elsewhere.
  function combine(data) {
    const { watchlist, status, progress } = merged({ ...shared(), searches: [] }, pick(data));
    return { watchlist, status, progress };
  }

  // Replace shows and history. Player defaults, appearance and searches aren't touched.
  function replaceShared(data) {
    const old = Store.progress;
    const next = pick(data);
    commit(Object.fromEntries(SHARED.map(k => [KEYS[k], JSON.stringify(next[k])])));
    updateStatuses(Object.keys(next.progress).filter(id => JSON.stringify(next.progress[id].eps) !== JSON.stringify(old[id]?.eps)));
    document.dispatchEvent(new CustomEvent('saved'));
  }

  // For import.js: write changed shows and history, given which titles changed.
  function saveShared(data, ids) {
    const next = pick(data);
    commit(Object.fromEntries(SHARED.map(k => [KEYS[k], JSON.stringify(next[k])])));
    ids.forEach(id => Store._touch(id));
    showsChanged();
    document.dispatchEvent(new CustomEvent('saved'));
  }

  function recover() {
    try {
      const raw = localStorage.getItem(JOURNAL);
      if (!raw) return;
      let snap = null;
      try { snap = JSON.parse(raw); } catch {}
      if (isObj(snap)) restore(snap);
      localStorage.removeItem(JOURNAL);
    } catch {}
  }

  return { download, build, read, parse, apply, recover, shared, combine, replaceShared, saveShared };
})();
Backup.recover();
