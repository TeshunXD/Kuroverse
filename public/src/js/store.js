// Local storage-backed watchlist & cache
const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const Store = {
  _wl: null,

  get watchlist() {
    if (!this._wl) {
      try { this._wl = JSON.parse(localStorage.getItem('kv_watchlist') || '[]'); }
      catch { this._wl = []; }
      this._wl = Array.isArray(this._wl) ? [...new Set(this._wl.filter(id => Number.isSafeInteger(id) && id > 0))] : [];
    }
    return this._wl;
  },

  saveWl() {
    try { localStorage.setItem('kv_watchlist', JSON.stringify(this._wl)); } catch {}
  },

  isInWatchlist(id) {
    return this.watchlist.includes(id);
  },

  toggleWatchlist(id) {
    const wl = this.watchlist;
    const idx = wl.indexOf(id);
    if (idx >= 0) wl.splice(idx, 1);
    else wl.push(id);
    this.saveWl();
    updateWlBadge();
    return idx < 0; // true = added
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
      if (!isRecord(saved)) saved = {};
      this._prefs = { ...this.prefDefaults, ...saved };
      this._prefs.subsOn = { ...this.prefDefaults.subsOn, ...(saved.subsOn || {}) };
      this._prefs.preferred = { ...this.prefDefaults.preferred, ...(isRecord(saved.preferred) ? saved.preferred : {}) };
      for (const lang of ['sub', 'dub']) {
        if (typeof this._prefs.preferred[lang] !== 'string') this._prefs.preferred[lang] = '';
      }
      this._prefs.volume = Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : this.prefDefaults.volume;
      this._prefs.rate = Number.isFinite(saved.rate) && saved.rate > 0 ? Math.min(4, saved.rate) : this.prefDefaults.rate;
    }
    return this._prefs;
  },

  setPref(key, value) {
    this.prefs[key] = value;
    try { localStorage.setItem('kv_player', JSON.stringify(this._prefs)); } catch {}
  },

  // Watch progress: { [animeId]: { ep, at, eps: { [ep]: { t, d } } } }
  _progress: null,

  get progress() {
    if (!this._progress) {
      try { this._progress = JSON.parse(localStorage.getItem('kv_progress') || '{}') || {}; }
      catch { this._progress = {}; }
      if (!isRecord(this._progress)) this._progress = {};
      for (const [id, entry] of Object.entries(this._progress)) {
        if (!/^\d+$/.test(id) || !isRecord(entry)) delete this._progress[id];
        else {
          if (!isRecord(entry.eps)) entry.eps = {};
          if (!Number.isSafeInteger(entry.ep) || entry.ep <= 0) delete this._progress[id];
          else for (const [ep, value] of Object.entries(entry.eps)) {
            if (!/^\d+$/.test(ep) || !isRecord(value) || !Number.isFinite(value.t) || !Number.isFinite(value.d) || value.t < 0 || value.d <= 0) delete entry.eps[ep];
          }
        }
      }
    }
    return this._progress;
  },

  saveProgress(animeId, ep, t, d) {
    if (!Number.isSafeInteger(animeId) || animeId <= 0 || !Number.isSafeInteger(ep) || ep <= 0 ||
        !Number.isFinite(d) || !Number.isFinite(t) || d <= 0 || t < 0) return;
    const all = this.progress;
    const entry = all[animeId] || { eps: {} };
    entry.ep = ep;
    entry.at = Date.now();
    delete entry.hidden;
    entry.eps[ep] = { t: Math.round(Math.min(t, d)), d: Math.max(1, Math.round(d)) };
    all[animeId] = entry;
    const ids = Object.keys(all);
    if (ids.length > 60) {
      ids.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)).slice(0, ids.length - 60).forEach(id => delete all[id]);
    }
    try { localStorage.setItem('kv_progress', JSON.stringify(all)); } catch {}
  },

  epProgress(animeId, ep) {
    return this.progress[animeId]?.eps?.[ep] || null;
  },

  lastEpisode(animeId) {
    return this.progress[animeId]?.ep || null;
  },

  // Hide a title from Continue Watching without deleting its history.
  hideContinue(animeId) {
    const e = this.progress[animeId];
    if (!e) return;
    e.hidden = true;
    this._saveProgress();
  },

  removeProgress(animeId) {
    delete this.progress[animeId];
    this._saveProgress();
  },

  clearProgress() {
    this._progress = {};
    this._saveProgress();
  },

  _saveProgress() {
    try { localStorage.setItem('kv_progress', JSON.stringify(this._progress || {})); } catch {}
  },

  // Fraction watched of one episode (0..1), or null if never started.
  epFraction(animeId, ep) {
    const p = this.epProgress(animeId, ep);
    return p && p.d > 0 ? Math.min(1, p.t / p.d) : null;
  },

  // Search history (most recent first)
  get searches() {
    try {
      const saved = JSON.parse(localStorage.getItem('kv_searches') || '[]');
      return Array.isArray(saved) ? saved.filter(q => typeof q === 'string') : [];
    } catch { return []; }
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
      if (!isRecord(saved)) saved = {};
      this._settings = { ...this.settingDefaults, ...saved };
    }
    return this._settings;
  },

  setSetting(key, value) {
    this.settings[key] = value;
    try { localStorage.setItem('kv_settings', JSON.stringify(this._settings)); } catch {}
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
        if (raw) {
          const saved = JSON.parse(raw);
          if (isRecord(saved) && Number.isFinite(saved.t) && saved.data != null) {
            c = saved;
            this._cache.set(key, c);
          }
        }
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
  const n = Store.watchlist.length;
  document.querySelectorAll('[data-wl-count]').forEach(b => {
    b.textContent = n > 99 ? '99+' : n;
    b.hidden = n === 0;
  });
}

export { Store, updateWlBadge };
