import { AL } from './api.js';
import { Kuroto } from './provider.js';
import { GENRES, cap, esc, getCurrentSeason, getTitle, getCover, getScore, getStudio, stripHtml, formatTime } from './anime-utils.js';
import { Store } from './store.js';
import { router } from './router.js';
import { icon, img, fmtCount, formatLabel, statusLabel, releasedEpisodes, cardHTML, gridHTML, skeletonCard, skeletonGrid, rowHTML, skeletonRow, continueItems, continueCardHTML, emptyHTML, errorHTML, wlButtonHTML, toast, timeAgo } from './components.js';
import { Player } from './player.js';
// Page renderers. Each gets (params, query, tok); tok goes stale when the user navigates away.
const app = document.getElementById('app');
const Page = { onWatchChange: null, cleanup: [] };

function beginPage(html, cls = '') {
  Page.cleanup.forEach(fn => { try { fn(); } catch {} });
  Page.cleanup = [];
  Page.onWatchChange = null;
  app.className = 'page ' + cls;
  app.innerHTML = html;
  app.classList.remove('enter');
  void app.offsetWidth;
  app.classList.add('enter');
}

function pageHead(title, sub = '', extra = '') {
  return `<header class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${extra}</header>`;
}

function tabsHTML(tabs, active, hrefFn) {
  return `<nav class="tabs" role="tablist">${tabs.map(([k, label]) =>
    `<a role="tab" class="tab${k === active ? ' on' : ''}" aria-selected="${k === active}" href="${hrefFn(k)}">${esc(label)}</a>`).join('')}<i class="tab-ink"></i></nav>`;
}

// Grid that loads more pages as you scroll.
function infiniteGrid(box, loader, tok, opts = {}) {
  let page = 0, busy = false, done = false;
  box.innerHTML = `<div class="grid"></div><div class="grid-foot"></div>`;
  const grid = box.firstElementChild, foot = box.lastElementChild;
  grid.innerHTML = Array(opts.first || 18).fill(skeletonCard()).join('');
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { rootMargin: '900px 0px' });
  Page.cleanup.push(() => io.disconnect());

  async function more() {
    if (busy || done || !router.live(tok)) return;
    busy = true;
    if (page > 0) foot.innerHTML = Array(6).fill(skeletonCard()).join('');
    try {
      const res = await loader(page + 1);
      if (!router.live(tok)) return;
      page++;
      if (page === 1) {
        grid.innerHTML = '';
        opts.onFirst?.(res);
        if (!res.media.length) { box.innerHTML = opts.empty || emptyHTML('search_off', 'Nothing matches', 'Try removing a filter.'); done = true; return; }
      }
      grid.insertAdjacentHTML('beforeend', res.media.map(m => cardHTML(m)).join(''));
      done = !res.pageInfo.hasNextPage || page >= 40;
      foot.innerHTML = done && page > 1 ? `<p class="grid-end">That's everything.</p>` : '';
      if (!done) { io.disconnect(); io.observe(foot); }
    } catch (err) {
      if (!router.live(tok)) return;
      if (page === 0) box.innerHTML = errorHTML(err);
      else foot.innerHTML = `<button class="btn btn-line" id="moreRetry">${icon('refresh')}Load more</button>`;
      foot.querySelector('#moreRetry')?.addEventListener('click', () => { foot.innerHTML = ''; more(); });
    } finally { busy = false; }
  }
  more();
}

/* ---------------- HOME ---------------- */

async function renderHome(params, query, tok) {
  beginPage(`
    <section class="hero is-loading" aria-label="Featured"><div class="hero-deck">${Array(5).fill('<div class="deck-card skel"></div>').join('')}</div>
      <div class="hero-copy"><div class="skel" style="height:44px;width:min(520px,80%);margin:0 auto 14px"></div><div class="skel" style="height:14px;width:min(420px,70%);margin:0 auto"></div></div></section>
    <div class="wrap rows">${skeletonRow('Trending now')}${skeletonRow('Newly released')}</div>`, 'is-home');

  const progressIds = Object.entries(Store.progress).filter(([, e]) => e?.ep && !e.hidden)
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).map(([id]) => Number(id)).slice(0, 30);
  const recFrom = progressIds[0] || Store.watchlist[Store.watchlist.length - 1] || 0;

  let home, personal = null;
  try {
    [home, personal] = await Promise.all([
      Store.cached('home', () => AL.home()),
      progressIds.length || recFrom
        ? Store.cached(`personal:${progressIds.join(',')}:${recFrom}`, () => AL.personal(progressIds, recFrom)).catch(() => null)
        : null
    ]);
  } catch (err) {
    if (router.live(tok)) beginPage(`<div class="wrap">${errorHTML(err)}</div>`);
    return;
  }
  if (!router.live(tok)) return;

  const byId = {};
  (personal?.list || []).forEach(m => { byId[m.id] = m; });
  const rows = [];
  rows.push(`<div id="cwSlot"></div>`);
  if (home.recent.length) rows.push(rowHTML({ title: 'Newly released', sub: 'Episodes that aired this week', more: '#/schedule', items: home.recent.map(a => cardHTML(a.media, { epBadge: a.episode, note: timeAgo(a.airingAt * 1000) })).join('') }));
  rows.push(rowHTML({ title: 'Trending now', more: '#/discover/trending', items: home.trending.map(m => cardHTML(m)).join('') }));
  if (home.season.length) rows.push(rowHTML({ title: `This season`, sub: esc(home.labels.season), more: `#/browse?season=${getCurrentSeason()}&year=${new Date().getFullYear()}`, items: home.season.map(m => cardHTML(m)).join('') }));
  if (personal?.rec?.media.length) rows.push(rowHTML({ title: `Because you watched ${getTitle(personal.rec.source)}`, more: `#/anime/${personal.rec.source.id}?tab=more`, items: personal.rec.media.map(m => cardHTML(m)).join('') }));
  if (home.top.length) rows.push(rowHTML({ title: `Top rated of ${home.labels.year}`, more: `#/browse?year=${home.labels.year}&sort=SCORE_DESC`, items: home.top.map(m => cardHTML(m)).join('') }));
  if (home.next.length) rows.push(rowHTML({ title: 'Next season', sub: esc(home.labels.next), more: '#/discover/upcoming', items: home.next.map(m => cardHTML(m)).join('') }));
  rows.push(rowHTML({ title: 'All-time popular', more: '#/discover/popular', items: home.popular.map(m => cardHTML(m)).join('') }));
  rows.push(`<section class="row"><header class="row-head"><div><h2>Genres</h2></div><a class="row-more" href="#/genres">View all</a></header>
    <div class="genre-strip">${GENRES.map(g => `<a class="chip" href="#/browse?genres=${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}</div></section>`);

  const featured = (home.trending.length ? home.trending : home.popular.length ? home.popular : home.season).filter(Boolean).slice(0, 8);
  const hero = featured.length ? heroHTML(featured) : `<div class="wrap">${emptyHTML('cloud_off', 'No featured anime available', 'The catalog returned no featured titles. You can still browse or retry.', '<a class="btn btn-line" href="#/browse">Browse anime</a> <button class="btn btn-line" onclick="router.resolve()">Retry</button>')}</div>`;
  beginPage(`${hero}<div class="wrap rows">${rows.join('')}</div>`, 'is-home');
  if (featured.length) initHero(featured, tok);
  initRows(app);

  const drawContinue = () => {
    const slot = document.getElementById('cwSlot');
    if (!slot) return;
    const items = continueItems(byId).slice(0, 12);
    slot.innerHTML = items.length ? rowHTML({ title: 'Continue watching', more: '#/library/continue', items: items.map(continueCardHTML).join('') }) : '';
    initRows(slot);
  };
  drawContinue();
  Page.onWatchChange = () => {
    // New titles need fresh media; the rest redraw from what we have.
    const missing = Object.keys(Store.progress).some(id => !byId[id] && !Store.progress[id].hidden);
    if (missing) router.resolve(); else drawContinue();
  };
}

function heroHTML(list) {
  return `
    <section class="hero" aria-roledescription="carousel" aria-label="Trending now">
      <div class="hero-bg" aria-hidden="true"><img class="hb a"><img class="hb b"></div>
      <div class="hero-deck">
        ${list.map((m, i) => `<button class="deck-card" data-i="${i}" aria-label="Show ${esc(getTitle(m))}" tabindex="-1">${img(getCover(m), '')}</button>`).join('')}
      </div>
      <div class="hero-copy" aria-live="polite">
        <a class="hero-title" href="#/anime/${list[0].id}"></a>
        <div class="hero-meta"></div>
        <p class="hero-desc"></p>
        <div class="hero-actions"></div>
      </div>
      <div class="hero-dots" role="tablist">${list.map((m, i) => `<button role="tab" aria-label="${i + 1} of ${list.length}" data-dot="${i}"></button>`).join('')}</div>
      <div class="hero-search" role="search">
        <button type="button" class="hs-field" onclick="openSearch()">${icon('search')}<span>Search anime by title</span><kbd>/</kbd></button>
        <a class="btn btn-ghost" href="#/browse">${icon('tune')}<span>Filters</span></a>
        <button class="btn btn-ghost" type="button" onclick="goRandom()">${icon('casino')}<span>Random</span></button>
      </div>
    </section>`;
}

function initHero(list, tok) {
  const root = app.querySelector('.hero');
  const cards = [...root.querySelectorAll('.deck-card')];
  const dots = [...root.querySelectorAll('[data-dot]')];
  const bgs = [...root.querySelectorAll('.hb')];
  const copy = root.querySelector('.hero-copy');
  const n = list.length;
  let idx = 0, timer = 0, bgFlip = 0, paused = false;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function place() {
    const narrow = innerWidth < 640;
    cards.forEach((c, i) => {
      let o = i - idx;
      if (o > n / 2) o -= n;
      if (o < -n / 2) o += n;
      const a = Math.abs(o);
      const step = narrow ? 34 : 54;
      c.style.setProperty('--x', `${o * step}%`);
      c.style.setProperty('--r', `${o * 6}deg`);
      c.style.setProperty('--y', `${a * a * 6}px`);
      c.style.setProperty('--s', 1 - a * 0.11);
      c.style.zIndex = 20 - a;
      c.style.opacity = a > (narrow ? 1 : 2) ? 0 : 1;
      c.style.filter = a ? `brightness(${1 - a * 0.22})` : '';
      c.classList.toggle('on', a === 0);
      c.tabIndex = a === 1 ? 0 : -1;
      c.setAttribute('aria-hidden', a > 2);
    });
    dots.forEach((d, i) => d.setAttribute('aria-selected', i === idx));
  }

  function show(i) {
    idx = (i + n) % n;
    const m = list[idx];
    place();
    const b = bgs[bgFlip ^= 1], other = bgs[bgFlip ^ 1];
    if (m.bannerImage || getCover(m)) { b.src = m.bannerImage || getCover(m); b.onload = () => { b.classList.add('on'); other.classList.remove('on'); }; }
    copy.classList.remove('swap');
    void copy.offsetWidth;
    copy.classList.add('swap');
    const score = getScore(m);
    const studio = getStudio(m);
    const released = releasedEpisodes(m);
    const last = Store.lastEpisode(m.id);
    copy.querySelector('.hero-title').textContent = getTitle(m);
    copy.querySelector('.hero-title').href = `#/anime/${m.id}`;
    copy.querySelector('.hero-meta').innerHTML = [
      formatLabel(m.format), m.seasonYear,
      m.episodes ? `${m.episodes} episodes` : m.nextAiringEpisode ? `EP ${m.nextAiringEpisode.episode} in ${formatTime(m.nextAiringEpisode.timeUntilAiring)}` : '',
      score ? `${icon('star')}${score}` : '', studio
    ].filter(Boolean).map(x => `<span>${typeof x === 'number' ? x : x.includes('<') ? x : esc(x)}</span>`).join('');
    copy.querySelector('.hero-desc').textContent = stripHtml(m.description).replace(/\s+/g, ' ');
    copy.querySelector('.hero-actions').innerHTML = `
      ${released > 0 ? `<button class="btn btn-accent" onclick="launchPlayer(${m.id}${last ? '' : ', 1'})">${icon('play_arrow')}<span>${last ? `Continue EP ${last}` : 'Watch now'}</span></button>` : ''}
      <a class="btn btn-line" href="#/anime/${m.id}">${icon('info')}<span>Details</span></a>
      ${wlButtonHTML(m.id, 'btn btn-line icon-only')}`;
    // Preload the next banner.
    const nx = list[(idx + 1) % n];
    if (nx) new Image().src = nx.bannerImage || getCover(nx);
  }

  function schedule() {
    clearTimeout(timer);
    if (reduce || paused) return;
    timer = setTimeout(() => { if (router.live(tok) && !document.hidden && !Player.isOpen()) show(idx + 1); schedule(); }, 8000);
  }

  root.addEventListener('click', e => {
    const c = e.target.closest('.deck-card');
    if (c) { const i = +c.dataset.i; if (i === idx) router.go(`/anime/${list[i].id}`); else { show(i); schedule(); } return; }
    const d = e.target.closest('[data-dot]');
    if (d) { show(+d.dataset.dot); schedule(); }
  });
  root.addEventListener('pointerenter', () => { paused = true; clearTimeout(timer); });
  root.addEventListener('pointerleave', () => { paused = false; schedule(); });
  root.addEventListener('focusin', () => { paused = true; clearTimeout(timer); });
  root.addEventListener('focusout', () => { paused = false; schedule(); });

  // Swipe the deck on touch screens.
  const deck = root.querySelector('.hero-deck');
  let sx = null;
  deck.addEventListener('pointerdown', e => { sx = e.clientX; });
  deck.addEventListener('pointerup', e => {
    if (sx == null) return;
    const dx = e.clientX - sx; sx = null;
    if (Math.abs(dx) > 40) { show(idx + (dx < 0 ? 1 : -1)); schedule(); }
  });
  deck.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { show(idx + 1); schedule(); }
    if (e.key === 'ArrowLeft') { show(idx - 1); schedule(); }
  });

  const onResize = () => place();
  addEventListener('resize', onResize);
  Page.cleanup.push(() => { clearTimeout(timer); removeEventListener('resize', onResize); });
  show(0);
  schedule();
}

// Horizontal rows: arrow buttons follow the scroll position.
function initRows(scope) {
  scope.querySelectorAll('.row-wrap').forEach(w => {
    if (w._init) return;
    w._init = true;
    const t = w.querySelector('.row-track');
    const prev = w.querySelector('.prev'), next = w.querySelector('.next');
    const sync = () => {
      prev.disabled = t.scrollLeft < 8;
      next.disabled = t.scrollLeft + t.clientWidth >= t.scrollWidth - 8;
    };
    prev.addEventListener('click', () => t.scrollBy({ left: -t.clientWidth * 0.85, behavior: 'smooth' }));
    next.addEventListener('click', () => t.scrollBy({ left: t.clientWidth * 0.85, behavior: 'smooth' }));
    t.addEventListener('scroll', sync, { passive: true });
    requestAnimationFrame(sync);
  });
}

/* ---------------- DISCOVER ---------------- */

const DISCOVER = {
  trending: { label: 'Trending', opts: { sort: 'TRENDING_DESC' } },
  popular: { label: 'Most popular', opts: { sort: 'POPULARITY_DESC' } },
  top: { label: 'Top rated', opts: { sort: 'SCORE_DESC' } },
  upcoming: { label: 'Upcoming', opts: { sort: 'POPULARITY_DESC', status: 'NOT_YET_RELEASED' } }
};

function renderDiscover({ tab }, query, tok) {
  if (!DISCOVER[tab]) tab = 'trending';
  beginPage(`<div class="wrap">
    ${pageHead('Discover', 'What people are watching on AniList right now.')}
    ${tabsHTML(Object.entries(DISCOVER).map(([k, v]) => [k, v.label]), tab, k => `#/discover/${k}`)}
    <div id="dGrid"></div></div>`);
  moveInk(app);
  const opts = DISCOVER[tab].opts;
  infiniteGrid(app.querySelector('#dGrid'), p => Store.cached(`d:${tab}:${p}`, () => AL.browse(opts, p, 30)), tok);
}

/* ---------------- BROWSE ---------------- */

const SORTS = [['POPULARITY_DESC', 'Most popular'], ['TRENDING_DESC', 'Trending'], ['SCORE_DESC', 'Highest score'], ['START_DATE_DESC', 'Newest'], ['UPDATED_AT_DESC', 'Recently updated'], ['TITLE_ROMAJI', 'Title A–Z']];
const FORMATS = ['TV', 'MOVIE', 'ONA', 'OVA', 'SPECIAL', 'TV_SHORT'];
const STATUSES = ['RELEASING', 'FINISHED', 'NOT_YET_RELEASED', 'HIATUS'];
const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];

function renderBrowse(params, query, tok) {
  const f = {
    q: query.q || '', genres: query.genres ? query.genres.split(',').filter(g => GENRES.includes(g)) : [],
    year: query.year || '', season: query.season || '', format: query.format || '', status: query.status || '', sort: query.sort || ''
  };
  const thisYear = new Date().getFullYear() + 1;
  const years = Array.from({ length: thisYear - 1939 }, (_, i) => thisYear - i);
  const sel = (name, label, options, value) => `
    <label class="field"><span>${label}</span><select name="${name}">
      <option value="">Any</option>${options.map(([v, l]) => `<option value="${v}"${String(v) === String(value) ? ' selected' : ''}>${esc(l)}</option>`).join('')}
    </select></label>`;

  beginPage(`<div class="wrap">
    ${pageHead('Browse', '', `<a class="btn btn-ghost" href="#/genres">${icon('category')}<span>All genres</span></a>`)}
    <form class="filters" id="filters" onsubmit="event.preventDefault()">
      <button type="button" class="btn btn-line filters-toggle" aria-expanded="false" aria-controls="filters">${icon('tune')}<span>Filters</span><b class="count" hidden></b></button>
      <label class="field grow"><span>Title</span><div class="input-ic">${icon('search')}<input name="q" type="search" value="${esc(f.q)}" placeholder="Any title" autocomplete="off"></div></label>
      <div class="field"><span>Genres</span>
        <div class="dd" id="genreDD">
          <button type="button" class="dd-btn" aria-haspopup="true" aria-expanded="false"><b></b>${icon('expand_more')}</button>
          <div class="dd-menu" role="menu">${GENRES.map(g => `<label class="dd-opt"><input type="checkbox" value="${esc(g)}"${f.genres.includes(g) ? ' checked' : ''}><span>${esc(g)}</span></label>`).join('')}</div>
        </div>
      </div>
      ${sel('year', 'Year', years.map(y => [y, y]), f.year)}
      ${sel('season', 'Season', SEASONS.map(s => [s, cap(s)]), f.season)}
      ${sel('format', 'Format', FORMATS.map(s => [s, formatLabel(s)]), f.format)}
      ${sel('status', 'Status', STATUSES.map(s => [s, statusLabel(s)]), f.status)}
      <label class="field"><span>Sort</span><select name="sort"></select></label>
    </form>
    <div class="active-filters" id="activeF"></div>
    <div id="bGrid"></div></div>`);

  const form = app.querySelector('#filters');
  const fillSort = () => {
    form.sort.innerHTML = (f.q ? [['', 'Best match'], ...SORTS] : SORTS).map(([v, l]) => `<option value="${v}"${v === f.sort ? ' selected' : ''}>${l}</option>`).join('');
  };
  fillSort();
  const dd = app.querySelector('#genreDD');
  const ddBtn = dd.querySelector('.dd-btn');
  const setDDLabel = () => { ddBtn.querySelector('b').textContent = f.genres.length ? (f.genres.length > 2 ? `${f.genres.length} genres` : f.genres.join(', ')) : 'Any'; };
  setDDLabel();
  ddBtn.addEventListener('click', () => { const open = !dd.classList.contains('open'); dd.classList.toggle('open', open); ddBtn.setAttribute('aria-expanded', open); });
  const outside = e => { if (!dd.contains(e.target)) { dd.classList.remove('open'); ddBtn.setAttribute('aria-expanded', false); } };
  document.addEventListener('click', outside);
  Page.cleanup.push(() => document.removeEventListener('click', outside));

  let qTimer = 0;
  const run = () => {
    router.replaceQuery(f);
    drawActive();
    infiniteGrid(app.querySelector('#bGrid'), p => Store.cached(`b:${JSON.stringify(f)}:${p}`, () => AL.browse(f, p, 30)), router.token);
  };
  form.addEventListener('change', e => {
    const t = e.target;
    if (t.type === 'checkbox') { f.genres = [...dd.querySelectorAll('input:checked')].map(i => i.value); setDDLabel(); }
    else if (t.name && t.name !== 'q') f[t.name] = t.value;
    else return;
    run();
  });
  form.q.addEventListener('input', () => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      const had = !!f.q;
      f.q = form.q.value.trim();
      if (f.q) Store.addSearch(f.q);
      if (had !== !!f.q) { f.sort = ''; fillSort(); }
      run();
    }, 400);
  });

  const ftoggle = form.querySelector('.filters-toggle');
  ftoggle.addEventListener('click', () => {
    const open = !form.classList.contains('show');
    form.classList.toggle('show', open);
    ftoggle.setAttribute('aria-expanded', open);
  });

  function drawActive() {
    const n = f.genres.length + ['year', 'season', 'format', 'status'].filter(k => f[k]).length;
    ftoggle.querySelector('.count').textContent = n;
    ftoggle.querySelector('.count').hidden = !n;
    const chips = [];
    if (f.q) chips.push(['q', '', `“${f.q}”`]);
    f.genres.forEach(g => chips.push(['genres', g, g]));
    if (f.year) chips.push(['year', '', f.year]);
    if (f.season) chips.push(['season', '', cap(f.season)]);
    if (f.format) chips.push(['format', '', formatLabel(f.format)]);
    if (f.status) chips.push(['status', '', statusLabel(f.status)]);
    const box = app.querySelector('#activeF');
    box.innerHTML = chips.length ? chips.map(([k, v, l]) => `<button class="chip is-on" data-k="${k}" data-v="${esc(v)}" aria-label="Remove filter ${esc(l)}">${esc(l)}${icon('close')}</button>`).join('') +
      `<button class="link-btn" data-clear>Clear all</button>` : '';
  }
  app.querySelector('#activeF').addEventListener('click', e => {
    const c = e.target.closest('[data-k]');
    if (e.target.closest('[data-clear]')) return router.go('/browse');
    if (!c) return;
    const k = c.dataset.k;
    if (k === 'genres') f.genres = f.genres.filter(g => g !== c.dataset.v);
    else f[k] = '';
    if (k === 'q') { f.sort = ''; }
    router.go(`/browse?${new URLSearchParams(Object.entries(f).filter(([, v]) => v && v.length).map(([kk, v]) => [kk, Array.isArray(v) ? v.join(',') : v]))}`);
  });
  run();
}

/* ---------------- GENRES ---------------- */

async function renderGenres(params, query, tok) {
  beginPage(`<div class="wrap">${pageHead('Genres', 'Pick one to browse everything in it.')}
    <div class="genre-grid">${GENRES.map(g => `<a class="genre-tile" href="#/browse?genres=${encodeURIComponent(g)}"><span class="gt-bg skel"></span><span class="gt-name">${esc(g)}</span></a>`).join('')}</div></div>`);
  try {
    const covers = await Store.cached('genreCovers2', () => AL.genreCovers(GENRES), 6 * 3600 * 1000);
    if (!router.live(tok)) return;
    const tiles = app.querySelectorAll('.genre-tile');
    covers.forEach((c, i) => {
      const bg = tiles[i]?.querySelector('.gt-bg');
      if (!bg) return;
      bg.classList.remove('skel');
      bg.innerHTML = img(c.media?.bannerImage || c.media?.coverImage?.large, '');
      tiles[i].style.setProperty('--tone', c.media?.coverImage?.color || '#333');
    });
  } catch {
    app.querySelectorAll('.gt-bg').forEach(b => b.classList.remove('skel'));
  }
}

/* ---------------- SCHEDULE ---------------- */

async function renderSchedule(params, query, tok) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 8 }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() + i - 1); return d; });
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const sel = days.find(d => key(d) === query.day) || today;
  const mine = query.mine === '1';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const href = (d, m = mine) => `#/schedule?day=${key(d)}${m ? '&mine=1' : ''}`;

  beginPage(`<div class="wrap narrow">
    ${pageHead('Airing schedule', `Times are shown in your time zone${tz ? ` (${esc(tz.replace(/_/g, ' '))})` : ''}.`,
      `<a class="chip${mine ? ' is-on' : ''}" href="${href(sel, !mine)}" aria-pressed="${mine}">${icon(mine ? 'check' : 'bookmark')}My watchlist only</a>`)}
    <nav class="day-pills" aria-label="Day">${days.map(d => {
      const isToday = key(d) === key(today);
      return `<a class="day${key(d) === key(sel) ? ' on' : ''}" href="${href(d)}" ${key(d) === key(sel) ? 'aria-current="date"' : ''}>
        <span>${isToday ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short' })}</span><b>${d.getDate()}</b></a>`;
    }).join('')}</nav>
    <div id="tl" class="timeline">${Array(6).fill('<div class="tl-row"><div class="tl-time skel" style="height:14px;width:44px"></div><div class="tl-card skel" style="height:84px"></div></div>').join('')}</div>
  </div>`);
  app.querySelector('.day.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });

  const from = Math.floor(sel.getTime() / 1000);
  const to = from + 86400;
  let list;
  try {
    list = await Store.cached(`sched:${from}`, () => AL.schedule(from - 1, to), 5 * 60 * 1000);
  } catch (err) {
    if (router.live(tok)) app.querySelector('#tl').innerHTML = errorHTML(err);
    return;
  }
  if (!router.live(tok)) return;
  if (mine) list = list.filter(a => Store.isInWatchlist(a.media.id));
  const tl = app.querySelector('#tl');
  if (!list.length) {
    tl.innerHTML = emptyHTML('event_busy', mine ? 'Nothing from your watchlist airs this day' : 'Nothing airs this day', mine ? 'Turn off the watchlist filter to see everything.' : '');
    return;
  }
  const now = Date.now() / 1000;
  let nowPlaced = false;
  tl.innerHTML = list.map(a => {
    const m = a.media;
    const aired = a.airingAt <= now;
    let marker = '';
    if (!nowPlaced && !aired && key(sel) === key(today)) { nowPlaced = true; marker = `<div class="tl-now" id="tlNow"><span>Now</span></div>`; }
    const t = new Date(a.airingAt * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const inList = Store.isInWatchlist(m.id);
    return `${marker}<div class="tl-row${aired ? ' aired' : ''}">
      <time class="tl-time" datetime="${new Date(a.airingAt * 1000).toISOString()}">${t}</time>
      <div class="tl-card${inList ? ' mine' : ''}">
        <a class="tl-cover" href="#/anime/${m.id}">${img(m.coverImage?.large, '')}</a>
        <div class="tl-info">
          <a class="tl-title" href="#/anime/${m.id}">${esc(getTitle(m))}</a>
          <div class="tl-meta"><span>Episode ${a.episode}${m.episodes ? ` of ${m.episodes}` : ''}</span><span>${formatLabel(m.format)}</span>${inList ? `<span class="tl-mine">${icon('bookmark')}In watchlist</span>` : ''}</div>
        </div>
        <div class="tl-act">${aired
          ? `<button class="btn btn-line sm" data-play="${m.id}" data-ep="${a.episode}">${icon('play_arrow')}<span>Watch</span></button>`
          : `<span class="tl-in">in ${formatTime(a.airingAt - now)}</span>`}</div>
      </div></div>`;
  }).join('');
  document.getElementById('tlNow')?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

/* ---------------- LIBRARY ---------------- */

async function renderLibrary({ tab }, query, tok) {
  const TABS = [['continue', 'Continue watching'], ['watchlist', 'Watchlist'], ['history', 'History']];
  if (!TABS.some(([k]) => k === tab)) tab = 'continue';
  beginPage(`<div class="wrap">${pageHead('Library', 'Saved in this browser.')}
    ${tabsHTML(TABS, tab, k => `#/library/${k}`)}<div id="lib">${tab === 'history' ? '' : skeletonGrid(12)}</div></div>`);
  moveInk(app);
  const box = app.querySelector('#lib');

  async function media(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const res = await Store.cached(`lib:${chunk.join(',')}`, () => AL.personal(chunk, 0));
      out.push(...res.list);
    }
    return out;
  }

  try {
    if (tab === 'continue') {
      const ids = Object.keys(Store.progress).map(Number);
      if (!ids.length) { box.innerHTML = emptyHTML('play_circle', 'Nothing in progress', 'Episodes you start show up here so you can pick up where you left off.', `<a class="btn btn-accent" href="#/discover/trending">Find something to watch</a>`); return; }
      const list = await media(ids);
      if (!router.live(tok)) return;
      const byId = Object.fromEntries(list.map(m => [m.id, m]));
      const draw = () => {
        const items = continueItems(byId);
        box.innerHTML = items.length ? `<div class="cw-grid">${items.map(continueCardHTML).join('')}</div>`
          : emptyHTML('task_alt', 'You\'re all caught up', 'Nothing left in progress. Your history has everything you\'ve watched.', `<a class="btn btn-line" href="#/library/history">Open history</a>`);
      };
      draw();
      Page.onWatchChange = draw;
    } else if (tab === 'watchlist') {
      const ids = [...Store.watchlist].reverse();
      if (!ids.length) { box.innerHTML = emptyHTML('bookmark_add', 'Your watchlist is empty', 'Save shows from their page to find them here later.', `<a class="btn btn-accent" href="#/browse">Browse anime</a>`); return; }
      const list = await media(ids);
      if (!router.live(tok)) return;
      const byId = Object.fromEntries(list.map(m => [m.id, m]));
      const sort = query.sort || 'added';
      const sorted = ids.map(id => byId[id]).filter(Boolean);
      if (sort === 'title') sorted.sort((a, b) => getTitle(a).localeCompare(getTitle(b)));
      if (sort === 'score') sorted.sort((a, b) => (b.averageScore || 0) - (a.averageScore || 0));
      if (sort === 'airing') sorted.sort((a, b) => (a.nextAiringEpisode?.airingAt || Infinity) - (b.nextAiringEpisode?.airingAt || Infinity));
      box.innerHTML = `<div class="lib-bar"><span>${sorted.length} ${sorted.length === 1 ? 'title' : 'titles'}</span>
        <label class="field inline"><span>Sort</span><select id="wlSort">${[['added', 'Recently added'], ['title', 'Title A–Z'], ['score', 'Highest score'], ['airing', 'Airing next']].map(([v, l]) => `<option value="${v}"${v === sort ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
        ${gridHTML(sorted)}`;
      box.querySelector('#wlSort').addEventListener('change', e => router.go(`/library/watchlist?sort=${e.target.value}`));
    } else {
      const entries = Object.entries(Store.progress).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
      if (!entries.length) { box.innerHTML = emptyHTML('history', 'No watch history', 'Episodes you watch are recorded here, on this device only.'); return; }
      box.innerHTML = `<div class="lib-bar"><span>${entries.length} ${entries.length === 1 ? 'title' : 'titles'}</span><button class="btn btn-ghost sm" id="clearHist">${icon('delete')}<span>Clear history</span></button></div><div class="hist" id="hist">${entries.map(() => '<div class="hist-row skel" style="height:76px"></div>').join('')}</div>`;
      box.querySelector('#clearHist').addEventListener('click', () => {
        if (!confirm('Clear your whole watch history? Continue watching and episode progress will be reset.')) return;
        Store.clearProgress();
        toast('Watch history cleared');
        router.resolve();
      });
      const list = await media(entries.map(([id]) => Number(id)));
      if (!router.live(tok)) return;
      const byId = Object.fromEntries(list.map(m => [m.id, m]));
      const hist = box.querySelector('#hist');
      hist.innerHTML = entries.map(([id, e]) => {
        const m = byId[id];
        if (!m) return '';
        const done = Object.values(e.eps || {}).filter(p => p.d > 0 && p.t / p.d >= 0.9).length;
        return `<div class="hist-row">
          <a class="hist-cover" href="#/anime/${m.id}">${img(m.coverImage?.large, '')}</a>
          <div class="hist-info"><a href="#/anime/${m.id}" class="hist-title">${esc(getTitle(m))}</a>
            <span>Episode ${e.ep}, watched ${timeAgo(e.at)}</span>
            <span class="muted">${m.episodes ? `${done} of ${m.episodes} episodes finished` : `${done} ${done === 1 ? 'episode' : 'episodes'} finished`}</span></div>
          <button class="btn btn-line sm" data-play="${m.id}" data-ep="${e.ep}">${icon('play_arrow')}<span>Resume</span></button>
          <button class="icon-btn" data-forget="${m.id}" aria-label="Remove ${esc(getTitle(m))} from history">${icon('delete')}</button>
        </div>`;
      }).join('');
      hist.addEventListener('click', e => {
        const b = e.target.closest('[data-forget]');
        if (!b) return;
        Store.removeProgress(b.dataset.forget);
        b.closest('.hist-row').remove();
        toast('Removed from history');
      });
    }
  } catch (err) {
    if (router.live(tok)) box.innerHTML = errorHTML(err);
  }
}

/* ---------------- DETAIL ---------------- */

async function renderDetail({ id }, query, tok) {
  id = Number(id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    beginPage(`<div class="wrap">${emptyHTML('search_off', 'Invalid anime link', 'Choose a title from the catalog.', '<a class="btn btn-line" href="#/browse">Browse anime</a>')}</div>`);
    return;
  }
  beginPage(`<div class="detail is-loading"><div class="d-backdrop"></div><div class="wrap d-head">
    <div class="d-poster skel"></div><div class="skel" style="height:40px;width:min(560px,80%);margin:22px auto 12px"></div>
    <div class="skel" style="height:14px;width:min(360px,60%);margin:0 auto"></div></div></div>`, 'is-detail');
  let m;
  try {
    m = await Store.cached(`detail-${id}`, () => AL.getById(id));
  } catch (err) {
    if (router.live(tok)) beginPage(`<div class="wrap" style="padding-top:120px">${errorHTML(err)}</div>`);
    return;
  }
  if (!router.live(tok)) return;
  if (!m) { beginPage(`<div class="wrap" style="padding-top:120px">${emptyHTML('search_off', 'Anime not found', 'This link may be wrong or the entry was removed from AniList.', '<a class="btn btn-line" href="#/">Go home</a>')}</div>`); return; }

  const title = getTitle(m);
  document.title = `${title} | Kuroverse`;
  const alt = [m.title.romaji, m.title.native].filter(t => t && t !== title);
  const score = getScore(m);
  const released = releasedEpisodes(m);
  const recs = (m.recommendations?.nodes || []).map(n => n.mediaRecommendation).filter(x => x && !x.isAdult);
  const related = (m.relations?.edges || []).filter(e => e?.node?.type === 'ANIME');
  const trailer = m.trailer && (m.trailer.site === 'youtube' || m.trailer.site === 'dailymotion') ? m.trailer : null;
  const TABS = [['overview', 'Overview'], ['episodes', 'Episodes'], ...(trailer ? [['trailer', 'Trailer']] : []), ...(recs.length ? [['more', 'More like this']] : [])];
  let tab = TABS.some(([k]) => k === query.tab) ? query.tab : 'overview';

  beginPage(`
    <article class="detail" style="--tone:${esc(m.coverImage?.color || '#444')}">
      <div class="d-backdrop" aria-hidden="true">${img(m.bannerImage || getCover(m), '')}</div>
      <div class="wrap d-head">
        <div class="d-poster">${img(getCover(m), title)}</div>
        <div class="d-chips">
          ${[formatLabel(m.format), m.season && m.seasonYear ? `${cap(m.season)} ${m.seasonYear}` : m.seasonYear, statusLabel(m.status),
            m.episodes ? `${m.episodes} episodes` : released ? `${released} episodes so far` : '', m.duration ? `${m.duration} min` : ''].filter(Boolean).map(x => `<span class="chip">${esc(x)}</span>`).join('')}
          ${score ? `<span class="chip score">${icon('star')}${score}</span>` : ''}
        </div>
        <h1 class="d-title">${esc(title)}</h1>
        ${alt.length ? `<p class="d-alt">${alt.map(esc).join('<span class="sep">/</span>')}</p>` : ''}
        <div class="d-genres">${(m.genres || []).map(g => `<a class="chip" href="#/browse?genres=${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}</div>
        ${m.nextAiringEpisode ? `<p class="d-next">${icon('schedule')}Episode ${m.nextAiringEpisode.episode} airs in ${formatTime(m.nextAiringEpisode.timeUntilAiring)}</p>` : ''}
        <div class="d-actions" id="dActions"></div>
      </div>
      <div class="wrap">
        ${tabsHTML(TABS, tab, k => `#/anime/${id}?tab=${k}`)}
        <div id="dPanel" class="d-panel"></div>
      </div>
    </article>`, 'is-detail');

  // Tabs switch in place so the page doesn't reload.
  app.querySelector('.tabs').addEventListener('click', e => {
    const a = e.target.closest('.tab');
    if (!a) return;
    e.preventDefault();
    tab = new URLSearchParams(a.getAttribute('href').split('?')[1]).get('tab');
    app.querySelectorAll('.tab').forEach(t => { t.classList.toggle('on', t === a); t.setAttribute('aria-selected', t === a); });
    moveInk(app);
    router.replaceQuery({ tab: tab === 'overview' ? '' : tab });
    drawPanel();
  });
  moveInk(app);

  let eps = null, epsPromise = null;
  const loadEps = () => epsPromise || (epsPromise = Store.cached(`eps-${id}`, () => Kuroto.episodes(id), 30 * 60 * 1000).then(r => { eps = r; return r; }));

  function drawActions() {
    const e = Store.progress[id];
    let playEp = 1, label = 'Watch now';
    if (e?.ep) {
      const f = Store.epFraction(id, e.ep) || 0;
      if (f < 0.9) { playEp = e.ep; label = `Continue EP ${e.ep}`; }
      else if (!released || e.ep + 1 <= released) { playEp = e.ep + 1; label = `Watch EP ${e.ep + 1}`; }
      else { playEp = 1; label = 'Watch again'; }
    }
    app.querySelector('#dActions').innerHTML = `
      ${released > 0 || m.status === 'FINISHED' ? `<button class="btn btn-accent lg" onclick="launchPlayer(${id}, ${playEp})">${icon('play_arrow')}<span>${label}</span></button>`
        : `<button class="btn btn-line lg" disabled>${icon('schedule')}<span>Not aired yet</span></button>`}
      ${wlButtonHTML(id, 'btn btn-line lg')}`;
  }

  function drawPanel() {
    const panel = app.querySelector('#dPanel');
    panel.classList.remove('enter'); void panel.offsetWidth; panel.classList.add('enter');
    if (tab === 'overview') drawOverview(panel);
    else if (tab === 'episodes') drawEpisodes(panel);
    else if (tab === 'trailer') {
      const src = trailer.site === 'youtube' ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(trailer.id)}?rel=0` : `https://www.dailymotion.com/embed/video/${encodeURIComponent(trailer.id)}`;
      panel.innerHTML = `<div class="trailer"><iframe src="${src}" title="${esc(title)} trailer" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>`;
    } else if (tab === 'more') panel.innerHTML = gridHTML(recs);
  }

  function drawOverview(panel) {
    const studio = (m.studios?.nodes || []).map(s => s.name).join(', ');
    const date = d => d?.year ? new Date(d.year, (d.month || 1) - 1, d.day || 1).toLocaleDateString(undefined, { year: 'numeric', month: d.month ? 'short' : undefined, day: d.day ? 'numeric' : undefined }) : '';
    const aired = [date(m.startDate), m.status === 'FINISHED' ? date(m.endDate) : m.status === 'RELEASING' ? 'now' : ''].filter(Boolean).join(' to ');
    const facts = [
      ['Format', formatLabel(m.format)], ['Episodes', m.episodes || (released ? `${released} so far` : '')], ['Duration', m.duration ? `${m.duration} min per episode` : ''],
      ['Status', statusLabel(m.status)], ['Aired', aired], ['Season', m.season ? `${cap(m.season)} ${m.seasonYear || ''}` : ''],
      ['Score', score ? `${score} / 10` : ''], ['Popularity', m.popularity ? `${fmtCount(m.popularity)} on AniList` : ''],
      ['Studio', studio], ['Source', cap(m.source || '')]
    ].filter(([, v]) => v);
    const chars = m.characters?.nodes || [];
    panel.innerHTML = `
      <div class="ov">
        <div class="ov-main">
          <h2 class="h-sm">Synopsis</h2>
          <p class="synopsis">${esc(stripHtml(m.description) || 'No synopsis on AniList yet.').replace(/\n/g, '<br>')}</p>
          ${chars.length ? `<h2 class="h-sm">Characters</h2><div class="chars">${chars.map(c => `<div class="char">${img(c.image?.medium, c.name.full)}<span>${esc(c.name.full)}</span></div>`).join('')}</div>` : ''}
        </div>
        <aside class="ov-side">
          <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
          <div class="sources" id="srcInfo"><h2 class="h-sm">Audio and subtitles</h2><p class="muted">Checking episode 1…</p></div>
        </aside>
      </div>
      ${related.length ? rowHTML({ title: 'Related', items: related.map(r => cardHTML(r.node, { note: cap(r.relationType) })).join('') }) : ''}`;
    initRows(panel);
    drawSources(panel.querySelector('#srcInfo'));
  }

  async function drawSources(box) {
    if (!(released > 0 || m.status === 'FINISHED')) { box.innerHTML = `<h2 class="h-sm">Audio and subtitles</h2><p class="muted">Available once episode 1 airs.</p>`; return; }
    const data = await Store.cached(`w-${id}-1`, () => Kuroto.watch(id, 1), 5 * 60 * 1000);
    if (!box.isConnected) return;
    if (!data || typeof data !== 'object') { box.innerHTML = `<h2 class="h-sm">Audio and subtitles</h2><p class="muted">Couldn't check sources right now.</p>`; return; }
    const cats = Object.entries(data).filter(([, v]) => v && typeof v === 'object' && Object.keys(v).length);
    const sub = cats.filter(([k]) => !/dub/i.test(k));
    const dub = cats.filter(([k]) => /dub/i.test(k));
    const subLangs = new Set();
    sub.forEach(([, v]) => Object.values(v).forEach(src => (Kuroto.decode(src)?.subs || []).forEach(s => s.label && subLangs.add(String(s.label).replace(/\s*\d+$/, '')))));
    box.innerHTML = `<h2 class="h-sm">Audio and subtitles</h2>
      ${cats.length ? `<div class="src-pills">
        ${sub.length ? `<span class="chip">${icon('subtitles')}Japanese audio, subtitled</span>` : ''}
        ${dub.length ? `<span class="chip">${icon('record_voice_over')}English dub</span>` : ''}
      </div>
      ${subLangs.size ? `<p class="muted">Subtitle tracks on direct streams: ${[...subLangs].map(esc).join(', ')}</p>` : ''}
      <p class="muted small">Based on the sources found for episode 1.</p>` : `<p class="muted">No sources found for episode 1 right now.</p>`}`;
  }

  async function drawEpisodes(panel) {
    panel.innerHTML = `<div class="ep-tools"><span id="epCount" class="muted"></span><div class="ep-ranges" id="epRanges"></div>
      <label class="input-ic sm">${icon('search')}<input id="epFind" type="search" placeholder="Episode number or title" aria-label="Find episode"></label></div>
      <div class="eps" id="eps">${Array(8).fill('<div class="ep skel" style="height:86px"></div>').join('')}</div>`;
    await loadEps();
    if (!panel.isConnected || tab !== 'episodes') return;
    const list = episodeRows();
    if (!list.length) { panel.querySelector('#eps').innerHTML = emptyHTML('video_library', 'No episodes yet', m.nextAiringEpisode ? `Episode ${m.nextAiringEpisode.episode} airs in ${formatTime(m.nextAiringEpisode.timeUntilAiring)}.` : 'Nothing has been released.'); return; }
    let range = 0;
    const lastEp = Store.lastEpisode(id);
    if (lastEp) range = Math.floor((lastEp - 1) / 100);
    const ranges = Math.ceil(list.length / 100);
    range = Math.max(0, Math.min(range, ranges - 1));
    panel.querySelector('#epCount').textContent = `${list.length} episodes`;
    const rbox = panel.querySelector('#epRanges');
    rbox.innerHTML = ranges > 1 ? Array.from({ length: ranges }, (_, i) => `<button class="chip${i === range ? ' is-on' : ''}" data-r="${i}">${i * 100 + 1}–${Math.min(list.length, (i + 1) * 100)}</button>`).join('') : '';
    rbox.onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; range = +b.dataset.r; rbox.querySelectorAll('.chip').forEach(c => c.classList.toggle('is-on', c === b)); draw(); };
    const find = panel.querySelector('#epFind');
    find.oninput = () => draw();
    function draw() {
      const q = find.value.trim().toLowerCase();
      const shown = q ? list.filter(e => String(e.n) === q || String(e.n).startsWith(q) || e.title.toLowerCase().includes(q)).slice(0, 200) : list.slice(range * 100, range * 100 + 100);
      rbox.hidden = !!q;
      panel.querySelector('#eps').innerHTML = shown.length ? shown.map(epRowHTML).join('') : emptyHTML('search_off', 'No episode matches', '');
    }
    draw();
  }

  function episodeRows() {
    const k = new Map(Kuroto.normalizeEpisodes(eps).map(e => [e.number, e]));
    const kMax = Math.max(0, ...k.keys());
    const total = m.episodes || Math.max(kMax, released);
    const now = Date.now();
    return Array.from({ length: total }, (_, i) => {
      const n = i + 1, e = k.get(n) || {};
      const air = e.airDate ? Date.parse(e.airDate) : NaN;
      const upcoming = (m.nextAiringEpisode && n >= m.nextAiringEpisode.episode) || (m.status === 'NOT_YET_RELEASED') || (air && air > now + 86400000);
      return { n, title: e.title && !/^episode \d+$/i.test(e.title) ? e.title : `Episode ${n}`, thumb: e.thumbnail, air: e.airDate, filler: e.filler, recap: e.recap, upcoming };
    });
  }

  function epRowHTML(e) {
    const f = Store.epFraction(id, e.n);
    const done = f != null && f >= 0.9;
    const cur = Store.lastEpisode(id) === e.n;
    const when = e.upcoming && m.nextAiringEpisode?.episode === e.n ? `Airs in ${formatTime(m.nextAiringEpisode.timeUntilAiring)}`
      : e.air ? new Date(e.air).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    return `<button class="ep${done ? ' done' : ''}${cur ? ' cur' : ''}${e.upcoming ? ' soon' : ''}" ${e.upcoming ? 'disabled' : `data-play="${id}" data-ep="${e.n}"`}>
      <span class="ep-thumb">${e.thumb ? img(e.thumb, '') : `<b>${e.n}</b>`}${f != null && !done ? `<i class="ep-bar"><b style="width:${Math.round(f * 100)}%"></b></i>` : ''}${done ? `<span class="ep-done">${icon('check')}</span>` : ''}</span>
      <span class="ep-info"><span class="ep-n">Episode ${e.n}${e.filler ? '<em>Filler</em>' : ''}${e.recap ? '<em>Recap</em>' : ''}</span>
        <span class="ep-title">${esc(e.title)}</span><span class="ep-when">${esc(when)}</span></span>
    </button>`;
  }

  drawActions();
  drawPanel();
  if (tab !== 'episodes') loadEps().catch(() => {});
  Page.onWatchChange = () => { drawActions(); if (tab === 'episodes') drawPanel(); };
}

/* ---------------- TAB INK ---------------- */
function moveInk(scope) {
  scope.querySelectorAll('.tabs').forEach(t => {
    const on = t.querySelector('.tab.on'), ink = t.querySelector('.tab-ink');
    if (!on || !ink) return;
    ink.style.width = on.offsetWidth + 'px';
    ink.style.transform = `translateX(${on.offsetLeft}px)`;
  });
}

function renderNotFound() {
  beginPage(`<div class="wrap" style="padding-top:140px">${emptyHTML('explore_off', 'Page not found', 'That address doesn\'t match any page here.', '<a class="btn btn-accent" href="#/">Go home</a>')}</div>`);
}

export { Page, beginPage, renderHome, renderDiscover, renderBrowse, renderGenres, renderSchedule, renderLibrary, renderDetail, renderNotFound, moveInk };
