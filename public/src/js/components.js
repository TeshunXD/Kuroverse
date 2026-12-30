// Shared UI pieces

const icon = (name, cls = '') => `<span class="material-symbols-rounded${cls ? ' ' + cls : ''}" aria-hidden="true">${name}</span>`;

function img(src, alt = '', cls = '') {
  if (!src) return '';
  return `<img class="${cls}" src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async" onload="this.classList.add('in')" onerror="this.remove()">`;
}

function fmtCount(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return Math.round(n / 1e3) + 'K';
  return String(n);
}

function formatLabel(f) {
  return ({ TV: 'TV', TV_SHORT: 'TV short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA', MUSIC: 'Music' })[f] || cap(f || '');
}

function statusLabel(s) {
  return ({ RELEASING: 'Airing', FINISHED: 'Finished', NOT_YET_RELEASED: 'Upcoming', CANCELLED: 'Cancelled', HIATUS: 'On hiatus' })[s] || cap(s || '');
}

// Number of episodes out so far (known count, or aired count for airing shows).
function releasedEpisodes(m) {
  // Cached data can outlive the air time, so check whether the "next" episode is already out.
  if (m.nextAiringEpisode) return m.nextAiringEpisode.airingAt * 1000 <= Date.now() ? m.nextAiringEpisode.episode : m.nextAiringEpisode.episode - 1;
  if (m.status === 'NOT_YET_RELEASED') return 0;
  // Airing, but AniList has no date for the next one: go by the last episode that did air.
  if (m.lastAired && m.status !== 'FINISHED') return m.lastAired.episode;
  return m.episodes || 0;
}

// What the user has done with a title: null, or { ep, frac, done }.
function watchState(m) {
  const e = Store.progress[m.id];
  if (!e || !e.ep) return null;
  const frac = Store.epFraction(m.id, e.ep) || 0;
  const done = !!m.episodes && e.ep >= m.episodes && Store.isSeen(m.id, e.ep);
  return { ep: e.ep, frac, done };
}

function cardHTML(m, opts = {}) {
  const title = getTitle(m);
  const score = getScore(m);
  const ws = watchState(m);
  const meta = [formatLabel(m.format), m.seasonYear, m.episodes ? `${m.episodes} ep` : (m.nextAiringEpisode?.episode > 1 ? `${m.nextAiringEpisode.episode - 1} ep` : '')].filter(Boolean);
  return `
    <a class="card${ws ? ' is-watched' : ''}" href="#/anime/${m.id}" style="--tone:${esc(m.coverImage?.color || '#2a2a2c')}">
      <div class="card-poster">
        ${img(getCover(m), title)}
        ${score ? `<span class="badge-score">${icon('star')}${score}</span>` : ''}
        ${opts.epBadge ? `<span class="badge-ep">EP ${opts.epBadge}</span>` : opts.newCount ? `<span class="badge-ep">${opts.newCount} new</span>` : ''}
        ${ws ? `<span class="card-watch${ws.done ? ' done' : ''}">${ws.done ? `${icon('check')}Watched` : `EP ${ws.ep}`}${ws.done ? '' : `<i style="width:${Math.round(ws.frac * 100)}%"></i>`}</span>` : ''}
      </div>
      <div class="card-title" title="${esc(title)}">${esc(title)}</div>
      <div class="card-meta">${meta.map(x => `<span>${esc(x)}</span>`).join('')}</div>
      ${opts.note ? `<div class="card-note">${esc(opts.note)}</div>` : ''}
      ${opts.why ? `<div class="card-why" title="${esc(opts.why)}">${esc(opts.why)}</div>` : ''}
    </a>`;
}

function gridHTML(list, opts) {
  return `<div class="grid">${list.map(m => cardHTML(m, opts)).join('')}</div>`;
}

function skeletonCard() {
  return `<div class="card is-skel" aria-hidden="true"><div class="card-poster skel"></div><div class="skel skel-line" style="width:85%"></div><div class="skel skel-line" style="width:50%"></div></div>`;
}

function skeletonGrid(n = 18) {
  return `<div class="grid">${Array(n).fill(skeletonCard()).join('')}</div>`;
}

function rowHTML({ title, more, items, sub }) {
  return `
    <section class="row">
      <header class="row-head">
        <div><h2>${esc(title)}</h2>${sub ? `<p class="row-sub">${sub}</p>` : ''}</div>
        ${more ? `<a class="row-more" href="${more}">View all</a>` : ''}
      </header>
      <div class="row-wrap">
        <button class="row-btn prev" aria-label="Scroll left" disabled>${icon('chevron_left')}</button>
        <div class="row-track">${items}</div>
        <button class="row-btn next" aria-label="Scroll right">${icon('chevron_right')}</button>
      </div>
    </section>`;
}

function skeletonRow(title) {
  return rowHTML({ title, items: Array(9).fill(skeletonCard()).join('') });
}

// Titles that can appear in Continue watching, newest first. On hold and Dropped are left out, and so are
// completed shows unless an episode is being watched again.
function continueEntries() {
  return Object.entries(Store.progress)
    .filter(([id, e]) => e && e.ep && !e.hidden && !['hold', 'dropped'].includes(Store.status(id))
      && !(Store.status(id) === 'completed' && Store.epFraction(id, e.ep) >= FINISHED_AT))
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
}

function continueItems(mediaById) {
  return continueEntries()
    .map(([id, e]) => {
      const m = mediaById[id];
      if (!m) return null;
      const p = Store.epProgress(id, e.ep);
      const frac = p && p.d > 0 ? p.t / p.d : 0;
      if (frac < FINISHED_AT) return { m, ep: e.ep, frac, left: p && p.d > 1 ? p.d - p.t : 0, at: e.at };
      if (Store.status(id) === 'completed') return null;
      const next = e.ep + 1;
      const out = releasedEpisodes(m);
      if (out && next > out) return null; // caught up or finished
      return { m, ep: next, frac: 0, upNext: true, at: e.at };
    })
    .filter(Boolean);
}

function continueCardHTML(c) {
  const title = getTitle(c.m);
  const mins = Math.ceil(c.left / 60);
  return `
    <div class="cw" data-id="${c.m.id}">
      <button class="cw-thumb" data-play="${c.m.id}" data-ep="${c.ep}" aria-label="Play ${esc(title)} episode ${c.ep}">
        ${img(c.m.bannerImage || getCover(c.m), '')}
        <span class="cw-play">${icon('play_arrow')}</span>
        ${c.frac > 0 ? `<i class="cw-bar"><b style="width:${Math.round(c.frac * 100)}%"></b></i>` : ''}
      </button>
      <div class="cw-info">
        <a href="#/anime/${c.m.id}" class="cw-title">${esc(title)}</a>
        <span class="cw-ep">${c.upNext ? `Up next: episode ${c.ep}` : `Episode ${c.ep}`}</span>
        ${!c.upNext && mins > 0 ? `<span class="cw-left">${mins} min left</span>` : ''}
      </div>
      <button class="cw-hide" data-hide="${c.m.id}" aria-label="Remove ${esc(title)} from continue watching">${icon('close')}</button>
    </div>`;
}

function emptyHTML(ic, title, text, action = '') {
  return `<div class="empty">${icon(ic)}<h3>${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}${action}</div>`;
}

function errorHTML(err, retry = 'router.resolve()') {
  const msg = /429|Too Many/i.test(err?.message || '') ? 'AniList is limiting requests right now. Wait a few seconds, then try again.'
    : /fetch|network/i.test(err?.message || '') ? 'Couldn\'t reach AniList. Check your connection, then try again.'
    : esc(err?.message || 'Something went wrong.');
  return `<div class="empty">${icon('cloud_off', 'err-icon')}<h3>${esc('Couldn\'t load this page')}</h3><p>${msg}</p><button class="btn btn-line btn-retry" onclick="${retry}">${icon('refresh')}Try again</button></div>`;
}

// Kept for older links and the player.
function openDetail(id) { router.go(`/anime/${id}`); }

function toggleWl(id) {
  const added = Store.toggleShow(Number(id));
  toast(added ? 'Added to My shows' : 'Removed from My shows');
  document.querySelectorAll(`[data-wl="${id}"]`).forEach(b => setWlButton(b, added));
  return added;
}

const wlLabel = on => (on ? 'In My shows' : 'Add to My shows');

function setWlButton(b, inList) {
  b.classList.toggle('on', inList);
  b.setAttribute('aria-pressed', inList);
  b.innerHTML = `${icon(inList ? 'bookmark_added' : 'bookmark_add')}<span>${wlLabel(inList)}</span>`;
}

function wlButtonHTML(id, cls = 'btn btn-line') {
  const on = !!Store.status(id);
  return `<button class="${cls}${on ? ' on' : ''}" data-wl="${id}" aria-pressed="${on}" onclick="toggleWl(${id})">${icon(on ? 'bookmark_added' : 'bookmark_add')}<span>${wlLabel(on)}</span></button>`;
}

/* ---------- watch status ---------- */
const STATUS_INFO = {
  watching: ['Watching', 'visibility'], planned: ['Planned', 'bookmark'], completed: ['Completed', 'task_alt'],
  hold: ['On hold', 'pause_circle'], dropped: ['Dropped', 'cancel']
};

// Anime page: one click adds as Planned; the arrow, or the status itself once there is one, opens the menu.
function statusControlHTML(id) {
  const s = Store.status(id);
  if (!s) return `<span class="split">${wlButtonHTML(id, 'btn btn-line lg')}<button class="btn btn-line lg icon-only" data-status="${id}" aria-haspopup="menu" aria-expanded="false">${icon('expand_more')}<span>Choose a status</span></button></span>`;
  const [label, ic] = STATUS_INFO[s];
  return `<button class="btn btn-line lg on" data-status="${id}" aria-haspopup="menu" aria-expanded="false" aria-label="Status: ${label}. Change it">${icon(ic)}<span>${label}</span>${icon('expand_more')}</button>`;
}

function openStatusMenu(btn, id) {
  const cur = Store.status(id), manual = Store.isManual(id);
  Menu.open(btn, 'Watch status', [
    ...STATUSES_ORDER.map(s => ({ v: s, label: STATUS_INFO[s][0], icon: STATUS_INFO[s][1], checked: s === cur })),
    ...(cur ? [
      manual ? { v: 'auto', label: 'Update automatically', icon: 'autorenew', sep: true, note: 'You set this status, so it stays as it is.' } : null,
      { v: 'remove', label: 'Remove from My shows', icon: 'bookmark_remove', sep: !manual }
    ].filter(Boolean) : [])
  ], v => {
    if (v === 'remove') { Store.removeShow(id); toast('Removed from My shows'); }
    else if (v === 'auto') { Store.releaseStatus(id, Track.known(id)); toast(`${STATUS_INFO[Store.status(id)][0]}. Updates as you watch`); }
    else { Store.setStatus(id, v); toast(`Status set to ${STATUS_INFO[v][0]}`); }
  });
}

/* ---------- popup menu ---------- */
// items: [{ v, label, icon, checked, sep, note }]. One menu is open at a time.
const Menu = (() => {
  let close = null;
  function open(btn, title, items, onPick) {
    if (close?.(false) === btn) return;
    const box = document.createElement('div');
    box.className = 'menu';
    box.setAttribute('role', 'menu');
    box.setAttribute('aria-label', title);
    box.innerHTML = items.map((it, i) => `${it.sep ? '<i class="menu-sep" role="separator"></i>' : ''}${it.note ? `<p class="menu-note" role="none">${esc(it.note)}</p>` : ''}
      <button class="menu-item${it.checked ? ' on' : ''}" tabindex="-1" data-i="${i}" ${it.checked === undefined ? 'role="menuitem"' : `role="menuitemradio" aria-checked="${it.checked}"`}>${icon(it.icon)}<span>${esc(it.label)}</span>${it.checked ? icon('check') : ''}</button>`).join('');
    document.body.append(box);
    btn.setAttribute('aria-expanded', 'true');
    const r = btn.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    const low = innerHeight - (document.querySelector('.tabbar')?.offsetHeight || 0) - 8;
    box.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.width > 80 ? r.left : r.right - w)) + 'px';
    box.style.top = (r.bottom + 6 + h > low && r.top - h - 6 > 8 ? r.top - h - 6 : Math.max(8, Math.min(low - h, r.bottom + 6))) + 'px';
    const all = [...box.querySelectorAll('.menu-item')];
    const focus = i => all[(i + all.length) % all.length].focus({ preventScroll: true });
    const outside = e => { if (!box.contains(e.target) && !btn.contains(e.target)) close(false); };
    const gone = () => { if (Math.abs(btn.getBoundingClientRect().top - r.top) > 4) close?.(false); };

    // Returns the button it belonged to, so a second click on that button only closes it.
    close = refocus => {
      close = null;
      box.remove();
      document.removeEventListener('pointerdown', outside, true);
      removeEventListener('scroll', gone);
      removeEventListener('resize', gone);
      btn.setAttribute('aria-expanded', 'false');
      if (refocus) btn.focus({ preventScroll: true });
      return btn;
    };
    box.addEventListener('keydown', e => {
      const i = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') focus(i + 1);
      else if (e.key === 'ArrowUp') focus(i - 1);
      else if (e.key === 'Home') focus(0);
      else if (e.key === 'End') focus(-1);
      else if (e.key === 'Escape') close(true);
      else if (e.key === 'Tab') { close(true); return; }
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('.menu-item');
      if (!b) return;
      close(true);
      onPick(items[+b.dataset.i].v);
    });
    document.addEventListener('pointerdown', outside, true);
    addEventListener('scroll', gone, { passive: true });
    addEventListener('resize', gone);
    focus(Math.max(0, items.findIndex(it => it.checked)));
  }
  return { open, close: () => close?.(false) };
})();

/* ---------- suggestions ---------- */
function recHTML({ m, why }, height = 0) {
  const title = getTitle(m), off = Store.notInterested[m.id];
  return `<div class="rec" data-rec="${m.id}" data-title="${esc(title)}"${height ? ` style="min-height:${height}px"` : ''}>${off ? recOffHTML(title) : `${cardHTML(m, { why })}<div class="rec-act">${recPlanHTML(m.id, title)}
      <button class="icon-btn" data-recoff aria-label="Not interested in ${esc(title)}" title="Not interested">${icon('visibility_off')}</button></div>`}</div>`;
}

function recPlanHTML(id, title) {
  const s = Store.status(id);
  return `<button class="btn btn-line sm${s ? ' on' : ''}" data-recplan aria-pressed="${!!s}" aria-label="${s ? `${esc(title)} is in My shows. Remove it` : `Add ${esc(title)} to Planned`}" title="${s ? 'Remove from My shows' : 'Add to Planned'}">${icon(s ? 'bookmark_added' : 'bookmark_add')}<span>${s ? STATUS_INFO[s][0] : 'Plan'}</span></button>`;
}

const recOffHTML = title => `<div class="rec-off">${icon('visibility_off')}<p><b>${esc(title)}</b> won't be suggested again.</p><button class="btn btn-line sm" data-recundo aria-label="Undo. Suggest ${esc(title)} again">${icon('undo')}<span>Undo</span></button></div>`;

/* ---------- new episodes ---------- */
const pushAskHTML = `<section class="push-ask" aria-labelledby="askHead">
    ${icon('notifications')}
    <div><h2 id="askHead">Want to know when new episodes air?</h2><p>Get a notification for the shows you're watching, even when this site is closed.</p></div>
    <span><button class="btn btn-accent sm" data-pushask="yes">Turn on</button><button class="btn btn-ghost sm" data-pushask="no">Not now</button></span>
  </section>`;

function newCardHTML({ m, count, next }) {
  const title = getTitle(m);
  const aired = m.nextAiringEpisode?.airingAt * 1000 <= Date.now() ? m.nextAiringEpisode : m.lastAired;
  return `
    <div class="card new-card" style="--tone:${esc(m.coverImage?.color || '#2a2a2c')}">
      <button class="card-poster" data-play="${m.id}" data-ep="${next}" aria-label="Play ${esc(title)} episode ${next}, ${count} new">
        ${img(getCover(m), '')}
        <span class="badge-ep">${count} new</span>
        <span class="cw-play">${icon('play_arrow')}</span>
        <span class="card-watch">Play EP ${next}</span>
      </button>
      <a class="card-title" href="#/anime/${m.id}?tab=episodes" title="${esc(title)}">${esc(title)}</a>
      ${aired ? `<div class="card-meta"><span>EP ${aired.episode} aired ${timeAgo(aired.airingAt * 1000)}</span></div>` : ''}
    </div>`;
}

// "2d 4h 10m" from a day out, "04:10:32" inside the last day.
function countdown(sec) {
  sec = Math.max(0, Math.floor(sec));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60), pad = n => String(n).padStart(2, '0');
  return d ? `${d}d ${h}h ${m}m` : `${pad(h)}:${pad(m)}:${pad(sec % 60)}`;
}

const clearHistoryText = () => `Clear your whole watch history? Continue watching and episode progress will be reset${Sync.isOn() ? ' on all your synced devices' : ''}.`;

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2400);
}

/* ---------- hover preview cards ---------- */
(function initHoverPreview() {
  if (!window.matchMedia('(pointer: fine)').matches) return;
  const el = document.getElementById('hoverPreview');
  if (!el) return;
  let hoverTimer = 0, activeCard = null;

  function show(card) {
    const href = card.getAttribute('href') || '';
    const match = href.match(/#\/anime\/(\d+)/);
    if (!match) return;
    const id = Number(match[1]);

    // Gather data from DOM first
    const title = card.querySelector('.card-title')?.textContent || '';
    const meta = card.querySelector('.card-meta')?.textContent || '';
    const scoreEl = card.querySelector('.badge-score');
    const score = scoreEl ? scoreEl.textContent.replace(/^\s*star\s*/, '').trim() : '';

    // Try to get richer data from cache
    const cached = Store._cache.get(`detail-${id}`)?.data || (typeof Track !== 'undefined' && Track.known ? Track.known(id) : null);
    const genres = cached?.genres?.slice(0, 4) || [];
    const synopsis = cached?.description?.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() || '';
    const status = cached ? statusLabel(cached.status) : '';

    el.innerHTML = `
      <div class="hover-preview-title">${esc(title)}</div>
      <div class="hover-preview-meta">${esc(meta)}${status ? ` &middot; ${esc(status)}` : ''}</div>
      ${genres.length ? `<div class="hover-preview-genres">${genres.map(g => `<span>${esc(g)}</span>`).join('')}</div>` : ''}
      ${score ? `<div class="hover-preview-score"><span class="material-symbols-rounded" aria-hidden="true">star</span>${esc(score)}</div>` : ''}
      ${synopsis ? `<div class="hover-preview-synopsis">${esc(synopsis)}</div>` : ''}`;

    // Position above or below the card
    const r = card.getBoundingClientRect();
    const pw = 300, ph = el.scrollHeight || 160;
    el.hidden = false;
    const above = r.top > ph + 12;
    let top = above ? r.top - ph - 8 : r.bottom + 8;
    let left = r.left + r.width / 2 - pw / 2;
    left = Math.max(8, Math.min(left, innerWidth - pw - 8));
    top = Math.max(8, Math.min(top, innerHeight - ph - 8));
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    requestAnimationFrame(() => el.classList.add('visible'));
  }

  function hide() {
    clearTimeout(hoverTimer);
    hoverTimer = 0;
    activeCard = null;
    el.classList.remove('visible');
    setTimeout(() => { if (!el.classList.contains('visible')) el.hidden = true; }, 200);
  }

  document.addEventListener('pointerenter', e => {
    const card = e.target.closest?.('a.card');
    if (!card) return;
    activeCard = card;
    hoverTimer = setTimeout(() => show(card), 400);
  }, true);

  document.addEventListener('pointerleave', e => {
    if (e.target.closest?.('a.card') === activeCard || e.target === activeCard) hide();
  }, true);

  // Hide on scroll or navigation
  addEventListener('scroll', hide, { passive: true });
  document.addEventListener('route', hide);
})();

function timeAgo(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
