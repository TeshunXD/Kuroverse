import { AL } from './api.js';
import { GENRES, esc, getCurrentSeason, getTitle, getCover, getScore, getStudio, stripHtml, formatTime } from './anime-utils.js';
import { Store } from './store.js';
import { router } from './router.js';
import { icon, img, formatLabel, releasedEpisodes, cardHTML, rowHTML, skeletonRow, continueItems, continueCardHTML, emptyHTML, errorHTML, wlButtonHTML, timeAgo } from './components.js';
import { Player } from './player.js';
import { app, Page, beginPage, initRows } from './page-common.js';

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

export { renderHome };
