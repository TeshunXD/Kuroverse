// Local storage-backed watchlist, watch status, progress, settings & cache

// Watch statuses, in the order menus and filters show them.
const STATUSES_ORDER = ['watching', 'planned', 'completed', 'hold', 'dropped'];
const FINISHED_AT = 0.9;    // fraction of an episode that counts as watched
const MAX_TITLES = 500;     // titles with saved progress; the oldest go first

const Store = {
  // What localStorage held when shows and history were last read or written here.
  _raw: {},

  _read(key) { return (this._raw[key] = localStorage.getItem(key)); },

  _write(key, value) {
    const raw = JSON.stringify(value);
    try { localStorage.setItem(key, raw); this._raw[key] = raw; } catch {}
    document.dispatchEvent(new CustomEvent('saved'));
  },

  // Titles changed in this tab since sync.js last looked. Null means any of them may have.
  touched: new Set(),
  _touch(id) { this.touched?.add(String(id)); },

  // Called before every change. If another tab wrote since we last looked, start from its data instead
  // of writing our older copy over it.
  fresh() {
    try {
      for (const [key, raw] of Object.entries(this._raw)) if (localStorage.getItem(key) !== raw) { this.reload(); return; }
    } catch {}
  },

  _wl: null,

  get watchlist() {
    if (!this._wl) {
      try { this._wl = JSON.parse(this._read('kv_watchlist') || '[]'); }
      catch { this._wl = []; }
      if (!Array.isArray(this._wl)) this._wl = [];
    }
    return this._wl;
  },

  saveWl() { this._write('kv_watchlist', this._wl); },

  isInWatchlist(id) {
    return this.watchlist.includes(id);
  },

  // Watch status: { [animeId]: { s: status, m: 1 when set by hand, at } }.
  // A title is in "My shows" when it has a status. kv_watchlist stays the list of titles the user saved
  // themselves; titles that only got a status by being played are not added to it.
  _status: null,

  get statuses() {
    if (!this._status) {
      let saved = null;
      try { saved = JSON.parse(this._read('kv_status')); } catch {}
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        // Saved titles always have a status, even ones added by a tab still running an older version.
        this._status = this.fillStatuses(saved, this.watchlist, {});
      }
      else {
        // First run with statuses: give everything saved or started one. Finished shows turn
        // Completed as soon as their episode counts load (resolveStatus).
        this._status = this.fillStatuses({}, this.watchlist, this.progress);
        this._saveStatus();
      }
    }
    return this._status;
  },

  fillStatuses(statuses, watchlist, progress) {
    watchlist.forEach((id, i) => { if (!statuses[id]) statuses[id] = { s: 'planned', m: 0, at: i + 1 }; });
    for (const [id, e] of Object.entries(progress)) {
      if (!e?.ep) continue;
      if (!statuses[id] || (!statuses[id].m && statuses[id].s === 'planned')) statuses[id] = { s: 'watching', m: 0, at: e.at || 0 };
    }
    return statuses;
  },

  _saveStatus() { this._write('kv_status', this._status || {}); },

  status(id) {
    const s = this.statuses[id]?.s;
    return STATUSES_ORDER.includes(s) ? s : null;
  },

  isManual(id) { return !!this.statuses[id]?.m; },

  // Set by the user. It stays until they change it.
  setStatus(id, s) {
    if (!STATUSES_ORDER.includes(s)) return;
    this.fresh();
    this._touch(id);
    this.statuses[id] = { s, m: 1, at: Date.now() };
    if (!this.isInWatchlist(Number(id))) { this.watchlist.push(Number(id)); this.saveWl(); }
    this._saveStatus();
    showsChanged();
  },

  // Hand a status back to automatic updates.
  releaseStatus(id, media) {
    this.fresh();
    const e = this.progress[id];
    this._touch(id);
    this.statuses[id] = { s: e?.ep ? 'watching' : 'planned', m: 0, at: Date.now() };
    this._saveStatus();
    this.resolveStatus(id, media);
    showsChanged();
  },

  _autoStatus(id, s) {
    const cur = this.statuses[id];
    if (cur?.m || cur?.s === s) return;
    this._touch(id);
    this.statuses[id] = { s, m: 0, at: Date.now() };
    this._saveStatus();
    showsChanged();
  },

  // Work out the automatic status from progress. Leaves statuses set by hand alone.
  resolveStatus(id, media) {
    this.fresh();
    const cur = this.statuses[id];
    if (cur?.m || !this.progress[id]?.ep) return;
    const total = media?.episodes || 0;
    if (total && this.highestSeen(id) >= total && !this.unseen(id, total).count) this._autoStatus(id, 'completed');
    else if (total || cur?.s !== 'completed') this._autoStatus(id, 'watching');
  },

  // Something started playing, whether or not its player reports a position.
  markStarted(id) {
    this.fresh();
    const cur = this.statuses[id];
    if (!cur || (!cur.m && cur.s === 'planned')) this._autoStatus(id, 'watching');
  },

  // Take a title out of My shows. Its watch history stays.
  removeShow(id) {
    this.fresh();
    this._touch(id);
    delete this.statuses[id];
    this._saveStatus();
    const i = this.watchlist.indexOf(Number(id));
    if (i >= 0) { this.watchlist.splice(i, 1); this.saveWl(); }
    showsChanged();
  },

  // One-click add and remove. Returns true when added.
  toggleShow(id) {
    this.fresh();
    if (this.status(id)) { this.removeShow(id); return false; }
    this._touch(id);
    if (!this.isInWatchlist(id)) { this.watchlist.push(id); this.saveWl(); }
    this._autoStatus(id, this.progress[id]?.ep ? 'watching' : 'planned');
    this.resolveStatus(id, Track.known(id));
    return true;
  },

  // History was removed: automatic statuses that came from it go with it.
  _dropAuto(ids) {
    let changed = false;
    for (const id of ids) {
      const cur = this.statuses[id];
      if (!cur || cur.m || cur.s !== 'watching') continue;
      this._touch(id);
      if (this.isInWatchlist(Number(id))) this.statuses[id] = { ...cur, s: 'planned' };
      else delete this.statuses[id];
      changed = true;
    }
    if (changed) this._saveStatus();
    showsChanged();
  },

  // Player preferences
  _prefs: null,
  prefDefaults: {
    volume: 0.9, muted: false, rate: 1, quality: -1,
    lang: 'sub', subsOn: { sub: true, dub: false }, subLabel: '', subSize: 'm', subBg: false,
    autoNext: true, autoSkipIntro: false, autoSkipOutro: false,
    preferred: { sub: '', dub: '' }, theater: false
  },

  get prefs() {
    if (!this._prefs) {
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem('kv_player') || '{}') || {}; } catch {}
      this._prefs = { ...this.prefDefaults, ...saved };
      this._prefs.subsOn = { ...this.prefDefaults.subsOn, ...(saved.subsOn || {}) };
      this._prefs.preferred = { ...this.prefDefaults.preferred, ...(saved.preferred || {}) };
    }
    return this._prefs;
  },

  setPref(key, value) {
    this.prefs[key] = value;
    try { localStorage.setItem('kv_player', JSON.stringify(this._prefs)); } catch {}
  },

  // Watch progress: { [animeId]: { ep, at, hidden, upto, eps: { [ep]: { t, d, w, u } } } }
  //   upto: every episode up to this one was marked watched in one go
  //   w: finished before, now being rewatched   u: marked unwatched by the user
  _progress: null,

  get progress() {
    if (!this._progress) {
      try { this._progress = JSON.parse(this._read('kv_progress') || '{}') || {}; }
      catch { this._progress = {}; }
    }
    return this._progress;
  },

  saveProgress(animeId, ep, t, d) {
    if (!(d > 0) || !(t >= 0)) return;
    this.fresh();
    this._touch(animeId);
    const all = this.progress;
    const entry = all[animeId] || { eps: {} };
    const was = entry.eps[ep];
    const rec = { t: Math.round(t), d: Math.round(d) };
    if (t / d < FINISHED_AT) {
      if (was?.u) rec.u = 1;
      else if (this._recSeen(was) || (!was && ep <= (entry.upto || 0))) rec.w = 1;
    }
    entry.ep = ep;
    entry.at = Date.now();
    delete entry.hidden;
    entry.eps[ep] = rec;
    all[animeId] = entry;
    this._prune();
    this._saveProgress();
    this.resolveStatus(animeId, Track.known(animeId));
  },

  _prune() {
    const all = this.progress, ids = Object.keys(all);
    if (ids.length > MAX_TITLES) {
      ids.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)).slice(0, ids.length - MAX_TITLES).forEach(id => { this._touch(id); delete all[id]; });
    }
  },

  epProgress(animeId, ep) {
    const e = this.progress[animeId];
    return e?.eps?.[ep] || (e && ep <= (e.upto || 0) ? { t: 1, d: 1 } : null);
  },

  _recSeen(p) { return !!p && !p.u && (!!p.w || (p.d > 0 && p.t / p.d >= FINISHED_AT)); },

  isSeen(animeId, ep) {
    const e = this.progress[animeId], p = e?.eps?.[ep];
    return p ? this._recSeen(p) : !!e && ep <= (e.upto || 0);
  },

  highestSeen(animeId) {
    return this._top(this.progress[animeId]);
  },

  _top(e) {
    if (!e) return 0;
    let top = e.upto || 0;
    for (const [n, p] of Object.entries(e.eps || {})) if (+n > top && this._recSeen(p)) top = +n;
    return top;
  },

  seenCount(animeId) {
    const e = this.progress[animeId];
    if (!e) return 0;
    const upto = e.upto || 0;
    let n = upto;
    for (const [k, p] of Object.entries(e.eps || {})) {
      if (+k <= upto) { if (!this._recSeen(p)) n--; } else if (this._recSeen(p)) n++;
    }
    return n;
  },

  // Released episodes not watched yet: everything after the furthest one finished, plus any marked
  // unwatched. Earlier gaps don't count, since people skip episodes or start here partway through.
  unseen(animeId, released) {
    const top = this.highestSeen(animeId);
    const marked = Object.entries(this.progress[animeId]?.eps || {})
      .filter(([n, p]) => p.u && +n < top && +n <= released).map(([n]) => +n);
    const count = Math.max(0, released - top) + marked.length;
    return { count, next: count ? Math.min(...marked, top + 1) : null };
  },

  // Mark one episode (from = to) or a run of them as watched or not.
  markEpisodes(animeId, from, to, seen) {
    this.fresh();
    this._touch(animeId);
    const all = this.progress;
    const e = all[animeId] || { ep: 0, eps: {} };
    e.eps = e.eps || {};
    if (seen) {
      if (from === 1 && to > 1) {
        for (const n of Object.keys(e.eps)) if (+n <= to && !this._recSeen(e.eps[n])) delete e.eps[n];
        e.upto = Math.max(e.upto || 0, to);
      } else for (let n = from; n <= to; n++) {
        const d = e.eps[n]?.d > 1 ? e.eps[n].d : 1;
        e.eps[n] = { t: d, d };
      }
      e.at = Date.now();
    } else for (let n = from; n <= to; n++) e.eps[n] = { t: 0, d: 0, u: 1 };

    all[animeId] = e;
    const top = this._tidy(e);

    // Where "Continue" picks up: an episode in progress beyond the furthest watched one, else that one.
    const cur = e.eps[e.ep];
    if (!(cur && !this._recSeen(cur) && !cur.u && e.ep > top)) e.ep = top || Math.max(0, ...Object.keys(e.eps).map(Number));
    if (!e.ep) { delete all[animeId]; this._saveProgress(); this._dropAuto([animeId]); if (this.statuses[animeId]?.s === 'completed') this._reopen(animeId); showsChanged(); return; }
    this._prune();
    this._saveProgress();
    this.resolveStatus(animeId, Track.known(animeId));
    showsChanged();
  },

  // Unwatched marks at the end of the run, or past the furthest watched episode, say nothing extra.
  // Returns the furthest watched episode.
  _tidy(e) {
    while (e.upto > 0 && e.eps[e.upto]?.u) { delete e.eps[e.upto]; e.upto--; }
    if (!e.upto) delete e.upto;
    const top = this._top(e);
    for (const n of Object.keys(e.eps)) if (e.eps[n].u && +n > top) delete e.eps[n];
    return top;
  },

  // Every episode was marked unwatched, so an automatic Completed no longer holds.
  _reopen(id) {
    if (this.statuses[id].m) return;
    this._touch(id);
    this.statuses[id] = { s: 'watching', m: 0, at: Date.now() };
    this._dropAuto([id]);
  },

  lastEpisode(animeId) {
    return this.progress[animeId]?.ep || null;
  },

  // Hide a title from Continue Watching without deleting its history.
  hideContinue(animeId) {
    this.fresh();
    const e = this.progress[animeId];
    if (!e) return;
    this._touch(animeId);
    e.hidden = true;
    this._saveProgress();
  },

  removeProgress(animeId) {
    this.fresh();
    this._touch(animeId);
    delete this.progress[animeId];
    this._saveProgress();
    this._dropAuto([animeId]);
  },

  clearProgress() {
    this.fresh();
    const ids = Object.keys(this.progress);
    ids.forEach(id => this._touch(id));
    this._progress = {};
    this._saveProgress();
    this._dropAuto(ids);
  },

  _saveProgress() { this._write('kv_progress', this._progress || {}); },

  // Fraction watched of one episode (0..1), or null if never started.
  epFraction(animeId, ep) {
    const p = this.epProgress(animeId, ep);
    return p && p.d > 0 ? Math.min(1, p.t / p.d) : null;
  },

  // Search history (most recent first)
  get searches() {
    try { return JSON.parse(localStorage.getItem('kv_searches') || '[]') || []; } catch { return []; }
  },

  addSearch(q) {
    q = String(q || '').trim();
    if (q.length < 2) return;
    const list = [q, ...this.searches.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 10);
    try { localStorage.setItem('kv_searches', JSON.stringify(list)); } catch {}
  },

  removeSearch(q) {
    try { localStorage.setItem('kv_searches', JSON.stringify(this.searches.filter(x => x !== q))); } catch {}
  },

  clearSearches() {
    try { localStorage.removeItem('kv_searches'); } catch {}
  },

  // Site settings
  _settings: null,
  settingDefaults: { accent: 'peach', stars: true },

  get settings() {
    if (!this._settings) {
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem('kv_settings') || '{}') || {}; } catch {}
      this._settings = { ...this.settingDefaults, ...saved };
    }
    return this._settings;
  },

  setSetting(key, value) {
    this.settings[key] = value;
    try { localStorage.setItem('kv_settings', JSON.stringify(this._settings)); } catch {}
  },

  // Forget what's in memory and read localStorage again.
  reload() {
    this._wl = this._prefs = this._progress = this._settings = this._status = null;
    this._raw = {};
  },

  // Response cache: memory first, then sessionStorage so reloads stay fast.
  _cache: new Map(),
  _cacheTTL: 10 * 60 * 1000,

  async cached(key, fn, ttl = this._cacheTTL) {
    const now = Date.now();
    let c = this._cache.get(key);
    if (!c) {
      try {
        const raw = sessionStorage.getItem('kvc:' + key);
        if (raw) { c = JSON.parse(raw); this._cache.set(key, c); }
      } catch {}
    }
    if (c && now - c.t < ttl) return c.data;
    if (this._pending.has(key)) return this._pending.get(key);
    const p = (async () => {
      const data = await fn();
      if (data != null) {
        const entry = { data, t: Date.now() };
        this._cache.set(key, entry);
        try { sessionStorage.setItem('kvc:' + key, JSON.stringify(entry)); } catch {}
      }
      return data;
    })();
    this._pending.set(key, p);
    try { return await p; } finally { this._pending.delete(key); }
  },
  _pending: new Map()
};

function updateWlBadge() {
  const n = Object.keys(Store.statuses).length;
  document.querySelectorAll('[data-wl-count]').forEach(b => {
    b.textContent = n > 99 ? '99+' : n;
    b.hidden = n === 0;
  });
}

// Statuses or watched marks changed. Batched, so one action redraws once.
let _showsQueued = false;
function showsChanged() {
  if (_showsQueued) return;
  _showsQueued = true;
  queueMicrotask(() => {
    _showsQueued = false;
    document.dispatchEvent(new CustomEvent('shows'));
  });
}

// Another tab changed something: drop our copy so we don't write old data over it.
addEventListener('storage', e => {
  if (e.key !== null && !/^kv_(watchlist|progress|player|settings|status)$/.test(e.key)) return;
  Store.reload();
  showsChanged();
});
