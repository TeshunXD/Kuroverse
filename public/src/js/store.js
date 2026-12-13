// Local storage-backed watchlist & cache
const Store = {
  _wl: null,

  get watchlist() {
    if (!this._wl) {
      try { this._wl = JSON.parse(localStorage.getItem('kv_watchlist') || '[]'); }
      catch { this._wl = []; }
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

  // Watch progress: { [animeId]: { ep, at, eps: { [ep]: { t, d } } } }
  _progress: null,

  get progress() {
    if (!this._progress) {
      try { this._progress = JSON.parse(localStorage.getItem('kv_progress') || '{}') || {}; }
      catch { this._progress = {}; }
    }
    return this._progress;
  },

  saveProgress(animeId, ep, t, d) {
    if (!(d > 0) || !(t >= 0)) return;
    const all = this.progress;
    const entry = all[animeId] || { eps: {} };
    entry.ep = ep;
    entry.at = Date.now();
    entry.eps[ep] = { t: Math.round(t), d: Math.round(d) };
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

  // Simple memory cache for API responses
  _cache: new Map(),
  _cacheTTL: 5 * 60 * 1000,

  async cached(key, fn) {
    const c = this._cache.get(key);
    if (c && Date.now() - c.t < this._cacheTTL) return c.data;
    const data = await fn();
    this._cache.set(key, { data, t: Date.now() });
    return data;
  }
};

function updateWlBadge() {
  const badge = document.getElementById('wlBadge');
  const n = Store.watchlist.length;
  if (n > 0) {
    badge.textContent = n > 9 ? '9+' : n;
    badge.classList.add('show');
  } else {
    badge.classList.remove('show');
  }
}
