// Page renderers. Each gets (params, query, tok); tok goes stale when the user navigates away.
const app = document.getElementById('app');
const Page = { onWatchChange: null, onShows: null, onPush: null, cleanup: [] };

function beginPage(html, cls = '') {
  Page.cleanup.forEach(fn => { try { fn(); } catch {} });
  Page.cleanup = [];
  Page.onWatchChange = null;
  Page.onShows = null;
  Page.onPush = null;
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

// A list of the user's own titles that grows as you scroll and loads what each part needs, so thousands of
// titles neither hold up the page nor use up AniList's request limit. `html` gets a title's media.
// Returns how many are shown.
function growingList(box, ids, html, tok, { cls = 'grid', start = 0, size = 100, skeleton = skeletonCard } = {}) {
  box.innerHTML = `<div class="${cls}"></div><div class="grid-foot"></div>`;
  const list = box.firstElementChild, foot = box.lastElementChild;
  let shown = 0, busy = false;
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { rootMargin: '900px 0px' });
  Page.cleanup.push(() => io.disconnect());

  function add(part, media) {
    const byId = new Map(media.map(m => [m.id, m]));
    if (!shown) list.innerHTML = '';
    list.insertAdjacentHTML('beforeend', part.map(id => (byId.has(id) ? html(byId.get(id)) : '')).join(''));
    shown += part.length;
    foot.innerHTML = '';
    io.disconnect();
    if (shown < ids.length) io.observe(foot);
  }

  async function more() {
    if (busy || shown >= ids.length) return;
    busy = true;
    const part = ids.slice(shown, shown + (shown ? size : Math.max(start, size)));
    // Nothing to wait for: draw at once, so a redraw doesn't flicker.
    if (Track.loaded(part)) { add(part, part.map(Track.known).filter(Boolean)); busy = false; return; }
    (shown ? foot : list).innerHTML = Array(Math.min(shown ? 6 : 12, part.length)).fill(skeleton()).join('');
    try {
      const media = await Track.media(part);
      if (router.live(tok) && list.isConnected) add(part, media);
    } catch (err) {
      if (!router.live(tok) || !list.isConnected) return;
      if (!shown) list.innerHTML = '';
      foot.innerHTML = `<button class="btn btn-line">${icon('refresh')}<span>AniList isn't responding. Load more</span></button>`;
      foot.firstElementChild.addEventListener('click', more);
    } finally { busy = false; }
  }
  more();
  return () => shown;
}

/* ---------------- HOME ---------------- */

async function renderHome(params, query, tok) {
  beginPage(`
    <section class="hero is-loading" aria-label="Featured"><div class="hero-deck">${Array(5).fill('<div class="deck-card skel"></div>').join('')}</div>
      <div class="hero-copy"><div class="skel" style="height:44px;width:min(520px,80%);margin:0 auto 14px"></div><div class="skel" style="height:14px;width:min(420px,70%);margin:0 auto"></div></div></section>
    <div class="wrap rows">${skeletonRow('Trending now')}${skeletonRow('Newly released')}</div>`, 'is-home');

  const continueIds = () => continueEntries().map(([id]) => Number(id)).slice(0, 30);
  const progressIds = continueIds();

  let home, personal = null;
  try {
    [home, personal] = await Promise.all([
      Store.cached('home', () => AL.home()),
      progressIds.length ? Store.cached(`personal:${progressIds.join(',')}`, () => AL.personal(progressIds)).catch(() => null) : null
    ]);
  } catch (err) {
    if (router.live(tok)) beginPage(`<div class="wrap">${errorHTML(err)}</div>`);
    return;
  }
  if (!router.live(tok)) return;

  const byId = {};
  (personal?.list || []).forEach(m => { byId[m.id] = m; });
  const rows = [];
  rows.push(`<div id="cwSlot"></div><div id="newSlot"></div><div id="pushSlot"></div>`);
  if (home.recent.length) rows.push(rowHTML({ title: 'Newly released', sub: 'Episodes that aired this week', more: '#/schedule', items: home.recent.map(a => cardHTML(a.media, { epBadge: a.episode, note: timeAgo(a.airingAt * 1000) })).join('') }));
  rows.push(`<div id="pickSlot"></div>`);
  rows.push(rowHTML({ title: 'Trending now', more: '#/discover/trending', items: home.trending.map(m => cardHTML(m)).join('') }));
  if (home.season.length) rows.push(rowHTML({ title: `This season`, sub: esc(home.labels.season), more: `#/browse?season=${getCurrentSeason()}&year=${new Date().getFullYear()}`, items: home.season.map(m => cardHTML(m)).join('') }));
  rows.push(`<div id="likeSlot0"></div>`);
  if (home.top.length) rows.push(rowHTML({ title: `Top rated of ${home.labels.year}`, more: `#/browse?year=${home.labels.year}&sort=SCORE_DESC`, items: home.top.map(m => cardHTML(m)).join('') }));
  rows.push(`<div id="likeSlot1"></div>`);
  if (home.next.length) rows.push(rowHTML({ title: 'Next season', sub: esc(home.labels.next), more: '#/discover/upcoming', items: home.next.map(m => cardHTML(m)).join('') }));
  rows.push(rowHTML({ title: 'All-time popular', more: '#/discover/popular', items: home.popular.map(m => cardHTML(m)).join('') }));
  rows.push(`<section class="row"><header class="row-head"><div><h2>Genres</h2></div><a class="row-more" href="#/genres">View all</a></header>
    <div class="genre-strip">${GENRES.map(g => `<a class="chip" href="#/browse?genres=${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}</div></section>`);

  // Stats counter section
  const statsHTML = `<section class="stats-counter" aria-label="Site stats">
    <div class="stat-item"><span class="stat-num" data-count="1000">0</span><span class="stat-label">Anime Series</span></div>
    <div class="stat-item"><span class="stat-num" data-count-text="Free">Free</span><span class="stat-label">Zero Paywalls</span></div>
    <div class="stat-item"><span class="stat-num" data-count-text="1080p">1080p</span><span class="stat-label">Max Quality</span></div>
    <div class="stat-item"><span class="stat-num" data-count-text="24/7">24/7</span><span class="stat-label">Always Available</span></div>
  </section>`;

  // Trending marquee from actual data
  const marqueeItems = home.trending.slice(0, 12).map(m => {
    const en = getTitle(m);
    const jp = m.title?.romaji && m.title.romaji !== en ? m.title.romaji : '';
    return jp ? `${esc(en)} <span class="dot">\u00b7</span> ${esc(jp)}` : esc(en);
  }).join('</span><span>');
  const marqueeHTML = `<div class="marquee-wrap" aria-hidden="true"><div class="marquee-track"><span>${marqueeItems}</span><span>${marqueeItems}</span></div></div>`;

  // Feature showcase section
  const featuresHTML = `<section class="features-section wrap" aria-label="Features">
    <h2>What you get</h2>
    <p>Everything built in, nothing held back.</p>
    <div class="features-grid">
      <div class="feature-card">${icon('group')}<h3>Watch Together</h3><p>Sync viewing with friends in real time</p></div>
      <div class="feature-card">${icon('devices')}<h3>Cross-Device Sync</h3><p>Pick up where you left off on any device</p></div>
      <div class="feature-card">${icon('subtitles')}<h3>Multi-Language Subs</h3><p>Automatic subtitle language detection</p></div>
      <div class="feature-card">${icon('sync')}<h3>AniList Integration</h3><p>Sync your anime list and progress</p></div>
      <div class="feature-card">${icon('notifications_active')}<h3>Episode Alerts</h3><p>Get notified when new episodes drop</p></div>
      <div class="feature-card">${icon('auto_awesome')}<h3>Smart Recommendations</h3><p>Personalized picks based on your taste</p></div>
    </div>
  </section>`;

  beginPage(`${heroHTML(home.trending.slice(0, 8))}${statsHTML}${marqueeHTML}<div class="wrap rows">${rows.join('')}</div>${featuresHTML}`, 'is-home');
  initHero(home.trending.slice(0, 8), tok);
  initRows(app);
  initStatsCounter();

  // Skip the redraw when nothing changed, so images and scroll position stay put.
  const fill = (slotId, html) => {
    const slot = document.getElementById(slotId);
    if (!slot || slot._html === html) return;
    slot._html = html;
    slot.innerHTML = html;
    initRows(slot);
  };
  const drawContinue = () => {
    const items = continueItems(byId).slice(0, 12);
    fill('cwSlot', items.length ? rowHTML({ title: 'Continue watching', more: '#/library/continue', items: items.map(continueCardHTML).join('') }) : '');
  };
  // Filled from airing data as it arrives, so the page never waits for it.
  const drawNew = () => {
    const list = Track.news().slice(0, 30);
    fill('newSlot', list.length ? rowHTML({ title: 'New episodes', sub: 'Released episodes you haven\'t watched yet', more: '#/library/watchlist?sort=new', items: list.map(newCardHTML).join('') }) : '');
  };
  // Suggestions come last: they're worked out once everything above has loaded, and their rows appear when
  // they're ready. If that fails, Home simply doesn't have them.
  const drawRecs = plan => {
    const picks = plan ? Recs.home(plan) : [], like = plan ? Recs.rows(plan) : [];
    fill('pickSlot', picks.length >= 6 ? rowHTML({ title: 'Picked for you', more: '#/for-you', items: picks.map(p => cardHTML(p.m, { why: p.why })).join('') }) : '');
    [0, 1].forEach(i => fill(`likeSlot${i}`, like[i] ? rowHTML({
      title: like[i].title, sub: 'What people who liked it recommend', more: picks.length >= 6 ? `#/anime/${like[i].id}?tab=more` : '#/for-you', items: like[i].items.map(m => cardHTML(m)).join('')
    }) : ''));
  };
  const loadRecs = async () => {
    const plan = await Recs.get({ background: true });
    if (router.live(tok)) drawRecs(plan);
  };
  // Offered once, to someone it's useful for. It can be turned on in the profile drawer at any time.
  const drawAsk = async () => { const yes = await Push.mayAsk(); if (router.live(tok)) fill('pushSlot', yes ? pushAskHTML : ''); };
  drawContinue();
  drawNew();
  drawAsk();
  if (Recs.current()) drawRecs(Recs.current());
  else if (Recs.hasTaste()) fill('pickSlot', skeletonRow('Picked for you'));
  loadRecs();
  Page.onShows = () => { drawContinue(); drawNew(); drawAsk(); loadRecs(); };
  Page.onPush = drawAsk;
  Page.onWatchChange = () => {
    // New titles need fresh media; the rest redraw from what we have.
    if (continueIds().some(id => !byId[id])) router.resolve(); else drawContinue();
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

// Animate stat numbers when they scroll into view.
function initStatsCounter() {
  const nums = app.querySelectorAll('.stat-num[data-count]');
  if (!nums.length) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      const el = e.target, target = Number(el.dataset.count);
      if (reduce) { el.textContent = target.toLocaleString() + '+'; return; }
      const dur = 2000, start = performance.now();
      (function tick(now) {
        const t = Math.min((now - start) / dur, 1);
        const ease = 1 - Math.pow(1 - t, 3);
        el.textContent = Math.floor(ease * target).toLocaleString() + (t >= 1 ? '+' : '');
        if (t < 1) requestAnimationFrame(tick);
      })(start);
    });
  }, { threshold: 0.3 });
  nums.forEach(n => io.observe(n));
  Page.cleanup.push(() => io.disconnect());
}

/* ---------------- FOR YOU ---------------- */

async function renderForYou({ tab = '' }, query, tok) {
  const hidden = () => Object.entries(Store.notInterested).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  if (tab && tab !== 'hidden') { renderNotFound(); return; }
  beginPage(`<div class="wrap">
    ${pageHead('For you', 'Based on what you finish, keep watching and drop. Worked out in this browser.')}
    ${tabsHTML([['', 'Suggestions'], ['hidden', 'Not interested']], tab, k => `#/for-you${k ? '/' + k : ''}`)}
    <div id="recBox">${tab ? '' : skeletonGrid(12)}</div></div>`);
  moveInk(app);
  const box = app.querySelector('#recBox');

  if (tab) {
    let shown = '';
    const draw = () => {
      const list = hidden(), now = list.map(x => x[0]).join();
      if (now === shown && box.innerHTML) return; // nothing changed here; keep the focus where it is
      shown = now;
      box.innerHTML = list.length ? `<div class="lib-bar"><span>${list.length} ${list.length === 1 ? 'title' : 'titles'} you won't be shown again. This list stays on this device.</span></div>
        <div class="hist">${list.map(([id, x]) => { const t = x.t || `Title ${id}`; return `<div class="hist-row">
          <div class="hist-info"><a href="#/anime/${Number(id)}" class="hist-title">${esc(t)}</a>${x.at ? `<span class="muted">Turned down ${timeAgo(x.at)}</span>` : ''}</div>
          <button class="btn btn-line sm" data-reclift="${Number(id)}" aria-label="Suggest ${esc(t)} again">${icon('undo')}<span>Suggest again</span></button></div>`; }).join('')}</div>`
        : emptyHTML('visibility_off', 'Nothing here', 'Titles you mark as not interested are listed here, so you can change your mind.', '<a class="btn btn-line" href="#/for-you">See suggestions</a>');
    };
    draw();
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-reclift]');
      if (!b) return;
      const i = [...box.querySelectorAll('[data-reclift]')].indexOf(b);
      Store.clearNotInterested(b.dataset.reclift);
      Recs.allow(b.dataset.reclift);
      toast('It can be suggested again');
      draw();
      const left = box.querySelectorAll('[data-reclift]');
      (left[Math.min(i, left.length - 1)] || box.querySelector('.btn'))?.focus();
    });
    Page.onShows = draw;
    return;
  }

  let plan;
  try { plan = await Recs.get(); }
  catch (err) { if (router.live(tok)) box.innerHTML = errorHTML(err); return; }
  if (!router.live(tok)) return;
  const all = Recs.live(plan), own = all.filter(p => !p.popular), popular = all.filter(p => p.popular);
  const grid = list => `<div class="grid">${list.map(p => recHTML(p)).join('')}</div>`;
  box.innerHTML = !all.length ? emptyHTML('done_all', 'Nothing new to suggest', 'Everything that matches your taste is already in your shows, or marked as not interested.', '<a class="btn btn-line" href="#/browse">Browse everything</a>')
    : own.length ? grid(own) + (popular.length ? `<section class="row rec-more"><header class="row-head"><div><h2>Popular places to start</h2><p class="row-sub">Suggestions get better as you finish more shows</p></div></header>${grid(popular)}</section>` : '')
    : `<div class="rec-new"><p>There isn't enough to go on yet. Finish a show, or bring your list from another site, and suggestions for you appear here. Until then, these are popular places to start.</p>${importButton}</div>${grid(popular)}`;

  // Cards stay where they are after a click, so nothing moves and it can be undone on the spot.
  const redraw = (rec, focus) => {
    const x = all.find(p => p.m.id === Number(rec.dataset.rec));
    rec.outerHTML = recHTML(x, rec.getBoundingClientRect().height);
    if (focus) box.querySelector(`[data-rec="${x.m.id}"] ${focus}`)?.focus({ preventScroll: true });
  };
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-recplan], [data-recoff], [data-recundo]');
    if (!b) return;
    const rec = b.closest('.rec'), id = Number(rec.dataset.rec), title = rec.dataset.title;
    if (b.dataset.recplan !== undefined) {
      toast(Store.toggleShow(id) ? 'Added to Planned' : 'Removed from My shows');
      b.outerHTML = recPlanHTML(id, title);
      rec.querySelector('[data-recplan]').focus({ preventScroll: true });
    }
    else if (b.dataset.recoff !== undefined) { Store.setNotInterested(id, title); redraw(rec, '[data-recundo]'); }
    else { Store.clearNotInterested(id); redraw(rec, '[data-recoff]'); }
  });
  // Another tab or device changed something: only the cards it touched are redrawn.
  Page.onShows = () => box.querySelectorAll('.rec').forEach(rec => {
    const id = Number(rec.dataset.rec), on = rec.querySelector('[data-recplan]'), had = rec.contains(document.activeElement);
    if (!on !== !!Store.notInterested[id] || (on && on.getAttribute('aria-pressed') !== String(!!Store.status(id)))) redraw(rec, had ? 'button' : '');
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
  const isMine = id => { const s = Store.status(id); return !!s && s !== 'dropped'; };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const href = (d, m = mine) => `#/schedule?day=${key(d)}${m ? '&mine=1' : ''}`;

  beginPage(`<div class="wrap narrow">
    ${pageHead('Airing schedule', `Times are shown in your time zone${tz ? ` (${esc(tz.replace(/_/g, ' '))})` : ''}.`,
      `<a class="chip${mine ? ' is-on' : ''}" href="${href(sel, !mine)}" aria-pressed="${mine}">${icon(mine ? 'check' : 'bookmark')}My schedule</a>`)}
    ${mine ? '<div id="nextUp"></div>' : ''}
    <nav class="day-pills" aria-label="Day">${days.map(d => {
      const isToday = key(d) === key(today);
      return `<a class="day${key(d) === key(sel) ? ' on' : ''}" href="${href(d)}" data-day="${key(d)}" ${key(d) === key(sel) ? 'aria-current="date"' : ''}>
        <span>${isToday ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short' })}</span><b>${d.getDate()}</b></a>`;
    }).join('')}</nav>
    <div id="tl" class="timeline">${Array(6).fill('<div class="tl-row"><div class="tl-time skel" style="height:14px;width:44px"></div><div class="tl-card skel" style="height:84px"></div></div>').join('')}</div>
  </div>`);
  app.querySelector('.day.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });

  // Countdowns tick once a second and stop when the page changes.
  const tick = () => app.querySelectorAll('[data-until]').forEach(el => {
    const left = Number(el.dataset.until) - Date.now() / 1000;
    const text = left > 0 ? `${el.dataset.pre || ''}${countdown(left)}` : 'Airing now';
    if (el.textContent !== text) el.textContent = text;
  });
  const timer = setInterval(tick, 1000);
  Page.cleanup.push(() => clearInterval(timer));

  if (mine) {
    const drawNext = () => {
      const box = document.getElementById('nextUp');
      if (!box) return;
      const list = Track.upcoming();
      app.querySelectorAll('[data-day]').forEach(a => a.classList.toggle('has-mine', list.some(m => key(new Date(m.nextAiringEpisode.airingAt * 1000)) === a.dataset.day)));
      box.innerHTML = list.length ? nextUpHTML(list) : '';
      tick();
    };
    drawNext();
    Page.onShows = drawNext;
  }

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
  if (mine) list = list.filter(a => isMine(a.media.id));
  const tl = app.querySelector('#tl');
  if (!list.length) {
    tl.innerHTML = emptyHTML('event_busy', mine ? 'None of your shows air this day' : 'Nothing airs this day',
      !mine ? '' : Object.keys(Store.statuses).length ? 'Pick another day, or turn off My schedule to see everything.' : 'Add shows from their page and they\'ll appear here.');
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
    const status = isMine(m.id) ? Store.status(m.id) : null;
    return `${marker}<div class="tl-row${aired ? ' aired' : ''}">
      <time class="tl-time" datetime="${new Date(a.airingAt * 1000).toISOString()}">${t}</time>
      <div class="tl-card${status ? ' mine' : ''}">
        <a class="tl-cover" href="#/anime/${m.id}">${img(m.coverImage?.large, '')}</a>
        <div class="tl-info">
          <a class="tl-title" href="#/anime/${m.id}">${esc(getTitle(m))}</a>
          <div class="tl-meta"><span>Episode ${a.episode}${m.episodes ? ` of ${m.episodes}` : ''}</span><span>${formatLabel(m.format)}</span>${status ? `<span class="tl-mine">${icon(STATUS_INFO[status][1])}${STATUS_INFO[status][0]}</span>` : ''}</div>
        </div>
        <div class="tl-act">${aired
          ? `<button class="btn btn-line sm" data-play="${m.id}" data-ep="${a.episode}">${icon('play_arrow')}<span>Watch</span></button>`
          : `<span class="tl-in" data-until="${a.airingAt}" data-pre="in ">in ${countdown(a.airingAt - now)}</span>`}</div>
      </div></div>`;
  }).join('');
  if (!mine) document.getElementById('tlNow')?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

// My schedule: the next episode to air, counting down, then the rest in order.
function nextUpHTML(list) {
  const when = m => new Date(m.nextAiringEpisode.airingAt * 1000).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const [first, ...rest] = list;
  return `
    <section class="next-up" aria-label="Next episode">
      <a class="nu-cover" href="#/anime/${first.id}" tabindex="-1" aria-hidden="true">${img(first.coverImage?.large, '')}</a>
      <div class="nu-info">
        <h2>Next up</h2>
        <a class="nu-title" href="#/anime/${first.id}">${esc(getTitle(first))}</a>
        <span class="muted">Episode ${first.nextAiringEpisode.episode}, ${esc(when(first))}</span>
      </div>
      <time class="nu-count" role="timer" data-until="${first.nextAiringEpisode.airingAt}"></time>
    </section>
    ${rest.length ? `<ul class="nu-list">${rest.slice(0, 5).map(m => `<li><a href="#/anime/${m.id}">${esc(getTitle(m))}</a><span class="muted">EP ${m.nextAiringEpisode.episode}, ${esc(when(m))}</span><span class="nu-in" data-until="${m.nextAiringEpisode.airingAt}"></span></li>`).join('')}</ul>` : ''}`;
}

/* ---------------- LIBRARY ---------------- */

const importButton = `<button class="btn btn-line" onclick="openImport()">${icon('playlist_add')}<span>Import a list</span></button>`;

async function renderLibrary({ tab }, query, tok) {
  const TABS = [['continue', 'Continue watching'], ['watchlist', 'My shows'], ['history', 'History']];
  if (!TABS.some(([k]) => k === tab)) tab = 'continue';
  beginPage(`<div class="wrap">${pageHead('Library', Account.isOn() || Account.status().work ? 'Saved to your account.' : Sync.isOn() ? 'Synced between your devices.' : 'Saved in this browser.')}
    ${wantsAccount() ? acctAskHTML() : ''}
    ${tabsHTML(TABS, tab, k => `#/library/${k}`)}<div id="lib">${tab === 'history' ? '' : skeletonGrid(12)}</div></div>`);
  moveInk(app);
  const box = app.querySelector('#lib');
  if (Account.status().work && !Object.keys(Store.statuses).length) { box.innerHTML = restoringHTML(); return; }

  try {
    if (tab === 'continue') {
      if (!Object.keys(Store.progress).length) { box.innerHTML = emptyHTML('play_circle', 'Nothing in progress', 'Episodes you start show up here so you can pick up where you left off.', `<a class="btn btn-accent" href="#/discover/trending">Find something to watch</a>${importButton}`); return; }
      const list = await Track.media(continueEntries().map(([id]) => Number(id)));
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
      const mine = () => Object.entries(Store.statuses).filter(([id]) => Store.status(id)).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).map(([id]) => Number(id));
      const none = () => { box.innerHTML = emptyHTML('bookmark_add', 'No shows yet', 'Add shows from their page, or start watching one, and they\'ll be here. You can also bring your list from AniList or MyAnimeList.', `<a class="btn btn-accent" href="#/browse">Browse anime</a>${importButton}`); };
      if (!mine().length) { none(); return; }
      const sort = query.sort || 'added';
      const only = STATUSES_ORDER.includes(query.status) ? query.status : '';
      const link = (st, so) => { const q = new URLSearchParams({ ...(st && { status: st }), ...(so !== 'added' && { sort: so }) }).toString(); return `/library/watchlist${q ? '?' + q : ''}`; };
      const unseen = m => Store.unseen(m.id, releasedEpisodes(m)).count;
      const wanted = () => mine().filter(id => !only || Store.status(id) === only);
      const byMedia = {
        title: (a, b) => getTitle(a).localeCompare(getTitle(b)), score: (a, b) => (b.averageScore || 0) - (a.averageScore || 0),
        airing: (a, b) => (a.nextAiringEpisode?.airingAt || Infinity) - (b.nextAiringEpisode?.airingAt || Infinity)
      }[sort];

      // These orders need to know every title first. The others load as you scroll.
      let partial = false;
      if (byMedia || sort === 'new') {
        const ids = byMedia ? wanted() : wanted().filter(id => ['watching', 'planned'].includes(Store.status(id)));
        for (let i = 0; i < ids.length && !partial; i += 200) {
          if (i) box.querySelector('.lib-load').textContent = `Loading ${i.toLocaleString()} of ${ids.length.toLocaleString()} titles to sort them…`;
          else if (ids.length > 200) box.insertAdjacentHTML('afterbegin', '<p class="muted lib-load" role="status">Loading titles to sort them…</p>');
          try { await Track.media(ids.slice(i, i + 200)); } catch (err) { if (!i) throw err; partial = true; }
          if (!router.live(tok)) return;
        }
      } else await Track.media(wanted().slice(0, 100)); // loading can also turn a status Completed, before they're counted
      if (!router.live(tok)) return;

      let shown = null;
      const draw = () => {
        const all = mine();
        if (!all.length) { none(); return; }
        const counts = {};
        all.forEach(id => { const s = Store.status(id); counts[s] = (counts[s] || 0) + 1; });
        const fresh = new Map(Track.news().map(n => [n.m.id, n.count]));
        let ids = wanted();
        if (sort === 'new') ids = [...[...fresh.keys()].filter(id => !only || Store.status(id) === only), ...ids.filter(id => !fresh.has(id))];
        if (byMedia) {
          const known = ids.map(id => Track.known(id)).filter(Boolean).sort(byMedia), have = new Set(known.map(m => m.id));
          ids = [...known.map(m => m.id), ...ids.filter(id => !have.has(id))];
        }
        const note = m => {
          const s = Store.status(m.id), n = s === 'completed' || fresh.has(m.id) ? 0 : unseen(m);
          return [only || !s ? '' : STATUS_INFO[s][0], n ? `${n} unseen` : ''].filter(Boolean).join(', ');
        };
        box.innerHTML = `<nav class="lib-filter" aria-label="Filter by status">
            ${[['', 'All', all.length], ...STATUSES_ORDER.map(s => [s, STATUS_INFO[s][0], counts[s] || 0])].map(([s, l, n]) => `<a class="chip${s === only ? ' is-on' : ''}" href="#${link(s, sort)}" ${s === only ? 'aria-current="true"' : ''}>${l}<b>${n}</b></a>`).join('')}</nav>
          <div class="lib-bar"><span>${ids.length} ${ids.length === 1 ? 'title' : 'titles'}</span>
          <label class="field inline"><span>Sort</span><select id="wlSort">${[['added', 'Latest change'], ['new', 'New episodes'], ['title', 'Title A–Z'], ['score', 'Highest score'], ['airing', 'Airing next']].map(([v, l]) => `<option value="${v}"${v === sort ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
          ${partial ? '<p class="backup-warn lib-load">AniList stopped responding, so only some titles are sorted. Reload in a minute to sort the rest.</p>' : ''}
          <div id="libList">${ids.length ? '' : emptyHTML(STATUS_INFO[only][1], `Nothing marked ${STATUS_INFO[only][0]}`, 'Set a status from any show\'s page.')}</div>`;
        box.querySelector('#wlSort').addEventListener('change', e => router.go(link(only, e.target.value)));
        // A redraw shows as much as before, so the scroll position holds.
        if (ids.length) shown = growingList(box.querySelector('#libList'), ids, m => cardHTML(m, { newCount: fresh.get(m.id), note: note(m) }), tok, { start: shown?.() });
      };
      draw();
      Page.onWatchChange = draw;
    } else {
      const entries = Object.entries(Store.progress).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
      if (!entries.length) { box.innerHTML = emptyHTML('history', 'No watch history', Sync.isOn() ? 'Episodes you watch on any of your synced devices are recorded here.' : 'Episodes you watch are recorded here, on this device only.'); return; }
      box.innerHTML = `<div class="lib-bar"><span>${entries.length} ${entries.length === 1 ? 'title' : 'titles'}</span><button class="btn btn-ghost sm" id="clearHist">${icon('delete')}<span>Clear history</span></button></div><div id="hist"></div>`;
      box.querySelector('#clearHist').addEventListener('click', () => {
        if (!confirm(clearHistoryText())) return;
        Store.clearProgress();
        toast('Watch history cleared');
        router.resolve();
      });
      const hist = box.querySelector('#hist');
      growingList(hist, entries.map(([id]) => Number(id)), m => {
        const id = m.id, e = Store.progress[id];
        if (!e) return '';
        const done = Store.seenCount(id);
        return `<div class="hist-row">
          <a class="hist-cover" href="#/anime/${m.id}">${img(m.coverImage?.large, '')}</a>
          <div class="hist-info"><a href="#/anime/${m.id}" class="hist-title">${esc(getTitle(m))}</a>
            <span>Episode ${e.ep}${e.at ? `, watched ${timeAgo(e.at)}` : ''}</span>
            <span class="muted">${m.episodes ? `${done} of ${m.episodes} episodes finished` : `${done} ${done === 1 ? 'episode' : 'episodes'} finished`}</span></div>
          <button class="btn btn-line sm" data-play="${m.id}" data-ep="${e.ep}">${icon('play_arrow')}<span>Resume</span></button>
          <button class="icon-btn" data-forget="${m.id}" aria-label="Remove ${esc(getTitle(m))} from history">${icon('delete')}</button>
        </div>`;
      }, tok, { cls: 'hist', skeleton: () => '<div class="hist-row skel" style="height:76px"></div>' });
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
  if (m) {
    if (!m.nextAiringEpisode && !m.lastAired) m.lastAired = Track.known(id)?.lastAired;
    if (Store.status(id)) Store.resolveStatus(id, m);
  }
  if (!m) { beginPage(`<div class="wrap" style="padding-top:120px">${emptyHTML('search_off', 'Anime not found', 'This link may be wrong or the entry was removed from AniList.', '<a class="btn btn-line" href="#/">Go home</a>')}</div>`); return; }

  const title = getTitle(m);
  document.title = `${title} | Kuroverse`;
  const alt = [m.title.romaji, m.title.native].filter(t => t && t !== title);
  const score = getScore(m);
  const released = releasedEpisodes(m);
  const recs = (m.recommendations?.nodes || []).map(n => n.mediaRecommendation).filter(x => x && !x.isAdult);
  const related = (m.relations?.edges || []).filter(e => e.node.type === 'ANIME');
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
      if (f < FINISHED_AT) { playEp = e.ep; label = `Continue EP ${e.ep}`; }
      else if (!released || e.ep + 1 <= released) { playEp = e.ep + 1; label = `Watch EP ${e.ep + 1}`; }
      else { playEp = 1; label = 'Watch again'; }
    }
    app.querySelector('#dActions').innerHTML = `
      ${released > 0 || m.status === 'FINISHED' ? `<button class="btn btn-accent lg" onclick="launchPlayer(${id}, ${playEp})">${icon('play_arrow')}<span>${label}</span></button>`
        : `<button class="btn btn-line lg" disabled>${icon('schedule')}<span>Not aired yet</span></button>`}
      ${statusControlHTML(id)}`;
  }

  app.querySelector('#dActions').addEventListener('click', e => {
    const b = e.target.closest('[data-status]');
    if (b) openStatusMenu(b, id);
  });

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
    // Kuroto labels every track English. Where a label repeats, go by the language in the file's name instead.
    sub.forEach(([, v]) => Object.values(v).forEach(src => {
      const subs = Kuroto.decode(src)?.subs || [];
      for (const s of subs) {
        const shared = subs.filter(x => x.label === s.label).length > 1;
        const name = shared ? Subs.NAMES[Subs.file(Kuroto.abs(s.url || '')).lang] : s.label;
        if (name) subLangs.add(String(name));
      }
    }));
    box.innerHTML = `<h2 class="h-sm">Audio and subtitles</h2>
      ${cats.length ? `<div class="src-pills">
        ${sub.length ? `<span class="chip">${icon('subtitles')}Japanese audio, subtitled</span>` : ''}
        ${dub.length ? `<span class="chip">${icon('record_voice_over')}English dub</span>` : ''}
      </div>
      ${subLangs.size ? `<p class="muted">Subtitle tracks on direct streams: ${[...subLangs].map(esc).join(', ')}</p>` : ''}
      <p class="muted small">Based on the sources found for episode 1.</p>` : `<p class="muted">No sources found for episode 1 right now.</p>`}`;
  }

  let redrawEps = null; // redraws the visible episodes in place, keeping the range, search and scroll

  async function drawEpisodes(panel) {
    redrawEps = null;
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
    const rbox = panel.querySelector('#epRanges');
    rbox.innerHTML = ranges > 1 ? Array.from({ length: ranges }, (_, i) => `<button class="chip${i === range ? ' is-on' : ''}" data-r="${i}">${i * 100 + 1}–${Math.min(list.length, (i + 1) * 100)}</button>`).join('') : '';
    rbox.onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; range = +b.dataset.r; rbox.querySelectorAll('.chip').forEach(c => c.classList.toggle('is-on', c === b)); draw(); };
    const find = panel.querySelector('#epFind');
    find.oninput = () => draw();
    function draw() {
      const q = find.value.trim().toLowerCase();
      const shown = q ? list.filter(e => String(e.n) === q || String(e.n).startsWith(q) || e.title.toLowerCase().includes(q)).slice(0, 200) : list.slice(range * 100, range * 100 + 100);
      rbox.hidden = !!q;
      const seen = Math.min(list.length, Store.seenCount(id));
      panel.querySelector('#epCount').textContent = `${list.length} episodes${seen ? `, ${seen} watched` : ''}`;
      panel.querySelector('#eps').innerHTML = shown.length ? shown.map(epRowHTML).join('') : emptyHTML('search_off', 'No episode matches', '');
    }
    panel.querySelector('#eps').onclick = e => {
      const b = e.target.closest('[data-mark]');
      if (b) openMarkMenu(b, Number(b.dataset.mark));
    };
    redrawEps = draw;
    draw();
  }

  function openMarkMenu(btn, n) {
    const seen = Store.isSeen(id, n);
    let before = 0;
    for (let i = 1; i < n; i++) if (Store.isSeen(id, i)) before++;
    const run = n > 1 ? `Mark episodes 1 to ${n} as` : '';
    Menu.open(btn, `Episode ${n}`, [
      seen ? { v: 'off', label: 'Mark as unwatched', icon: 'remove_done' } : { v: 'on', label: 'Mark as watched', icon: 'check' },
      run && !(seen && before === n - 1) ? { v: 'allOn', label: `${run} watched`, icon: 'done_all' } : null,
      run && before ? { v: 'allOff', label: `${run} unwatched`, icon: 'remove_done' } : null
    ].filter(Boolean), v => {
      if (v === 'allOff' && !confirm(`Mark episodes 1 to ${n} as unwatched? Your place in them will be lost.`)) return;
      Store.markEpisodes(id, v.startsWith('all') ? 1 : n, n, v === 'on' || v === 'allOn');
      drawActions();
      redrawEps?.();
      app.querySelector(`[data-mark="${n}"]`)?.focus({ preventScroll: true });
      toast(`${v.startsWith('all') ? `Episodes 1 to ${n}` : `Episode ${n}`} marked ${v === 'on' || v === 'allOn' ? 'watched' : 'unwatched'}`);
    });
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
    const done = Store.isSeen(id, e.n);
    const cur = Store.lastEpisode(id) === e.n;
    const when = e.upcoming && m.nextAiringEpisode?.episode === e.n ? `Airs in ${formatTime(m.nextAiringEpisode.timeUntilAiring)}`
      : e.air ? new Date(e.air).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    return `<div class="ep-row"><button class="ep${done ? ' done' : ''}${cur ? ' cur' : ''}${e.upcoming ? ' soon' : ''}" ${e.upcoming ? 'disabled' : `data-play="${id}" data-ep="${e.n}"`}>
      <span class="ep-thumb">${e.thumb ? img(e.thumb, '') : `<b>${e.n}</b>`}${f != null && !done ? `<i class="ep-bar"><b style="width:${Math.round(f * 100)}%"></b></i>` : ''}${done ? `<span class="ep-done">${icon('check')}</span>` : ''}</span>
      <span class="ep-info"><span class="ep-n">Episode ${e.n}${e.filler ? '<em>Filler</em>' : ''}${e.recap ? '<em>Recap</em>' : ''}</span>
        <span class="ep-title">${esc(e.title)}</span><span class="ep-when">${esc(when)}</span></span>
    </button>${e.upcoming ? '' : `<button class="icon-btn sm ep-more" data-mark="${e.n}" aria-haspopup="menu" aria-expanded="false" aria-label="Episode ${e.n}, ${done ? 'watched' : 'not watched'}. Change" title="Mark watched or unwatched">${icon('more_vert')}</button>`}</div>`;
  }

  drawActions();
  drawPanel();
  if (tab !== 'episodes') loadEps().catch(() => {});
  Page.onWatchChange = () => { drawActions(); if (tab === 'episodes') drawPanel(); };
  Page.onShows = () => {
    const had = document.activeElement?.closest?.('#dActions');
    drawActions();
    if (had) app.querySelector('#dActions [data-status]')?.focus({ preventScroll: true });
  };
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
