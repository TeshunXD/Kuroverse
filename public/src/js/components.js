import { cap, esc, getTitle, getCover, getScore } from './anime-utils.js';
import { Store } from './store.js';
import { router } from './router.js';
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
  if (m.nextAiringEpisode) return m.nextAiringEpisode.episode - 1;
  if (m.status === 'NOT_YET_RELEASED') return 0;
  return m.episodes || 0;
}

// What the user has done with a title: null, or { ep, frac, done }.
function watchState(m) {
  const e = Store.progress[m.id];
  if (!e || !e.ep) return null;
  const frac = Store.epFraction(m.id, e.ep) || 0;
  const done = !!m.episodes && e.ep >= m.episodes && frac >= 0.9;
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
        ${opts.epBadge ? `<span class="badge-ep">EP ${opts.epBadge}</span>` : ''}
        ${ws ? `<span class="card-watch${ws.done ? ' done' : ''}">${ws.done ? `${icon('check')}Watched` : `EP ${ws.ep}`}${ws.done ? '' : `<i style="width:${Math.round(ws.frac * 100)}%"></i>`}</span>` : ''}
      </div>
      <div class="card-title" title="${esc(title)}">${esc(title)}</div>
      <div class="card-meta">${meta.map(x => `<span>${esc(x)}</span>`).join('')}</div>
      ${opts.note ? `<div class="card-note">${esc(opts.note)}</div>` : ''}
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

// Continue watching entries, newest first.
function continueItems(mediaById) {
  return Object.entries(Store.progress)
    .filter(([, e]) => e && e.ep && !e.hidden)
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
    .map(([id, e]) => {
      const m = mediaById[id];
      if (!m) return null;
      const p = e.eps?.[e.ep];
      const frac = p && p.d > 0 ? p.t / p.d : 0;
      if (frac < 0.9) return { m, ep: e.ep, frac, left: p && p.d > 1 ? p.d - p.t : 0, at: e.at };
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
  return emptyHTML('cloud_off', 'Couldn\'t load this page', msg, `<button class="btn btn-line" onclick="${retry}">${icon('refresh')}Try again</button>`);
}

// Kept for older links and the player.
function openDetail(id) { router.go(`/anime/${id}`); }

function toggleWl(id) {
  const added = Store.toggleWatchlist(Number(id));
  toast(added ? 'Added to watchlist' : 'Removed from watchlist');
  document.querySelectorAll(`[data-wl="${id}"]`).forEach(b => setWlButton(b, added));
  return added;
}

function setWlButton(b, inList) {
  b.classList.toggle('on', inList);
  b.setAttribute('aria-pressed', inList);
  b.innerHTML = `${icon(inList ? 'bookmark_added' : 'bookmark_add')}<span>${inList ? 'In watchlist' : 'Add to watchlist'}</span>`;
}

function wlButtonHTML(id, cls = 'btn btn-line') {
  const on = Store.isInWatchlist(id);
  return `<button class="${cls}${on ? ' on' : ''}" data-wl="${id}" aria-pressed="${on}" onclick="toggleWl(${id})">${icon(on ? 'bookmark_added' : 'bookmark_add')}<span>${on ? 'In watchlist' : 'Add to watchlist'}</span></button>`;
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2400);
}

function timeAgo(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export { icon, img, fmtCount, formatLabel, statusLabel, releasedEpisodes, watchState, cardHTML, gridHTML, skeletonCard, skeletonGrid, rowHTML, skeletonRow, continueItems, continueCardHTML, emptyHTML, errorHTML, openDetail, toggleWl, setWlButton, wlButtonHTML, toast, timeAgo };
