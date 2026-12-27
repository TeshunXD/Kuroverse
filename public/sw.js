// Kuroverse service worker. It does two things: it shows the page below when a visit fails because there
// is no connection, and it shows notifications for new episodes. It never stores pages, scripts or styles:
// those always come from the network (or the browser's own cache, which checks with the server), so a new
// deploy shows on the next load. It ignores requests for /api/*, other sites, video and everything else
// that isn't opening a page.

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

/* ---------- notifications ---------- */
// push.js on the page leaves what is needed here in IndexedDB, since this can't read localStorage:
//   push   { sub: { endpoint, keys }, key, ids, info: { [id]: [furthest watched episode, title] } }, absent while off
//   shown  { [id]: last episode announced }, written here

function saved(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('kuroverse', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction('kv', mode), req = run(t.objectStore('kv'));
      t.oncomplete = () => { open.result.close(); resolve(req.result); };
      t.onerror = t.onabort = () => { open.result.close(); reject(t.error); };
    };
  });
}
const get = key => saved('readonly', s => s.get(key)).catch(() => null);
const put = (key, value) => saved('readwrite', s => s.put(value, key)).catch(() => {});

const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

// Ask a page something. Null when it doesn't answer: it is asleep, or from before notifications.
const ask = (client, msg) => new Promise(resolve => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = e => resolve(e.data);
  setTimeout(resolve, 500, null);
  client.postMessage({ kv: 'push', ...msg }, [port2]);
});

const show = (title, options) => self.registration.showNotification(title, { icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', ...options });

self.addEventListener('push', e => e.waitUntil(announce(e.data)));

async function announce(data) {
  let msg = null;
  try { msg = data.json(); } catch {}
  if (msg?.t === 'test') return show('Notifications work', { body: 'New episodes of your shows will be announced like this.', tag: 'test', renotify: true, data: { url: '/' } });

  const list = (Array.isArray(msg?.list) ? msg.list : []).filter(x => Array.isArray(x) && x.slice(0, 3).every(Number.isInteger));
  // Every push has to show something, or the browser may take the permission away.
  if (!list.length) return show('New episodes', { body: 'Shows you follow have new episodes.', tag: 'new', data: { url: '/#/library/watchlist?sort=new' } });

  const { info = {}, sub } = await get('push') || {}, shown = await get('shown') || {};
  const known = id => Math.max(info[id]?.[0] || 0, shown[id] || 0);
  const fresh = list.filter(([id, , last]) => last > known(id)).map(([id, first, last, title]) => [id, Math.max(first, known(id) + 1), last, title]);
  // Watched or announced already. Shown without sound or vibration, since it can't be left out.
  const quiet = !fresh.length, items = quiet ? list : fresh;
  const n = quiet ? list.length : msg.n - (list.length - fresh.length);
  const name = ([id, , , title]) => title || info[id]?.[1] || 'A show you follow';
  const eps = ([, first, last]) => (first === last ? `Episode ${last}` : `Episodes ${first} to ${last}`);

  for (const [id, , last] of list) shown[id] = Math.max(shown[id] || 0, last);
  const ids = Object.keys(shown);
  if (ids.length > 600) ids.slice(0, ids.length - 600).forEach(id => delete shown[id]);
  await put('shown', shown);

  const one = items.length === 1 && n === 1 ? items[0] : null;
  // Someone looking at the site gets a line on the page instead. Safari allows no exception to showing one.
  if (!/\.push\.apple\.com\//.test(sub?.endpoint || '.push.apple.com/')) {
    const here = (await windows()).find(c => c.focused && c.visibilityState === 'visible');
    if (here && await ask(here, { do: 'news', text: quiet ? '' : one ? `${eps(one)} of ${name(one)} ${one[1] === one[2] ? 'has' : 'have'} aired` : `New episodes of ${n} of your shows have aired` })) return;
  }

  if (one) {
    const aired = `${eps(one)} ${one[1] === one[2] ? 'has' : 'have'} aired.`;
    return show(name(one), {
      body: quiet ? `${aired} You've seen this already.` : `${aired} It can take a few hours to be playable here.`,
      tag: `ep-${one[0]}`, renotify: !quiet, silent: quiet, data: { url: `/#/anime/${one[0]}?tab=episodes` }
    });
  }
  const lines = items.slice(0, 5).map(x => `${name(x)}: ${eps(x).toLowerCase()}`);
  if (n > lines.length) lines.push(`and ${n - lines.length} more`);
  return show(quiet ? 'Episodes you\'ve seen have aired' : `${n} shows have new episodes`, {
    body: lines.join('\n'), tag: 'new', renotify: !quiet, silent: quiet, data: { url: '/#/library/watchlist?sort=new' }
  });
}

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(visit(new URL(e.notification.data?.url || '/', self.location.origin)));
});

// Use a tab that is open, unless it is playing something. One that doesn't answer may be playing too, but
// it is still better than a second copy of the site.
async function visit(url) {
  const tabs = (await windows()).sort((a, b) => b.focused - a.focused || (b.visibilityState === 'visible') - (a.visibilityState === 'visible'));
  const state = await Promise.all(tabs.map(c => ask(c, { do: 'free' })));
  const free = tabs[state.indexOf('free')], silent = tabs[state.indexOf(null)];
  try {
    if (free) { await free.focus(); free.postMessage({ kv: 'push', do: 'open', hash: url.hash }); return; }
    if (silent) { await silent.focus(); await silent.navigate(url.href); return; }
  } catch {}
  await self.clients.openWindow(url.href);
}

// The browser replaced the subscription. Tell the server; if that fails, the next visit to the site does.
self.addEventListener('pushsubscriptionchange', e => e.waitUntil(renew(e.newSubscription)));

async function renew(sub) {
  const state = await get('push');
  if (!state?.sub) return;
  sub = sub || await self.registration.pushManager.getSubscription() || await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: state.key });
  const res = await fetch('/api/push', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sub, ids: state.ids, old: state.sub }) });
  if (res.ok) await put('push', { ...state, sub: sub.toJSON() });
}

/* ---------- offline page ---------- */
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
