// Hash-based router
const router = {
  routes: {},

  on(path, handler) {
    this.routes[path] = handler;
  },

  go(path) {
    location.hash = path === '/' ? '' : path;
  },

  current() {
    return location.hash.slice(1) || '/';
  },

  async resolve() {
    const path = this.current();
    // Update nav active state
    document.querySelectorAll('[data-route]').forEach(b => {
      b.classList.toggle('active', b.dataset.route === path);
    });

    // Match route
    for (const [pattern, handler] of Object.entries(this.routes)) {
      const params = matchRoute(pattern, path);
      if (params !== null) {
        await handler(params);
        return;
      }
    }
    // 404 fallback
    if (this.routes['/']) await this.routes['/']({});
  },

  init() {
    window.addEventListener('hashchange', () => this.resolve());
    // Nav button clicks
    document.querySelectorAll('[data-route]').forEach(b => {
      b.addEventListener('click', () => this.go(b.dataset.route));
    });
  }
};

function matchRoute(pattern, path) {
  if (pattern === path) return {};
  const pp = pattern.split('/');
  const rp = path.split('/');
  if (pp.length !== rp.length) return null;
  const params = {};
  for (let i = 0; i < pp.length; i++) {
    if (pp[i].startsWith(':')) params[pp[i].slice(1)] = rp[i];
    else if (pp[i] !== rp[i]) return null;
  }
  return params;
}
