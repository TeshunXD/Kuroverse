// App shell: navigation, search, profile drawer, background, player history.

const ACCENTS = {
  peach: ['#ffd5b0', 'Peach'],
  mint: ['#b8ead0', 'Mint'],
  lilac: ['#d6cbff', 'Lilac'],
  sky: ['#b9dbff', 'Sky'],
  rose: ['#ffc3d0', 'Rose']
};

function applyAccent() {
  if (document.documentElement.dataset.theme) return;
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
  if (path === '/' || path.startsWith('/for-you')) return 'home';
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
  pageStale = false; // the page is about to be drawn from current data
  closeSheets();
  Menu.close();
  requestAnimationFrame(() => syncNav(e.detail.path));
});
addEventListener('resize', () => { syncNav(router.path); moveInk(document); });
document.fonts?.ready.then(() => { syncNav(router.path); moveInk(document); });

addEventListener('scroll', () => {
  document.body.classList.toggle('scrolled', scrollY > 24);
  const btn = document.getElementById('scrollTop');
  if (btn) btn.classList.toggle('visible', scrollY > 600);
}, { passive: true });

document.getElementById('scrollTop')?.addEventListener('click', () => {
  scrollTo({ top: 0, behavior: 'smooth' });
});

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
let opening = null; // the panel that is about to show, so closing it right away works
function openSheet(id) {
  closeSheets();
  const el = document.getElementById(id);
  lastFocus = document.activeElement;
  el.hidden = false;
  opening = el;
  requestAnimationFrame(() => { if (opening === el) el.classList.add('open'); });
  document.body.classList.add('sheet-open');
}

function closeSheets() {
  opening = null;
  document.querySelectorAll('.sheet:not([hidden])').forEach(el => {
    el.classList.remove('open');
    setTimeout(() => { if (!el.classList.contains('open')) el.hidden = true; }, 260);
  });
  if (document.body.classList.contains('sheet-open')) {
    document.body.classList.remove('sheet-open');
    lastFocus?.focus?.({ preventScroll: true });
    refreshPage();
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
function openProfile(focus = '.drawer-close') {
  if (!syncUI.work) Object.assign(syncUI, { view: '', text: '', found: null, error: '' });
  // A list being read, or waiting for an answer, stays where it was.
  // Restore from sessionStorage if the import state was lost (e.g. tab switch / refresh).
  if (!importUI.run && !importUI.list && !restoreImportFromSession()) Object.assign(importUI, { view: '', text: '', error: '' });
  if (!acctUI.work && acctUI.view !== 'code' && !focus.startsWith('#acctSec')) Object.assign(acctUI, { view: '', error: '' });
  if (!pushUI.work) Object.assign(pushUI, { error: '', note: '', ready: pushUI.ready || null });
  drawProfile();
  openSheet('profileSheet');
  setTimeout(() => {
    const el = document.querySelector('#profileSheet').querySelector(focus);
    el?.focus();
    if (focus !== '.drawer-close') el?.closest('.pd-sec')?.scrollIntoView({ block: 'start' });
  }, 30);
}

// From the empty Library page.
const openImport = () => openProfile('#importSec h4, #importSec [data-import]');

function statsHTML() {
  const prog = Object.values(Store.progress);
  let finished = 0, seconds = 0;
  Object.keys(Store.progress).forEach(id => { finished += Store.seenCount(id); });
  prog.forEach(e => Object.values(e.eps || {}).forEach(p => { seconds += p.t || 0; }));
  const hours = seconds / 3600;
  return `
      <dl class="stats">
        <div><dt>Titles started</dt><dd>${prog.length}</dd></div>
        <div><dt>Episodes finished</dt><dd>${finished}</dd></div>
        <div><dt>Time watched</dt><dd>${hours >= 1 ? `${hours.toFixed(1)} h` : `${Math.round(seconds / 60)} min`}</dd></div>
        <div><dt>My shows</dt><dd>${Object.keys(Store.statuses).length}</dd></div>
      </dl>
      <p class="muted small">${Account.isOn() ? 'Your shows and history are saved to your account. Settings stay on this device.' : Sync.isOn() ? 'Your shows and history sync with your other devices. Settings stay on this one.' : 'Your history, shows and settings are only in this browser. An account, sync or a backup keeps them if it clears its storage.'}</p>`;
}

function drawProfile() {
  const P = Store.prefs, S = Store.settings;
  const sw = (key, label, on, kind = 'pref') => `<label class="switch-row"><span>${label}</span><input type="checkbox" class="switch" data-${kind}="${key}"${on ? ' checked' : ''}></label>`;
  document.getElementById('profileBody').innerHTML = `
    <section class="pd-sec" id="acctSec" aria-labelledby="acctHead"></section>
    <section class="pd-sec">
      <h3>On this device</h3>
<div id="pdStats">${statsHTML()}</div>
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
    <section class="pd-sec" id="pushSec" aria-labelledby="pushHead"></section>
    <section class="pd-sec" id="importSec" aria-labelledby="importHead"></section>
    <section class="pd-sec" id="syncSec"></section>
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
  drawAccount();
  drawPush();
  drawImport();
  drawSync();
  if (!Account.isOn() && Account.status().available === null) Account.check().then(ok => { if (ok === false && !acctUI.work) setAcctUI({ view: '' }); });
}

document.getElementById('profileBody').addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'malFile') { if (t.files[0]) readList('mal', t.files[0]); t.value = ''; return; }
  if (t.dataset.importhand !== undefined) { importUI.override = t.checked; saveImportToSession(); drawImport('[data-importhand]'); return; }
  if (t.dataset.pushplanned !== undefined) { Push.setPlanned(t.checked); return; }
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
  if (b.dataset.sync) syncAction(b.dataset.sync);
  if (b.dataset.push) pushAction(b.dataset.push);
  if (b.dataset.import) importAction(b.dataset.import);
  if (b.dataset.wipe === 'search') { Store.clearSearches(); toast('Search history cleared'); }
  if (b.dataset.wipe === 'watch') {
    if (!confirm(clearHistoryText())) return;
    Store.clearProgress(); toast('Watch history cleared'); drawProfile(); Page.onWatchChange?.();
  }
});

/* ---------- notifications ---------- */
const pushUI = { work: '', error: '', note: '', ready: null };

const PUSH_ERRORS = {
  offline: 'You\'re offline. Try again when you\'re connected.',
  down: 'Notifications aren\'t available right now. Try again later.',
  busy: 'That was tried a few times just now. Wait a minute, then try again.',
  full: 'No more devices can be added at the moment. Try again tomorrow.',
  refused: 'The notification couldn\'t be sent just now. Try again in a minute.',
  unanswered: 'Your browser asked for permission and didn\'t get an answer. Try again and choose Allow.',
  denied: 'Your browser didn\'t allow notifications.',
  service: 'This browser couldn\'t set up notifications. Private windows can\'t have them. In Brave, first turn on "Use Google services for push messaging" in its privacy settings.'
};

function pushHTML() {
  const { work, error, note, ready } = pushUI, st = Push.status(), saved = Push.state(), off = work ? ' disabled' : '';
  const btn = (act, ic, label) => `<button class="btn btn-line full" data-push="${act}"${off}>${icon(ic)}<span>${label}</span></button>`;
  const said = `${note ? `<p class="push-note" role="status">${esc(note)}</p>` : ''}${syncErrorHTML(error)}`;
  const lead = 'Get a notification when a new episode of a show you\'re watching has aired, even when this site is closed.';
  if (st === 'install') return `<p class="muted small">${lead} On iPhone and iPad this works once Kuroverse is on your Home Screen:</p>
      <ol class="imp-steps push-steps">
        <li>Open this site in Safari and tap Share ${icon('ios_share')}. On newer versions it may be under the ··· button.</li>
        <li>Choose Add to Home Screen, then Add.</li>
        <li>Open Kuroverse from the new icon, come back to this panel and turn notifications on.</li>
      </ol>
      <p class="muted small">You need iOS or iPadOS 16.4 or later. The Home Screen app keeps its own shows and history, so bring yours over with sync or a backup.</p>`;
  if (st === 'old') return '<p class="muted small">Notifications need iOS or iPadOS 16.4 or later. Update in Settings → General → Software Update.</p>';
  if (st === 'unsupported') return '<p class="muted small">This browser can\'t show notifications from websites. A current version of Chrome, Edge, Firefox or Safari can.</p>';
  if (st === 'denied') return `<p class="muted small">Notifications from this site are blocked in your browser. To allow them:</p>
      <ul class="imp-steps push-steps">
        ${installedPhone() ? '<li>Open your device\'s settings, find Kuroverse under notifications and allow them.</li>' : '<li>On a computer, open the site settings from the icon left of the address and allow notifications.</li><li>On Android, open the browser\'s settings, then Site settings → Notifications, and allow this site.</li>'}
        <li>Reload this page and turn them on here.</li>
      </ul>${said}`;
  if (st === 'on') {
    const n = Push.count();
    return `<p class="sync-status" role="status">${icon('notifications_active')}<span>On for ${count(n, 'show')} on this device.${n ? '' : ' Shows are added when you start watching them.'}</span></p>
      ${Push.stale() ? '<p class="backup-warn push-warn">New air times couldn\'t be saved just now. Until they are, only episodes known at your last visit are announced.</p>' : ''}
      ${Push.away() ? `<p class="backup-warn push-warn">You hadn't opened this site here for ${count(Push.away(), 'week')}, so some episodes may not have been announced. It's up to date again now.</p>` : ''}
      <label class="switch-row"><span>Planned shows too</span><input type="checkbox" class="switch" data-pushplanned${saved.planned ? ' checked' : ''}></label>
      ${btn('test', 'notifications', work === 'test' ? 'Sending…' : 'Send a test notification')}
      ${btn('stop', 'notifications_off', work === 'stop' ? 'Turning off…' : 'Turn off')}${said}
      <p class="muted small">Shows marked Watching are included. They come about half an hour after an episode airs, which can be before it plays here. They cover the weeks AniList had listed when you last opened this site on this device, so if you stay away for a long time, they stop. Changes you make on another device count here after you open the site on this one.</p>`;
  }
  return `${saved.lost ? '<p class="backup-warn sync-gone" role="status">Notifications stopped because this browser no longer allows them.</p>' : ''}
      <p class="muted small">${lead}</p>
      ${ready === false ? `<p class="backup-warn push-warn" role="status">${PUSH_ERRORS.down}</p>` : btn('start', 'notifications', work === 'start' ? 'Turning on…' : 'Turn on')}${said}
      <p class="muted small">The server keeps this browser's notification address and the AniList numbers of the shows, nothing else about you. Turning notifications off deletes both.</p>`;
}
const installedPhone = () => matchMedia('(display-mode: standalone)').matches && matchMedia('(pointer: coarse)').matches;

function drawPush(focus) {
  const box = document.getElementById('pushSec');
  if (!box) return;
  const had = box.contains(document.activeElement) ? document.activeElement.dataset : null;
  const html = `<h3 id="pushHead" tabindex="-1">New episode notifications</h3>${pushHTML()}`;
  if (box._html !== html) { box._html = html; box.innerHTML = html; }
  if (focus) (box.querySelector(focus) || box.querySelector('button'))?.focus();
  else if (had) box.querySelector(had.push ? `[data-push="${had.push}"]` : '[data-pushplanned]')?.focus();
  if (pushUI.ready === null && ['on', 'off'].includes(Push.status())) {
    pushUI.ready = undefined; // being asked
    Push.available().then(ok => { pushUI.ready = ok; drawPush(); });
  }
}

function setPushUI(change = {}, focus) {
  Object.assign(pushUI, { work: '', error: '', note: '' }, change);
  // Don't pull the focus away from another part of the page when the panel is closed.
  drawPush(document.querySelector('#profileSheet.open') ? focus : undefined);
}

async function pushAction(act) {
  if (pushUI.work) return;
  const run = Push[act](); // first, so the browser still sees the click
  setPushUI({ work: act });
  try {
    const got = await run;
    if (act === 'start') setPushUI({ note: 'Notifications are on. Send a test to see one.' }, '[data-push="test"]');
    if (act === 'test') setPushUI({ note: 'Sent. It should appear in a few seconds. If it doesn\'t, check that your device allows notifications from this browser and isn\'t on Do Not Disturb.' }, '[data-push="test"]');
    if (act === 'stop') setPushUI({ note: got ? 'Notifications are off, and the server has deleted what it had.' : 'Notifications are off. The server couldn\'t be reached, so what it has is deleted the next time you\'re here with a connection.' }, '[data-push="start"]');
  } catch (err) {
    if (!err.kind) console.error(err);
    // A refusal shows in what the panel says from now on.
    setPushUI({ error: Push.status() === 'denied' ? '' : PUSH_ERRORS[err.kind] || PUSH_ERRORS.down }, `[data-push="${act}"]`);
  }
}
// The question on Home.
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-pushask]');
  if (!b || pushUI.work) return;
  if (b.dataset.pushask === 'no') { Push.dismiss(); Page.onPush?.(); toast('You can turn them on in your profile'); return; }
  const run = Push.start(); // first, so the browser still sees the click
  b.disabled = true;
  pushUI.work = 'start';
  try { await run; setPushUI(); toast('Notifications are on'); }
  catch (err) {
    if (!err.kind) console.error(err);
    setPushUI();
    openProfile('#pushHead');
    setPushUI({ error: Push.status() === 'denied' ? '' : PUSH_ERRORS[err.kind] || PUSH_ERRORS.down });
  }
  Push.dismiss();
  Page.onPush?.();
});
document.addEventListener('push', () => { if (!pushUI.work) drawPush(); Page.onPush?.(); });

/* ---------- sync between devices ---------- */
// What the section shows when it isn't simply on or off: 'enter' a code, 'join' (the preview) or the 'code' itself.
const syncUI = { view: '', text: '', found: null, error: '', work: '' };

const SYNC_ERRORS = {
  offline: 'You\'re offline. Changes are saved on this device and sync when you\'re back.',
  down: 'Sync isn\'t responding. Your changes are saved on this device, and it keeps trying.',
  busy: 'Sync is busy right now. Your changes are saved on this device, and it tries again later.',
  big: 'There\'s more history here than sync can hold, so new changes aren\'t uploading. They\'re saved on this device. Removing old titles from your history makes room.',
  room: 'This browser is out of storage space, so new changes aren\'t syncing.',
  newer: 'Another device uses a newer version of Kuroverse. Reload this page to keep syncing.',
  damaged: 'The synced copy can\'t be read. Your data on this device is fine. Stop syncing here, then turn sync on again for a new code.',
  unsupported: 'This browser is too old for sync. Update it, or use a backup instead.',
  gone: 'No synced data was found for that code. It may have been deleted.',
  code: 'That isn\'t a sync code. Check for a missing or mistyped character.'
};
const syncProblem = kind => ({ offline: 'You\'re offline. Try again when you\'re connected.', down: 'Sync isn\'t available right now. Nothing was changed. Try again later.', busy: 'Sync can\'t take this right now. Nothing was changed. Try again later.', big: 'There\'s more history here than sync can hold.', damaged: 'The synced copy for that code can\'t be read. Nothing was changed.' })[kind] || SYNC_ERRORS[kind] || SYNC_ERRORS.down;

const count = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const syncErrorHTML = text => (text ? `<p class="backup-err" role="alert">${icon('error')}<span>${esc(text)}</span></p>` : '');

function syncStatusHTML() {
  const s = Sync.status();
  if (s.busy && !s.err) return `${icon('sync')}<span>Syncing…</span>`;
  const last = s.okAt ? `Last synced ${timeAgo(s.okAt)}.` : 'Not synced yet.';
  if (s.err) return `${icon('cloud_off')}<span>${esc(SYNC_ERRORS[s.err] || SYNC_ERRORS.down)} ${last}</span>`;
  return `${icon('cloud_done')}<span>${last}${s.waiting ? ' New changes upload shortly.' : ''}</span>`;
}

function drawSyncStatus() {
  const el = document.getElementById('syncStatus');
  if (!el) return;
  const html = syncStatusHTML();
  if (el._html !== html) { el._html = html; el.innerHTML = html; }
  el.classList.toggle('bad', !!Sync.status().err);
}

function drawSync(focus) {
  const box = document.getElementById('syncSec');
  if (!box) return;
  // An account does all of this by itself.
  box.hidden = Account.isOn();
  const { view, found, error, work } = syncUI, on = Sync.isOn(), off = work ? ' disabled' : '';
  const btn = (act, ic, label, cls = 'btn-line') => `<button class="btn ${cls} full" data-sync="${act}"${off}>${icon(ic)}<span>${label}</span></button>`;
  const cancel = `<button class="btn btn-ghost full" data-sync="cancel"${off}>Cancel</button>`;
  let html = '<h3>Sync between devices</h3>';

  if (view === 'join' && found) {
    const { there, here, after, back } = found;
    const line = c => `${count(c.shows, 'show')}, ${c.history} with history`;
    html += `<div class="backup-box">
        <h4 tabindex="-1">Combine with this device?</h4>
        <dl class="sync-sum">
          <div><dt>Synced</dt><dd>${line(there)}</dd></div>
          <div><dt>This device</dt><dd>${line(here)}</dd></div>
          <div><dt>Combined</dt><dd>${line(after)}</dd></div>
        </dl>
        ${on ? '<p class="backup-warn">This device already syncs with a different code. It will leave that one and use this one.</p>' : ''}
        ${back ? `<p class="backup-warn">${back === 1 ? '1 show you removed on another device is still here. It will come back on all of them.' : `${back} shows you removed on another device are still here. They will come back on all of them.`}</p>` : ''}
        <p class="muted small">Nothing is lost. Each episode keeps its furthest progress. Continue only if this code is yours, since everything here will be shared with it.</p>
        ${btn('join', 'sync', work === 'join' ? 'Combining…' : 'Combine and sync', 'btn-accent')}
        ${cancel}
      </div>`;
  } else if (view === 'enter') {
    html += `<form class="backup-box" id="syncForm">
        <label for="syncCode">Sync code</label>
        <p class="muted small">On a device that already syncs, open this section and choose Show code.</p>
        <span class="input-ic">${icon('key')}<input id="syncCode" type="text" value="${esc(syncUI.text)}" placeholder="XXXX-XXXX-…" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="300"${error ? ' aria-invalid="true" aria-describedby="syncErr"' : ''}></span>
        <div id="syncErr">${syncErrorHTML(error)}</div>
        <button class="btn btn-accent full" type="submit"${off}>${icon('arrow_forward')}<span>${work === 'find' ? 'Looking it up…' : 'Continue'}</span></button>
        ${cancel}
      </form>`;
  } else if (on) {
    html += `<p class="sync-status" id="syncStatus" role="status"></p>`;
    if (view === 'code') html += `<div class="backup-box">
        <h4 tabindex="-1">Your sync code</h4>
        <p class="sync-code">${Sync.pretty(Sync.code()).split('-').map(g => `<span>${g}</span>`).join('')}</p>
        <p>Enter it on another device, or open the link there.</p>
        ${btn('copy', 'content_copy', 'Copy code')}${btn('copylink', 'link', 'Copy link')}
        <p class="muted small">Keep it private. Anyone with the code or link can see and change your synced shows and history. It can't be recovered if you lose it on every device.</p>
        <button class="btn btn-ghost full" data-sync="cancel">Hide code</button>
      </div>`;
    else html += btn('code', 'key', 'Show code');
    html += btn('now', 'sync', 'Sync now')
      + btn('stop', 'sync_disabled', work === 'stop' ? 'Stopping…' : 'Stop syncing on this device')
      + btn('erase', 'delete', work === 'erase' ? 'Deleting…' : 'Delete my synced data', 'btn-line danger')
      + syncErrorHTML(error);
  } else {
    html += `${Sync.status().gone ? `<p class="backup-warn sync-gone" role="status">Sync has ended on this device. The synced copy was deleted from another device, or not used for over a year. Your shows and history are still here.</p>` : ''}
      <p class="muted small">Keep shows, statuses and watch history the same on your phone and computer. Without an account, a private code links your devices, and your data is encrypted before it leaves this one.</p>
      ${btn('start', 'sync', work === 'start' ? 'Turning on…' : 'Turn on sync')}${btn('enter', 'key', 'I have a code')}${syncErrorHTML(error)}`;
  }
  box.innerHTML = html;
  box.dataset.on = on;
  document.getElementById('pdStats').innerHTML = statsHTML();
  drawSyncStatus();
  if (focus) { const el = box.querySelector(focus) || box.querySelector('[data-sync]'); el?.focus(); box.scrollIntoView({ block: 'nearest' }); }
}

function setSyncUI(change, focus) {
  Object.assign(syncUI, { error: '', work: '' }, change);
  drawSync(focus);
}

async function findCode(text) {
  if (Account.isOn()) { toast('Your account already syncs this device. Log out to use a code'); return; }
  const code = Sync.readCode(text);
  if (!code) { setSyncUI({ view: 'enter', text, error: SYNC_ERRORS.code }, '#syncCode'); return; }
  if (code === Sync.code()) { setSyncUI({ view: '', text: '' }, '[data-sync]'); toast('This device already syncs with that code'); return; }
  setSyncUI({ view: 'enter', text, work: 'find' });
  try {
    const found = await Sync.preview(code);
    if (syncUI.work === 'find') setSyncUI({ view: 'join', found, text: '' }, 'h4');
  } catch (err) {
    if (syncUI.work === 'find') setSyncUI({ error: syncProblem(err.kind) }, '#syncCode');
  }
}

async function syncAction(act) {
  if (syncUI.work) return;
  if (act === 'enter') { Sync.clearGone(); setSyncUI({ view: 'enter', text: '' }, '#syncCode'); return; }
  if (act === 'cancel') { const v = syncUI.view; setSyncUI({ view: '', text: '', found: null }, v === 'code' ? '[data-sync="code"]' : '[data-sync="enter"]'); return; }
  if (act === 'code') { setSyncUI({ view: 'code' }, 'h4'); return; }
  if (act === 'now') { Sync.run(); return; }
  if (act === 'copy' || act === 'copylink') {
    const code = Sync.code();
    if (!code) return;
    try { await navigator.clipboard.writeText(act === 'copy' ? Sync.pretty(code) : Sync.link(code)); toast(act === 'copy' ? 'Code copied' : 'Link copied'); }
    catch { toast('Couldn\'t copy. Select the code and copy it yourself.'); }
    return;
  }
  if (act === 'stop' && !confirm('Stop syncing on this device? Everything here stays. To sync again you\'ll need the code from another device.')) return;
  if (act === 'erase' && !confirm('Delete your synced data? Sync ends on all your devices. Each one keeps the shows and history it has now.')) return;
  setSyncUI({ work: act });
  document.querySelector('#profileSheet .drawer-close').focus(); // the pressed button is disabled now
  try {
    if (act === 'start') { await Sync.start(); setSyncUI({ view: 'code' }, 'h4'); toast('Sync is on'); }
    if (act === 'join') { await Sync.join(syncUI.found); setSyncUI({ view: '', found: null }, '[data-sync]'); toast('Devices combined'); Track.sync(); }
    if (act === 'stop') { await Sync.stop(); setSyncUI({ view: '' }, '[data-sync]'); toast('Sync stopped on this device'); }
    if (act === 'erase') { await Sync.erase(); setSyncUI({ view: '' }, '[data-sync]'); toast('Synced data deleted'); }
  } catch (err) {
    if (!err.kind) console.error(err);
    setSyncUI({ error: syncProblem(err.kind) }, `[data-sync="${act}"]`);
  }
}

document.getElementById('profileBody').addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'importForm' && !importUI.run) readList('anilist', e.target.querySelector('input').value);
  if (e.target.id === 'acctForm') submitAccount(e.target);
  if (e.target.id === 'syncForm' && !syncUI.work) findCode(e.target.querySelector('input').value);
});

// The state changed here or in another tab.
let syncWasGone = !!Sync.status().gone;
document.addEventListener('sync', () => {
  const box = document.getElementById('syncSec'), { gone } = Sync.status();
  if (gone && !syncWasGone) toast('Sync has ended. Your data is safe.');
  syncWasGone = !!gone;
  if (box && box.dataset.on !== String(Sync.isOn()) && !syncUI.work) {
    if (syncUI.view === 'code') syncUI.view = '';
    drawSync();
  } else drawSyncStatus();
});
setInterval(() => { if (document.querySelector('#profileSheet.open')) drawSyncStatus(); }, 20000);

// Data came in from another device. Redraw the page once nothing is open on top of it.
let pageStale = false;
document.addEventListener('synced', () => {
  pageStale = true;
  const stats = document.getElementById('pdStats');
  if (stats) stats.innerHTML = statsHTML();
  refreshPage();
});
function refreshPage() {
  if (!pageStale || Player.isOpen() || document.body.classList.contains('sheet-open')) return;
  pageStale = false;
  if (router.path.startsWith('/library')) router.resolve(); // may list titles this page hasn't loaded
  else { Page.onWatchChange?.(); Page.onShows?.(); }
}

function openSyncLink() {
  const text = Sync.takeLinked();
  if (text === null) return;
  openProfile();
  findCode(text);
}
// After the router has handled the same address change, which closes the drawer.
document.addEventListener('synclink', () => setTimeout(openSyncLink));

/* ---------- import a list ---------- */
// view: '', 'anilist' (asks for a name) or 'mal' (asks for the file). `run` cancels the reading going on,
// and `list` is what was read, waiting for the user to look it over.
const importUI = { view: '', text: '', error: '', run: null, step: '', done: 0, total: 0, wait: 0, list: null, override: false, saving: false };

const IMPORT_STORAGE_KEY = 'kv-import';
function saveImportToSession() {
  if (!importUI.list) return;
  try {
    const { from, name, items, unmatched } = importUI.list;
    sessionStorage.setItem(IMPORT_STORAGE_KEY, JSON.stringify({ from, name, items, unmatched, override: importUI.override, view: importUI.view, text: importUI.text }));
  } catch (_) { /* quota exceeded — carry on without persistence */ }
}
function clearImportSession() { try { sessionStorage.removeItem(IMPORT_STORAGE_KEY); } catch (_) {} }
function restoreImportFromSession() {
  try {
    const raw = sessionStorage.getItem(IMPORT_STORAGE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data?.items?.length) { clearImportSession(); return false; }
    importUI.list = { from: data.from, name: data.name, items: data.items, unmatched: data.unmatched || [] };
    importUI.override = !!data.override;
    importUI.view = data.view || '';
    importUI.text = data.text || '';
    return true;
  } catch (_) { clearImportSession(); return false; }
}

const num = n => n.toLocaleString();
// Long lists of names stay folded, and scroll when opened.
const namesHTML = (label, names) => `<details class="imp-names"><summary>${label}</summary><ul tabindex="0" aria-label="Titles">${names.map(n => `<li dir="auto">${n}</li>`).join('')}</ul></details>`;

function importStepText() {
  const { step, done, total, wait } = importUI;
  if (wait) return `AniList asked us to slow down. Carrying on in about ${wait} s.`;
  if (step === 'mal' && total) return `Finding your shows on AniList: ${num(done)} of ${num(total)}`;
  return step === 'mal' ? 'Reading the file…' : done ? `Reading the list: ${count(done, 'show')} so far` : 'Reading the list…';
}

// Only the text and bar change while it runs, so the Cancel button keeps its focus.
function drawImportStep() {
  const text = document.getElementById('importStep'), bar = document.getElementById('importBar');
  if (!text) return;
  text.textContent = importStepText();
  if (importUI.total) bar.value = importUI.done / importUI.total; else bar.removeAttribute('value');
}

function importPreviewHTML(btn, cancel) {
  const { list, override, saving } = importUI, p = ListImport.plan(list, override), n = p.changes.length;
  const row = (label, v) => (v ? `<div><dt>${label}</dt><dd>${num(v)}</dd></div>` : '');
  const one = p.hand.length === 1;
  return `<div class="backup-box">
      <h4 tabindex="-1">${n ? 'Import this list?' : 'Nothing to import'}</h4>
      <p class="backup-name">${list.from}: ${esc(list.name)}, ${count(p.total, 'show')}</p>
      <dl class="sync-sum imp-sum">${STATUSES_ORDER.map(s => row(STATUS_INFO[s][0], p.count[s])).join('')}</dl>
      <h5>Compared with what's here</h5>
      <dl class="sync-sum imp-sum">
        ${row('New', p.fresh)}${row('Different, will be updated', p.updated)}${row('Different, stays as it is here', p.kept)}${row('Already the same', p.same)}
      </dl>
      ${p.full.length ? `<p class="backup-warn">My shows holds ${num(MAX_TITLES)} titles. ${num(p.full.length)} from this list won't fit and will be left out.</p>${namesHTML('Show which', p.full.map(esc))}` : ''}
      ${list.unmatched.length ? `<p class="backup-warn">${count(list.unmatched.length, 'title')} couldn't be matched to AniList and will be left out.</p>${namesHTML('Show which', list.unmatched.map(esc))}` : ''}
      ${p.hand.length ? `<p class="imp-hand">${one ? 'You set the status of 1 show' : `You set the status of ${num(p.hand.length)} shows`} here yourself, and the list says something else.</p>
        ${namesHTML('Show which', p.hand.map(h => `${esc(h.title)}<small>${STATUS_INFO[h.here][0]} here, ${STATUS_INFO[h.list][0]} on the list</small>`))}
        <label class="switch-row"><span>Use the list's status for ${one ? 'it' : 'them'}</span><input type="checkbox" class="switch" data-importhand${override ? ' checked' : ''}${saving ? ' disabled' : ''}></label>` : ''}
      <p class="muted small">${n ? `Nothing is removed. Each show keeps its furthest progress${p.hand.length && !override ? ', and statuses you set yourself stay' : ''}.${Sync.isOn() ? ' Sync is on, so this reaches your other devices too.' : ''}` : `Everything on this list is already here.${p.kept ? ' Where the two differ, this site is further along or you set the status yourself.' : ''}`}</p>
      ${syncErrorHTML(importUI.error)}
      ${n ? btn('apply', 'playlist_add_check', saving ? 'Importing…' : `Import ${count(n, 'show')}`, 'btn-accent') + cancel : cancel.replace('>Cancel<', '>Close<')}
    </div>`;
}

function drawImport(focus) {
  const box = document.getElementById('importSec');
  if (!box) return;
  const { view, text, error, run, list, saving } = importUI, off = saving ? ' disabled' : '';
  const btn = (act, ic, label, cls = 'btn-line') => `<button type="button" class="btn ${cls} full" data-import="${act}"${off}>${icon(ic)}<span>${label}</span></button>`;
  const cancel = `<button type="button" class="btn btn-ghost full" data-import="cancel"${off}>Cancel</button>`;
  let html = '<h3 id="importHead">Import a list</h3>';
  if (run) {
    html += `<div class="backup-box">
        <h4 tabindex="-1">${importUI.step === 'mal' ? 'Reading your MyAnimeList export' : 'Reading your AniList list'}</h4>
        <p id="importStep" role="status"></p>
        <progress class="imp-bar" id="importBar" max="1" aria-label="Progress"></progress>
        <p class="muted small">You can close this panel and carry on browsing. Nothing is saved until you've seen a summary.</p>
        ${cancel}
      </div>`;
  } else if (list) html += importPreviewHTML(btn, cancel);
  else if (view === 'anilist') {
    html += `<form class="backup-box" id="importForm">
        <label for="importUser">AniList username</label>
        <p class="muted small">Or the address of your profile. Your profile has to be public, and you don't need to log in.</p>
        <span class="input-ic">${icon('person')}<input id="importUser" type="text" value="${esc(text)}" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="300"${error ? ' aria-invalid="true" aria-describedby="importErr"' : ''}></span>
        <div id="importErr">${syncErrorHTML(error)}</div>
        <button class="btn btn-accent full" type="submit">${icon('arrow_forward')}<span>Continue</span></button>
        ${cancel}
      </form>`;
  } else if (view === 'mal') {
    html += `<div class="backup-box">
        <h4 tabindex="-1">MyAnimeList export file</h4>
        <ol class="imp-steps">
          <li>Log in to MyAnimeList and open <a href="https://myanimelist.net/panel.php?go=export" target="_blank" rel="noopener noreferrer">its export page</a>.</li>
          <li>Export your anime list, not the manga one, and download the file.</li>
          <li>Choose that file here. Its name ends in .xml.gz or .xml, and it doesn't need unpacking.</li>
        </ol>
        ${syncErrorHTML(error)}
        ${btn('file', 'upload_file', 'Choose file', 'btn-accent')}
        <input type="file" id="malFile" accept=".gz,.xml,application/gzip,application/x-gzip,application/xml,text/xml" hidden>
        ${cancel}
      </div>`;
  } else {
    const linked = Account.anilist();
    html += `<p class="muted small">Bring your statuses and watched episodes from another site. Your list there isn't changed.</p>
      ${linked ? `<p class="imp-linked">AniList: <b>${esc(linked)}</b> <button type="button" class="btn btn-ghost sm" data-import="unlink">Unlink</button></p>
      ${btn('refresh', 'refresh', 'Refresh from AniList')}<p class="muted small">Adds what's new on that list. Nothing here is removed.</p>${syncErrorHTML(error)}` : ''}
      ${btn('anilist', 'person_search', linked ? 'From another AniList name' : 'From AniList')}${btn('mal', 'upload_file', 'From MyAnimeList')}`;
  }
  // Keep the opened name lists open when the switch redraws the preview.
  const open = [...box.querySelectorAll('details')].map(d => d.open);
  box.innerHTML = html;
  if (focus === '[data-importhand]') box.querySelectorAll('details').forEach((d, i) => { d.open = open[i]; });
  if (run) drawImportStep();
  if (focus) { box.querySelector(focus)?.focus({ preventScroll: focus !== 'h4' }); if (focus !== '[data-importhand]') box.scrollIntoView({ block: 'nearest' }); }
}

function setImportUI(change, focus) {
  Object.assign(importUI, { error: '' }, change);
  // Don't pull the focus away from another part of the page when the panel is closed.
  drawImport(document.querySelector('#profileSheet.open') ? focus : undefined);
}

// Take in what other devices uploaded first, so the comparison is with the latest. Doesn't wait long.
const syncFirst = () => (Sync.isOn() ? Promise.race([Sync.run(), new Promise(r => setTimeout(r, 6000))]) : null);

// `now` saves it without the summary: a list that was looked over once before, and nothing is ever removed.
async function readList(kind, source, now) {
  importUI.run?.abort();
  clearImportSession();
  const run = new AbortController(), mine = () => importUI.run === run;
  setImportUI({ run, step: kind, done: 0, total: 0, wait: 0, list: null, override: false, view: now ? '' : kind, text: kind === 'anilist' ? source : '' }, 'h4');
  const step = change => { if (mine()) { Object.assign(importUI, change); drawImportStep(); } };
  try {
    const list = await ListImport[kind](source, { signal: run.signal, onWait: wait => step({ wait }), onProgress: (done, total) => step({ done, total }) });
    await syncFirst();
    if (!mine()) return;
    if (now) {
      const n = ListImport.apply(list, false);
      setImportUI({ run: null }, '[data-import="refresh"]');
      document.getElementById('pdStats').innerHTML = statsHTML();
      pageStale = pageStale || n > 0;
      refreshPage();
      toast(n ? `${count(n, 'show')} updated from AniList` : 'Already up to date with AniList');
      return;
    }
    setImportUI({ run: null, list }, 'h4');
    saveImportToSession();
    if (!document.querySelector('#profileSheet.open')) toast('Your list is ready. Open Profile to finish the import');
  } catch (err) {
    if (!mine()) return;
    if (!err.shown && !err.status && !(err instanceof TypeError)) console.error(err);
    setImportUI({ run: null, error: err.kind === 'room' ? err.message : ListImport.explain(err) }, now ? '[data-import="refresh"]' : kind === 'anilist' ? '#importUser' : '[data-import="file"]');
    if (!document.querySelector('#profileSheet.open')) toast('Your list couldn\'t be read. Open Profile to see why');
  }
}

async function importAction(act) {
  if (importUI.saving) return;
  if (act === 'anilist' || act === 'mal') { setImportUI({ view: act, text: '' }, act === 'mal' ? 'h4' : '#importUser'); return; }
  if (act === 'refresh') { readList('anilist', Account.anilist(), true); return; }
  if (act === 'unlink') { Account.setAnilist(''); setImportUI({}, '[data-import]'); return; }
  if (act === 'file') { document.getElementById('malFile').click(); return; }
  if (act === 'cancel') {
    const { run, view } = importUI;
    importUI.run = null;
    run?.abort();
    // From a running import back to where it started, from anywhere else back to the beginning.
    clearImportSession();
    setImportUI({ list: null, ...(run ? null : { view: '', text: '' }) }, run ? (view === 'mal' ? '[data-import="file"]' : '#importUser') : `[data-import="${view || 'anilist'}"]`);
    return;
  }
  if (act !== 'apply' || !importUI.list) return;
  setImportUI({ saving: true }, 'h4');
  try {
    await syncFirst();
    const n = ListImport.apply(importUI.list, importUI.override);
    if (importUI.list.from === 'AniList') Account.setAnilist(importUI.list.name);
    if (!Account.isOn()) Account.setAsked(false); // the library then offers one
    Object.assign(importUI, { view: '', text: '', list: null, saving: false, override: false });
    clearImportSession();
    router.go('/library/watchlist'); // also closes the drawer
    toast(`${count(n, 'show')} imported`);
  } catch (err) {
    if (!err.kind) console.error(err);
    setImportUI({ saving: false, error: err.kind === 'room' ? err.message : ListImport.explain(err) }, '[data-import="apply"]');
  }
}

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
  if (act === 'replace' && !confirm(`Replace everything on this device with the backup? Your shows, history and settings here will be deleted.${Sync.isOn() ? ' Sync is on, so shows and history change on your other devices too.' : ''}`)) return;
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
  const isMobile = () => innerWidth <= 640;
  let stars = [], raf = 0, w = 0, h = 0, dpr = 1, last = 0;

  /* Theme-aware star colours */
  const themeColors = {
    default:  { base: '#f0e0d0', bright: '#ffd5b0', glow: 'rgba(255,213,176,' },
    midnight: { base: '#c8b0ff', bright: '#b89cff', glow: 'rgba(184,156,255,' },
    ocean:    { base: '#90c8f0', bright: '#7cc4f0', glow: 'rgba(124,196,240,' },
    sakura:   { base: '#f0b0c0', bright: '#f0a0b8', glow: 'rgba(240,160,184,' },
  };

  function getColors() {
    const t = document.documentElement.dataset.theme || 'default';
    return themeColors[t] || themeColors.default;
  }

  function size() {
    dpr = Math.min(2, devicePixelRatio || 1);
    w = innerWidth; h = innerHeight;
    c.width = w * dpr; c.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const maxStars = isMobile() ? 50 : 90;
    const n = Math.round(Math.min(maxStars, (w * h) / 14000));
    stars = Array.from({ length: n }, (_, i) => {
      /* 3-4 "bright" stars, rest normal */
      const isBright = i < (isMobile() ? 2 : 3);
      return {
        x: Math.random() * w, y: Math.random() * h,
        r: isBright ? 1.8 + Math.random() * 0.8 : 0.8 + Math.random() * 0.7,
        v: 3 + Math.random() * 8, ph: Math.random() * Math.PI * 2,
        tw: 0.3 + Math.random() * 1.4, bright: isBright
      };
    });
  }

  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - (last || t)) / 1000);
    last = t;
    ctx.clearRect(0, 0, w, h);
    const col = getColors();
    for (const s of stars) {
      s.y += s.v * dt;
      s.x += s.v * 0.25 * dt;
      if (s.y > h + 4) { s.y = -4; s.x = Math.random() * w; }
      if (s.x > w + 4) s.x = -4;
      const twinkle = 0.5 + 0.5 * Math.sin(s.ph + t / 1000 * s.tw);
      if (s.bright) {
        /* soft glow behind bright stars */
        const ga = 0.08 + 0.12 * twinkle;
        ctx.globalAlpha = ga;
        ctx.fillStyle = col.glow + '0.6)';
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 3, 0, Math.PI * 2);
        ctx.fill();
        /* bright core */
        ctx.globalAlpha = 0.5 + 0.4 * twinkle;
        ctx.fillStyle = col.bright;
      } else {
        ctx.globalAlpha = 0.2 + 0.4 * twinkle;
        ctx.fillStyle = col.base;
      }
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawStill() {
    ctx.clearRect(0, 0, w, h);
    const col = getColors();
    for (const s of stars) {
      if (s.bright) {
        ctx.globalAlpha = 0.12;
        ctx.fillStyle = col.glow + '0.6)';
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = col.bright;
      } else {
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = col.base;
      }
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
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
  refreshPage();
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

/* ---------- keyboard shortcuts overlay ---------- */
function buildKeyboardHelp() {
  if (document.getElementById('kbOverlay')) return;
  const ic = n => `<span class="material-symbols-rounded">${n}</span>`;
  const ov = document.createElement('div');
  ov.id = 'kbOverlay';
  ov.className = 'kb-overlay';
  ov.innerHTML = `<div class="kb-card">
    <div class="kb-head"><h3>Keyboard shortcuts</h3><button onclick="closeKeyboardHelp()" aria-label="Close">${ic('close')}</button></div>
    <div class="kb-group"><h4>Player</h4><dl class="kb-list">
      <dt><kbd>Space</kbd> / <kbd>K</kbd></dt><dd>Play / pause</dd>
      <dt><kbd>←</kbd> / <kbd>→</kbd></dt><dd>Seek 5 seconds</dd>
      <dt><kbd>J</kbd> / <kbd>L</kbd></dt><dd>Seek 10 seconds</dd>
      <dt><kbd>↑</kbd> / <kbd>↓</kbd></dt><dd>Volume up / down</dd>
      <dt><kbd>M</kbd></dt><dd>Mute / unmute</dd>
      <dt><kbd>F</kbd></dt><dd>Fullscreen</dd>
      <dt><kbd>C</kbd></dt><dd>Toggle subtitles</dd>
      <dt><kbd>S</kbd></dt><dd>Skip intro / outro</dd>
      <dt><kbd>N</kbd> / <kbd>P</kbd></dt><dd>Next / previous episode</dd>
      <dt><kbd>&lt;</kbd> / <kbd>&gt;</kbd></dt><dd>Slower / faster playback</dd>
      <dt><kbd>0</kbd> – <kbd>9</kbd></dt><dd>Jump to 0% – 90%</dd>
      <dt><kbd>T</kbd></dt><dd>Theater mode</dd>
      <dt><kbd>I</kbd></dt><dd>Picture-in-picture</dd>
    </dl></div>
    <div class="kb-group"><h4>Navigation</h4><dl class="kb-list">
      <dt><kbd>/</kbd></dt><dd>Open search</dd>
      <dt><kbd>Ctrl</kbd> + <kbd>K</kbd></dt><dd>Open search</dd>
    </dl></div>
    <div class="kb-group"><h4>General</h4><dl class="kb-list">
      <dt><kbd>?</kbd></dt><dd>Show this help</dd>
      <dt><kbd>Esc</kbd></dt><dd>Close panel / overlay</dd>
    </dl></div>
  </div>`;
  ov.addEventListener('click', e => { if (e.target === ov) closeKeyboardHelp(); });
  document.body.appendChild(ov);
}
function toggleKeyboardHelp() {
  buildKeyboardHelp();
  const ov = document.getElementById('kbOverlay');
  if (ov.classList.contains('open')) closeKeyboardHelp();
  else requestAnimationFrame(() => ov.classList.add('open'));
}
function closeKeyboardHelp() {
  const ov = document.getElementById('kbOverlay');
  if (ov) ov.classList.remove('open');
}

/* ---------- keyboard ---------- */
document.addEventListener('keydown', e => {
  if (Player.isOpen()) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if (e.key === 'Escape' && document.body.classList.contains('sheet-open')) { e.preventDefault(); closeSheets(); return; }
  if (e.key === 'Escape' && document.querySelector('.kb-overlay.open')) { e.preventDefault(); closeKeyboardHelp(); return; }
  if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); openSearch(); return; }
  if (e.key === '?' && !typing) { e.preventDefault(); toggleKeyboardHelp(); }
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
  if (document.querySelector('#profileSheet.open')) drawPush();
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
// sw.js supplies the offline page and shows notifications. It stores no site files, so it can't serve old ones.
if ('serviceWorker' in navigator) {
  addEventListener('load', () => { navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {}); });
}

/* ---------- routes ---------- */
router.on('/', renderHome);
router.on('/for-you', renderForYou);
router.on('/for-you/:tab', renderForYou);
router.on('/discover', (p, q, t) => renderDiscover({ tab: 'trending' }, q, t));
router.on('/discover/:tab', renderDiscover);
router.on('/browse', renderBrowse);
router.on('/genres', renderGenres);
router.on('/schedule', renderSchedule);
router.on('/library', (p, q, t) => renderLibrary({ tab: 'continue' }, q, t));
router.on('/library/:tab', renderLibrary);
router.on('/watchlist', () => router.go('/library/watchlist'));
router.on('/anime/:id', renderDetail);
router.on('/room', Together.page);
router.on('*', renderNotFound);

router.init();
const restoring = beginAccount();
updateWlBadge();
Track.updateBadge();
Stars.sync();
if (restoring) restoring.then(() => { router.resolve(); openSyncLink(); Together.begin(); });
else { router.resolve(); openSyncLink(); Together.begin(); }
