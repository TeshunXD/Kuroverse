// App shell: navigation, search, profile drawer, background, player history.

const ACCENTS = {
  peach: ['#ffd5b0', 'Peach'],
  mint: ['#b8ead0', 'Mint'],
  lilac: ['#d6cbff', 'Lilac'],
  sky: ['#b9dbff', 'Sky'],
  rose: ['#ffc3d0', 'Rose']
};

function applyAccent() {
  const [hex] = ACCENTS[Store.settings.accent] || ACCENTS.peach;
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const s = document.documentElement.style;
  s.setProperty('--accent', hex);
  s.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
  s.setProperty('--accent-dim', `rgba(${r}, ${g}, ${b}, 0.14)`);
  s.setProperty('--accent-hover', `color-mix(in srgb, ${hex} 80%, #fff)`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#0e0e0f');
}
applyAccent();

/* ---------- navigation ---------- */
function navKey(path) {
  if (path === '/') return 'home';
  return ['discover', 'browse', 'genres', 'schedule', 'library'].find(k => path === '/' + k || path.startsWith('/' + k + '/')) || '';
}

function syncNav(path) {
  const key = navKey(path);
  document.querySelectorAll('[data-nav]').forEach(a => {
    const on = a.dataset.nav === key;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const pill = document.getElementById('navPill');
  const ink = pill.querySelector('.nav-ink');
  const on = pill.querySelector('.on');
  if (on && pill.offsetParent) {
    ink.style.opacity = 1;
    ink.style.width = on.offsetWidth + 'px';
    ink.style.transform = `translateX(${on.offsetLeft}px)`;
  } else ink.style.opacity = 0;
}

document.addEventListener('route', e => {
  document.title = 'Kuroverse';
  closeSheets();
  Menu.close();
  requestAnimationFrame(() => syncNav(e.detail.path));
});
addEventListener('resize', () => { syncNav(router.path); moveInk(document); });
document.fonts?.ready.then(() => { syncNav(router.path); moveInk(document); });

addEventListener('scroll', () => {
  document.body.classList.toggle('scrolled', scrollY > 24);
}, { passive: true });

async function goRandom() {
  try {
    toast('Picking a random anime…');
    const id = await AL.random();
    router.go(`/anime/${id}`);
  } catch {
    toast('Couldn\'t pick one. Try again.');
  }
}

/* ---------- sheets (search, profile) ---------- */
let lastFocus = null;
function openSheet(id) {
  closeSheets();
  const el = document.getElementById(id);
  lastFocus = document.activeElement;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('open'));
  document.body.classList.add('sheet-open');
}

function closeSheets() {
  document.querySelectorAll('.sheet.open').forEach(el => {
    el.classList.remove('open');
    setTimeout(() => { if (!el.classList.contains('open')) el.hidden = true; }, 260);
  });
  if (document.body.classList.contains('sheet-open')) {
    document.body.classList.remove('sheet-open');
    lastFocus?.focus?.({ preventScroll: true });
  }
}

document.addEventListener('click', e => {
  if (e.target.closest('[data-close]')) closeSheets();
});

/* ---------- search palette ---------- */
const pal = {
  input: document.getElementById('palInput'),
  body: document.getElementById('palBody'),
  seq: 0, timer: 0, sel: -1
};

function openSearch(q = '') {
  openSheet('searchSheet');
  pal.input.value = q;
  setTimeout(() => pal.input.focus(), 30);
  drawSearch();
}

function palItems() { return [...pal.body.querySelectorAll('[data-item]')]; }

function setSel(i) {
  const items = palItems();
  pal.sel = items.length ? (i + items.length) % items.length : -1;
  items.forEach((el, k) => el.classList.toggle('sel', k === pal.sel));
  const cur = items[pal.sel];
  if (cur) { cur.scrollIntoView({ block: 'nearest' }); pal.input.setAttribute('aria-activedescendant', cur.id); }
  else pal.input.removeAttribute('aria-activedescendant');
}

async function drawSearch() {
  const q = pal.input.value.trim();
  const seq = ++pal.seq;
  clearTimeout(pal.timer);
  pal.sel = -1;
  if (q.length < 2) {
    const recent = Store.searches;
    let trending = [];
    try { trending = (await Store.cached('home', () => AL.home())).trending.slice(0, 6); } catch {}
    if (seq !== pal.seq) return;
    pal.body.innerHTML = `
      ${recent.length ? `<div class="pal-group"><div class="pal-label"><span>Recent searches</span><button class="link-btn" data-clear-recent>Clear</button></div>
        ${recent.map((r, i) => `<div class="pal-item" role="option" id="pi-r${i}" data-item data-q="${esc(r)}">${icon('history')}<span class="pal-text">${esc(r)}</span><button class="icon-btn sm" data-forget="${esc(r)}" aria-label="Remove ${esc(r)} from recent searches">${icon('close')}</button></div>`).join('')}</div>` : ''}
      ${trending.length ? `<div class="pal-group"><div class="pal-label"><span>Trending now</span></div>
        ${trending.map(m => palResult(m)).join('')}</div>` : ''}
      ${!recent.length && !trending.length ? `<p class="pal-hint">Type at least two letters to search.</p>` : ''}`;
    return;
  }
  pal.body.innerHTML = `<div class="pal-group">${Array(4).fill('<div class="pal-item skel-row"><span class="skel" style="width:40px;height:56px"></span><span class="skel" style="height:14px;width:60%"></span></div>').join('')}</div>`;
  pal.timer = setTimeout(async () => {
    try {
      const res = await Store.cached(`s:${q.toLowerCase()}`, () => AL.browse({ q }, 1, 8), 5 * 60 * 1000);
      if (seq !== pal.seq) return;
      pal.body.innerHTML = res.media.length
        ? `<div class="pal-group" role="listbox" id="palList">${res.media.map(m => palResult(m)).join('')}
            <a class="pal-item pal-all" role="option" id="pi-all" data-item href="#/browse?q=${encodeURIComponent(q)}" data-save="${esc(q)}">${icon('manage_search')}<span class="pal-text">See all results for “${esc(q)}”</span></a></div>`
        : `<p class="pal-hint">No anime matches “${esc(q)}”. Check the spelling or try the Japanese title.</p>`;
      if (res.media.length) setSel(0);
    } catch {
      if (seq === pal.seq) pal.body.innerHTML = `<p class="pal-hint">Search isn't responding. Try again in a moment.</p>`;
    }
  }, 220);
}

function palResult(m) {
  const t = getTitle(m);
  const alt = m.title.romaji && m.title.romaji !== t ? m.title.romaji : '';
  const meta = [formatLabel(m.format), m.seasonYear, m.episodes ? `${m.episodes} ep` : '', statusLabel(m.status)].filter(Boolean);
  return `<a class="pal-item pal-media" role="option" id="pi-m${m.id}" data-item href="#/anime/${m.id}" data-save="${esc(pal.input.value.trim())}">
    <span class="pal-cover">${img(m.coverImage?.large, '')}</span>
    <span class="pal-text"><b>${esc(t)}</b>${alt ? `<small>${esc(alt)}</small>` : ''}<small class="pal-meta">${meta.map(x => `<span>${esc(x)}</span>`).join('')}</small></span>
    ${getScore(m) ? `<span class="pal-score">${icon('star')}${getScore(m)}</span>` : ''}</a>`;
}

pal.input.addEventListener('input', drawSearch);
pal.input.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); setSel(pal.sel + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(pal.sel - 1); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const cur = palItems()[pal.sel];
    if (cur) cur.click();
    else if (pal.input.value.trim().length >= 2) { const q = pal.input.value.trim(); Store.addSearch(q); router.go(`/browse?q=${encodeURIComponent(q)}`); }
  }
});
pal.body.addEventListener('mousemove', e => {
  const it = e.target.closest('[data-item]');
  if (it) { const i = palItems().indexOf(it); if (i !== pal.sel) setSel(i); }
});
pal.body.addEventListener('click', e => {
  const forget = e.target.closest('[data-forget]');
  if (forget) { e.stopPropagation(); Store.removeSearch(forget.dataset.forget); drawSearch(); pal.input.focus(); return; }
  if (e.target.closest('[data-clear-recent]')) { Store.clearSearches(); drawSearch(); pal.input.focus(); return; }
  const it = e.target.closest('[data-item]');
  if (!it) return;
  if (it.dataset.q) { pal.input.value = it.dataset.q; drawSearch(); pal.input.focus(); return; }
  if (it.dataset.save) Store.addSearch(it.dataset.save);
  closeSheets();
});

/* ---------- profile drawer ---------- */
function openProfile() {
  drawProfile();
  openSheet('profileSheet');
  setTimeout(() => document.querySelector('#profileSheet .drawer-close')?.focus(), 30);
}

function drawProfile() {
  const prog = Object.values(Store.progress);
  let finished = 0, seconds = 0;
  Object.keys(Store.progress).forEach(id => { finished += Store.seenCount(id); });
  prog.forEach(e => Object.values(e.eps || {}).forEach(p => { seconds += p.t || 0; }));
  const hours = seconds / 3600;
  const P = Store.prefs, S = Store.settings;
  const sw = (key, label, on, kind = 'pref') => `<label class="switch-row"><span>${label}</span><input type="checkbox" class="switch" data-${kind}="${key}"${on ? ' checked' : ''}></label>`;
  document.getElementById('profileBody').innerHTML = `
    <section class="pd-sec">
      <h3>On this device</h3>
      <dl class="stats">
        <div><dt>Titles started</dt><dd>${prog.length}</dd></div>
        <div><dt>Episodes finished</dt><dd>${finished}</dd></div>
        <div><dt>Time watched</dt><dd>${hours >= 1 ? `${hours.toFixed(1)} h` : `${Math.round(seconds / 60)} min`}</dd></div>
        <div><dt>My shows</dt><dd>${Object.keys(Store.statuses).length}</dd></div>
      </dl>
      <p class="muted small">There are no accounts. Your history, shows and settings stay in this browser unless you move them with a backup.</p>
    </section>
    <section class="pd-sec">
      <h3>Appearance</h3>
      <div class="swatches" role="radiogroup" aria-label="Accent color">
        ${Object.entries(ACCENTS).map(([k, [hex, name]]) => `<button role="radio" aria-checked="${S.accent === k}" class="swatch${S.accent === k ? ' on' : ''}" data-accent="${k}" style="--c:${hex}" aria-label="${name}" title="${name}"></button>`).join('')}
      </div>
      ${sw('stars', 'Starfield background', S.stars, 'setting')}
    </section>
    <section class="pd-sec">
      <h3>Player defaults</h3>
      <div class="seg-row"><span>Audio</span><div class="seg" role="radiogroup" aria-label="Default audio">
        <button role="radio" aria-checked="${P.lang !== 'dub'}" data-lang="sub" class="${P.lang !== 'dub' ? 'on' : ''}">Sub</button>
        <button role="radio" aria-checked="${P.lang === 'dub'}" data-lang="dub" class="${P.lang === 'dub' ? 'on' : ''}">Dub</button></div></div>
      <div class="seg-row"><span>Subtitle size</span><div class="seg" role="radiogroup" aria-label="Subtitle size">
        ${[['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL']].map(([k, l]) => `<button role="radio" aria-checked="${P.subSize === k}" data-subsize="${k}" class="${P.subSize === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${sw('autoNext', 'Play next episode automatically', P.autoNext)}
      ${sw('autoSkipIntro', 'Skip intros automatically', P.autoSkipIntro)}
      ${sw('autoSkipOutro', 'Skip outros automatically', P.autoSkipOutro)}
      <p class="muted small">Auto skip works on direct streams that include intro and outro times.</p>
    </section>
    <section class="pd-sec" id="backupSec">
      <h3>Backup and transfer</h3>
      <p class="muted small">Save everything to a file, then import it in another browser or on another device.</p>
      <button class="btn btn-line full" data-backup="export">${icon('download')}<span>Export my data</span></button>
      <button class="btn btn-line full" data-backup="pick">${icon('upload')}<span>Import a backup</span></button>
      <input type="file" id="backupFile" accept=".json,application/json" hidden>
      <div id="backupPanel" aria-live="polite"></div>
    </section>
    <section class="pd-sec">
      <h3>Data</h3>
      <button class="btn btn-line full" data-wipe="search">${icon('search_off')}<span>Clear search history</span></button>
      <button class="btn btn-line full danger" data-wipe="watch">${icon('delete')}<span>Clear watch history</span></button>
    </section>`;
}

document.getElementById('profileBody').addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'backupFile') { if (t.files[0]) readBackup(t.files[0]); t.value = ''; return; }
  if (t.dataset.pref) Store.setPref(t.dataset.pref, t.checked);
  if (t.dataset.setting) { Store.setSetting(t.dataset.setting, t.checked); if (t.dataset.setting === 'stars') Stars.sync(); }
});
document.getElementById('profileBody').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.accent) { Store.setSetting('accent', b.dataset.accent); applyAccent(); drawProfile(); document.querySelector(`[data-accent="${b.dataset.accent}"]`)?.focus(); }
  if (b.dataset.lang) { Store.setPref('lang', b.dataset.lang); drawProfile(); }
  if (b.dataset.subsize) { Store.setPref('subSize', b.dataset.subsize); drawProfile(); }
  if (b.dataset.backup) backupAction(b.dataset.backup);
  if (b.dataset.wipe === 'search') { Store.clearSearches(); toast('Search history cleared'); }
  if (b.dataset.wipe === 'watch') {
    if (!confirm('Clear your whole watch history? Continue watching and episode progress will be reset.')) return;
    Store.clearProgress(); toast('Watch history cleared'); drawProfile(); Page.onWatchChange?.();
  }
});

/* ---------- backup ---------- */
let pendingBackup = null;

async function readBackup(file) {
  const panel = document.getElementById('backupPanel');
  pendingBackup = null;
  try {
    const b = await Backup.read(file);
    pendingBackup = b;
    const { shows, history } = b.counts;
    const made = b.exportedAt ? `, saved ${new Date(b.exportedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}` : '';
    panel.innerHTML = `
      <div class="backup-box">
        <h4 tabindex="-1">Import this backup?</h4>
        <p class="backup-name">${esc(file.name.slice(0, 80))}</p>
        <p>${shows} ${shows === 1 ? 'show' : 'shows'} and ${history} with watch history${esc(made)}.</p>
        ${b.skipped ? `<p class="backup-warn">${b.skipped} ${b.skipped === 1 ? 'entry isn\'t' : 'entries aren\'t'} valid and will be left out.</p>` : ''}
        <button class="btn btn-accent full" data-backup="merge">${icon('merge')}<span>Merge</span></button>
        <p class="muted small">Adds to what's here and keeps the furthest progress. This device's settings stay.</p>
        <button class="btn btn-line full danger" data-backup="replace">${icon('swap_horiz')}<span>Replace</span></button>
        <p class="muted small">Deletes what's here and uses the backup, settings included.</p>
        <button class="btn btn-ghost full" data-backup="cancel">Cancel</button>
      </div>`;
    panel.querySelector('h4').focus();
  } catch (err) {
    panel.innerHTML = `<p class="backup-err" role="alert">${icon('error')}<span>${esc(err.message)}</span></p>`;
  }
  panel.scrollIntoView({ block: 'nearest' });
}

function backupAction(act) {
  const panel = document.getElementById('backupPanel');
  if (act === 'export') { Backup.download(); toast('Backup saved to your downloads'); return; }
  if (act === 'pick') { document.getElementById('backupFile').click(); return; }
  if (act === 'cancel') { pendingBackup = null; panel.innerHTML = ''; document.querySelector('[data-backup="pick"]').focus(); return; }
  if (!pendingBackup) return;
  if (act === 'replace' && !confirm('Replace everything on this device with the backup? Your shows, history and settings here will be deleted.')) return;
  try {
    Backup.apply(pendingBackup, act);
  } catch (err) {
    panel.innerHTML = `<p class="backup-err" role="alert">${icon('error')}<span>${esc(err.message)}</span></p>`;
    return;
  }
  pendingBackup = null;
  applyAccent();
  Stars.sync();
  router.resolve(); // also closes the drawer
  Track.sync();
  toast(act === 'merge' ? 'Backup merged' : 'Backup restored');
}

/* ---------- starfield ---------- */
const Stars = (() => {
  const c = document.getElementById('stars');
  const ctx = c.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let stars = [], raf = 0, w = 0, h = 0, dpr = 1, last = 0;

  function size() {
    dpr = Math.min(2, devicePixelRatio || 1);
    w = innerWidth; h = innerHeight;
    c.width = w * dpr; c.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round(Math.min(140, (w * h) / 11000));
    stars = Array.from({ length: n }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      r: Math.random() < 0.85 ? 0.6 + Math.random() * 0.5 : 1.1 + Math.random() * 0.6,
      v: 4 + Math.random() * 10, ph: Math.random() * Math.PI * 2, tw: 0.4 + Math.random() * 1.2
    }));
  }

  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - (last || t)) / 1000);
    last = t;
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      s.y += s.v * dt;
      s.x += s.v * 0.25 * dt;
      if (s.y > h + 2) { s.y = -2; s.x = Math.random() * w; }
      if (s.x > w + 2) s.x = -2;
      const a = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(s.ph + t / 1000 * s.tw));
      ctx.globalAlpha = a;
      ctx.fillStyle = '#e8e4dc';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawStill() {
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) { ctx.globalAlpha = 0.35; ctx.fillStyle = '#e8e4dc'; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill(); }
  }

  function sync() {
    cancelAnimationFrame(raf); raf = 0; last = 0;
    const on = Store.settings.stars;
    c.hidden = !on;
    if (!on) return;
    if (reduce.matches) { drawStill(); return; }
    if (document.hidden || (window.Player && Player.isOpen())) return;
    raf = requestAnimationFrame(frame);
  }

  size();
  addEventListener('resize', () => { size(); sync(); });
  document.addEventListener('visibilitychange', sync);
  reduce.addEventListener?.('change', sync);
  return { sync };
})();

/* ---------- player hooks ---------- */
// Opening the player adds a history entry, so the back button closes it instead of leaving the page.
document.addEventListener('player:open', () => {
  closeSheets();
  if (!history.state?.kvPlayer) history.pushState({ kvPlayer: true }, '', location.href);
  Stars.sync();
});
document.addEventListener('player:close', () => {
  if (history.state?.kvPlayer) history.back();
  Stars.sync();
  Page.onWatchChange?.();
  Track.sync();
});
addEventListener('popstate', () => {
  if (Player.isOpen() && !history.state?.kvPlayer) Player.close();
});

// Play buttons and continue-watching controls anywhere on the page.
document.addEventListener('click', e => {
  const play = e.target.closest('[data-play]');
  if (play) { e.preventDefault(); launchPlayer(Number(play.dataset.play), Number(play.dataset.ep) || undefined); return; }
  const hide = e.target.closest('[data-hide]');
  if (hide) {
    Store.hideContinue(hide.dataset.hide);
    const card = hide.closest('.cw');
    card?.classList.add('out');
    setTimeout(() => { Page.onWatchChange?.(); showsChanged(); }, 200);
    toast('Removed from continue watching');
  }
});

/* ---------- keyboard ---------- */
document.addEventListener('keydown', e => {
  if (Player.isOpen()) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if (e.key === 'Escape' && document.body.classList.contains('sheet-open')) { e.preventDefault(); closeSheets(); return; }
  if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); openSearch(); }
});

// Keep keyboard focus inside an open sheet.
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || !document.body.classList.contains('sheet-open')) return;
  const sheet = document.querySelector('.sheet.open');
  if (!sheet) return;
  const f = [...sheet.querySelectorAll('a[href], button:not([disabled]), input, select, [tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent);
  if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
});

/* ---------- shows: badges and new episodes ---------- */
document.addEventListener('shows', () => {
  updateWlBadge();
  Track.updateBadge();
  syncNav(router.path); // the active pill resizes with the badge
  Page.onShows?.();
  // A show that was just added has no airing data yet.
  clearTimeout(Track.timer);
  Track.timer = setTimeout(() => { if (!Track.fresh()) Track.sync(); }, 400);
});
document.addEventListener('route', () => { if (!Track.fresh()) Track.sync(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !Track.fresh()) Track.sync(); });

/* ---------- installed app ---------- */
// sw.js only supplies the offline page. It stores no site files, so it can't serve old ones.
if ('serviceWorker' in navigator) {
  addEventListener('load', () => { navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {}); });
}

/* ---------- routes ---------- */
router.on('/', renderHome);
router.on('/discover', (p, q, t) => renderDiscover({ tab: 'trending' }, q, t));
router.on('/discover/:tab', renderDiscover);
router.on('/browse', renderBrowse);
router.on('/genres', renderGenres);
router.on('/schedule', renderSchedule);
router.on('/library', (p, q, t) => renderLibrary({ tab: 'continue' }, q, t));
router.on('/library/:tab', renderLibrary);
router.on('/watchlist', () => router.go('/library/watchlist'));
router.on('/anime/:id', renderDetail);
router.on('*', renderNotFound);

router.init();
updateWlBadge();
Track.updateBadge();
Stars.sync();
router.resolve();
