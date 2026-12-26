// Kuroverse service worker. Its only job is to show the page below when a visit fails because there
// is no connection. It never stores anything: pages, scripts and styles always come from the network
// (or the browser's own cache, which checks with the server), so a new deploy shows on the next load.
// It ignores /api/*, other sites, video and every request that isn't opening a page.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.mode !== 'navigate' || req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(req).catch(() => new Response(OFFLINE, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  })));
});

// Self-contained, since nothing else can load. The lists come from a summary the site keeps in
// localStorage (see track.js) and are written as text, never as HTML.
const OFFLINE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="theme-color" content="#0e0e0f">
<title>Offline | Kuroverse</title>
<style>
  :root { --accent: #ffd5b0; color-scheme: dark; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { min-height: 100vh; background: #0e0e0f; color: #eeebe5; font: 400 14px/1.6 ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; padding: 24px 20px 48px; }
  main { max-width: 560px; margin: 12vh auto 0; }
  .brand { font-weight: 700; font-size: 15px; color: var(--accent); }
  h1 { font-size: 30px; line-height: 1.15; margin: 14px 0 12px; }
  p { color: #c3bfb7; max-width: 52ch; }
  button { margin-top: 22px; height: 44px; padding: 0 22px; border: 0; border-radius: 999px; background: var(--accent); color: #1c140d; font: inherit; font-weight: 600; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  h2 { font-size: 14px; margin: 38px 0 6px; }
  li { list-style: none; display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid rgba(255, 255, 255, .08); font-size: 13px; }
  li span:last-child { color: #8d8981; text-align: right; flex: none; }
  li span:first-child { min-width: 0; overflow-wrap: anywhere; }
</style>
</head>
<body>
<main>
  <div class="brand">Kuroverse</div>
  <h1>You're offline</h1>
  <p>Kuroverse needs a connection to load shows and video. Your shows, history and settings are safe on this device. This page reloads by itself when you're back online.</p>
  <button id="retry">Try again</button>
  <div id="lists"></div>
</main>
<script>
  document.getElementById('retry').onclick = function () { location.reload(); };
  addEventListener('online', function () { location.reload(); });
  try {
    var hex = { mint: '#b8ead0', lilac: '#d6cbff', sky: '#b9dbff', rose: '#ffc3d0' }[(JSON.parse(localStorage.getItem('kv_settings')) || {}).accent];
    if (hex) document.documentElement.style.setProperty('--accent', hex);
  } catch (e) {}
  try {
    var saved = JSON.parse(localStorage.getItem('kv_offline')) || {}, box = document.getElementById('lists');
    var list = function (title, rows) {
      if (!rows.length) return;
      var h = document.createElement('h2'), ul = document.createElement('ul');
      h.textContent = title;
      rows.forEach(function (r) {
        var li = document.createElement('li');
        r.forEach(function (text) { var s = document.createElement('span'); s.textContent = text; li.append(s); });
        ul.append(li);
      });
      box.append(h, ul);
    };
    list('Waiting for you', (saved.news || []).map(function (n) { return [n.t, 'EP ' + n.n + ' next, ' + n.c + ' new']; }));
    list('Airing next', (saved.next || []).filter(function (n) { return n.a * 1000 > Date.now(); }).map(function (n) {
      return [n.t, 'EP ' + n.e + ', ' + new Date(n.a * 1000).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })];
    }));
  } catch (e) {}
</script>
</body>
</html>`;
