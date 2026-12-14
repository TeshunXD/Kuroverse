// Kuroto streaming API. JSON goes through our Worker (/api/*); media is loaded
// straight from Kuroto's proxy, which already sends CORS headers.
const Kuroto = {
  base: 'https://kuroto.vercel.app',

  abs(url) {
    return /^https?:\/\//i.test(url) ? url : this.base + url;
  },

  async getJSON(url, ms = 25000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  },

  episodes(anilistId) {
    return this.getJSON(`/api/watch/${anilistId}`);
  },

  watch(anilistId, ep) {
    return this.getJSON(`/api/watch/${anilistId}/${ep}`);
  },

  // Episode list -> [{ number, title, thumbnail, filler, recap, airDate }], one per number.
  // Kuroto's list comes from TVDB. When it holds a main season plus specials, the first
  // entry for each number is the main episode. When TVDB numbers every arc from 1 again
  // (long runners like One Piece), titles can't be matched to absolute numbers, so none are used.
  normalizeEpisodes(data) {
    const raw = Array.isArray(data?.episodes) ? data.episodes : [];
    const ones = raw.filter(e => Number(e?.number) === 1).length;
    if (ones > 2) return [];
    const byNum = new Map();
    for (const e of raw) {
      const n = Number(e?.number);
      if (!Number.isInteger(n) || n <= 0 || byNum.has(n)) continue;
      byNum.set(n, {
        number: n,
        title: typeof e.title === 'string' ? e.title : '',
        thumbnail: typeof e.thumbnail === 'string' && /^https:\/\//.test(e.thumbnail) ? e.thumbnail : '',
        filler: !!e.filler, recap: !!e.recap,
        airDate: typeof e.airDate === 'string' ? e.airDate : ''
      });
    }
    return [...byNum.values()].sort((a, b) => a.number - b.number);
  },

  // "/e/<base64url json>" -> { stream, subs, intro, outro, ... }
  decode(src) {
    const m = /^\/e\/([^/?#]+)/.exec(src || '');
    if (!m) return null;
    try {
      const b64 = decodeURIComponent(m[1]).replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      const cfg = JSON.parse(new TextDecoder().decode(bytes));
      return cfg && typeof cfg.stream === 'string' ? cfg : null;
    } catch {
      return null;
    }
  }
};

export { Kuroto };
