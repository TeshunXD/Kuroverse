// Hash router: "#/path/:param?key=value"
const router = {
  routes: [],
  token: 0,
  path: '/',
  query: {},
  onError: null,

  on(pattern, handler) {
    this.routes.push({ parts: pattern.split('/'), handler, pattern });
  },

  go(path) {
    const target = path === '/' ? '' : path;
    if (location.hash.slice(1) === target || (target === '' && !location.hash)) this.resolve();
    else location.hash = target;
  },

  // Change the query string without adding a history entry or re-rendering.
  replaceQuery(query) {
    const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length))
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])).toString();
    history.replaceState(history.state, '', '#' + this.path + (qs ? '?' + qs : ''));
    this.query = Object.fromEntries(new URLSearchParams(qs));
  },

  parse() {
    const raw = location.hash.slice(1) || '/';
    const [path, qs = ''] = raw.split('?');
    return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs)) };
  },

  // True while the render that got this token is still the current page.
  live(tok) {
    return tok === this.token;
  },

  async resolve() {
    const { path, query } = this.parse();
    const samePage = path === this.path && this._resolved;
    this.path = path;
    this.query = query;
    this._resolved = true;
    const tok = ++this.token;
    document.dispatchEvent(new CustomEvent('route', { detail: { path, query } }));

    for (const r of this.routes) {
      const params = match(r.parts, path.split('/'));
      if (params) {
        if (!samePage) window.scrollTo(0, 0);
        try { await r.handler(params, query, tok); }
        catch (err) {
          console.error(err);
          if (this.live(tok)) this.onError?.(err);
        }
        return;
      }
    }
    const fallback = this.routes.find(r => r.pattern === '*');
    if (fallback) {
      try { await fallback.handler({}, query, tok); }
      catch (err) { console.error(err); if (this.live(tok)) this.onError?.(err); }
    }
  },

  init() {
    window.addEventListener('hashchange', () => this.resolve());
  }
};

function match(pp, rp) {
  if (pp.length !== rp.length) return null;
  const params = {};
  for (let i = 0; i < pp.length; i++) {
    if (pp[i].startsWith(':')) {
      try { params[pp[i].slice(1)] = decodeURIComponent(rp[i]); }
      catch { return null; }
    }
    else if (pp[i] !== rp[i]) return null;
  }
  return params;
}

export { router, match };
