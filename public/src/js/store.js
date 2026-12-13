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
