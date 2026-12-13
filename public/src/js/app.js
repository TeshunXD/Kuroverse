// App initialization and page renderers

const app = document.getElementById('app');
const hero = document.getElementById('hero');
let heroData = [];
let heroIdx = 0;
let heroTimer;

// ---- PAGES ----

async function renderHome() {
  hero.style.display = '';
  hero.innerHTML = `<div class="hero-bg skeleton" style="min-height:560px"></div>`;
  app.innerHTML = `<div class="container">
    ${sectionHTML('trending_up', 'Trending Now', skeletonCards(10))}
    ${sectionHTML('schedule', 'Airing Soon', '<div class="sched-grid">' + Array(6).fill('<div class="sched-item skeleton" style="height:74px"></div>').join('') + '</div>')}
    ${sectionHTML('star', 'Top Rated', skeletonCards(10))}
  </div>`;

  try {
    const [trending, airRes, topRated] = await Promise.all([
      Store.cached('trending', () => AL.trending(1, 20)),
      Store.cached('airing', () => AL.airing(1, 15)),
      Store.cached('topRated', () => AL.topRated(1, 20))
    ]);

    // Hero
    heroData = trending.media.slice(0, 5);
    heroIdx = 0;
    renderHero();
    startHeroTimer();

    // Airing schedule
    const airingItems = airRes.airingSchedules
      ?.filter(a => a.media && !a.media.isAdult)
      .slice(0, 8) || [];

    app.innerHTML = `<div class="container">
      ${sectionHTML('trending_up', 'Trending Now', cardGridHTML(trending.media.slice(0, 10)), '/trending')}
      ${airingItems.length ? sectionHTML('schedule', 'Airing Soon',
        `<div class="sched-grid">${airingItems.map(schedItemHTML).join('')}</div>`) : ''}
      ${sectionHTML('star', 'Top Rated', cardGridHTML(topRated.media.slice(0, 10)))}
    </div>`;
  } catch (err) {
    app.innerHTML = `<div class="container"><div class="empty-state" style="margin-top:80px">
      <span class="material-symbols-rounded">wifi_off</span>
      <h3>Couldn't load anime</h3>
      <p>${err.message}</p>
      <button class="btn btn-accent btn-sm" style="margin-top:16px" onclick="router.resolve()">Retry</button>
    </div></div>`;
  }
}

async function renderTrending() {
  hero.style.display = 'none';
  const genres = ['All','Action','Adventure','Comedy','Drama','Fantasy','Horror','Mecha','Music','Mystery','Psychological','Romance','Sci-Fi','Slice of Life','Sports','Supernatural','Thriller'];
  let currentGenre = 'All';
  let page = 1;
  let loading = false;

  app.innerHTML = `<div class="container" style="padding-top:84px">
    <div class="section">
      <div class="section-head"><h2><span class="material-symbols-rounded">trending_up</span> Trending Anime</h2></div>
      <div class="genre-bar" id="genreBar">${genres.map(g => `<button class="genre-pill ${g==='All'?'active':''}" data-genre="${g}">${g}</button>`).join('')}</div>
      <div id="trendGrid">${skeletonCards(20)}</div>
      <div id="loadMore" style="text-align:center;padding:32px 0"></div>
    </div>
  </div>`;

  async function loadTrending(genre, pg) {
    if (genre === 'All') return AL.trending(pg, 24);
    return AL.genre(genre, pg, 24);
  }

  async function refresh() {
    page = 1;
    document.getElementById('trendGrid').innerHTML = skeletonCards(20);
    try {
      const res = await loadTrending(currentGenre, 1);
      document.getElementById('trendGrid').innerHTML = cardGridHTML(res.media);
      if (res.pageInfo.hasNextPage) {
        document.getElementById('loadMore').innerHTML = `<button class="btn btn-glass" onclick="loadNext()">Load More</button>`;
      } else {
        document.getElementById('loadMore').innerHTML = '';
      }
    } catch (err) {
      document.getElementById('trendGrid').innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">error</span><h3>Error</h3><p>${err.message}</p></div>`;
    }
  }

  window.loadNext = async function() {
    if (loading) return;
    loading = true;
    page++;
    document.getElementById('loadMore').innerHTML = `<div class="skeleton" style="height:40px;width:120px;margin:0 auto"></div>`;
    try {
      const res = await loadTrending(currentGenre, page);
      document.getElementById('trendGrid').innerHTML += res.media.map(cardHTML).join('');
      document.getElementById('loadMore').innerHTML = res.pageInfo.hasNextPage ? `<button class="btn btn-glass" onclick="loadNext()">Load More</button>` : '';
    } catch {}
    loading = false;
  };

  document.getElementById('genreBar').addEventListener('click', e => {
    const btn = e.target.closest('.genre-pill');
    if (!btn) return;
    currentGenre = btn.dataset.genre;
    document.querySelectorAll('.genre-pill').forEach(b => b.classList.toggle('active', b.dataset.genre === currentGenre));
    refresh();
  });

  await refresh();
}

async function renderSeasonal() {
  hero.style.display = 'none';
  const year = new Date().getFullYear();
  const seasons = [
    { label: `Winter ${year}`, s: 'WINTER', y: year },
    { label: `Fall ${year - 1}`, s: 'FALL', y: year - 1 },
    { label: `Summer ${year - 1}`, s: 'SUMMER', y: year - 1 },
    { label: `Spring ${year - 1}`, s: 'SPRING', y: year - 1 },
  ];
  const current = getCurrentSeason();
  const cYear = current === 'WINTER' ? year : year;
  seasons.unshift({ label: `${current.charAt(0) + current.slice(1).toLowerCase()} ${cYear} (Current)`, s: current, y: cYear });
  // deduplicate
  const seen = new Set();
  const unique = seasons.filter(s => { const k = s.s+s.y; if (seen.has(k)) return false; seen.add(k); return true; });

  app.innerHTML = `<div class="container" style="padding-top:84px">
    <div id="seasonContent">${unique.map(s => sectionHTML('calendar_month', s.label, skeletonCards(8))).join('')}</div>
  </div>`;

  try {
    const results = await Promise.all(unique.map(s => Store.cached(`season-${s.s}-${s.y}`, () => AL.seasonal(s.s, s.y, 1, 12))));
    document.getElementById('seasonContent').innerHTML = results.map((res, i) => {
      if (!res.media.length) return '';
      return sectionHTML('calendar_month', unique[i].label, cardGridHTML(res.media));
    }).join('');
  } catch (err) {
    document.getElementById('seasonContent').innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">error</span><h3>Error</h3><p>${err.message}</p></div>`;
  }
}

async function renderWatchlist() {
  hero.style.display = 'none';
  const ids = Store.watchlist;

  app.innerHTML = `<div class="container" style="padding-top:84px">
    <div class="section">
      <div class="section-head"><h2><span class="material-symbols-rounded">bookmark</span> My Watchlist</h2></div>
      ${ids.length ? skeletonCards(ids.length) : `
        <div class="empty-state">
          <span class="material-symbols-rounded">bookmark_border</span>
          <h3>Your watchlist is empty</h3>
          <p>Browse anime and add them to your list</p>
          <button class="btn btn-accent btn-sm" style="margin-top:16px" onclick="router.go('/trending')">Browse Anime</button>
        </div>`}
    </div>
  </div>`;

  if (!ids.length) return;
  try {
    const media = await AL.getByIds(ids);
    const sorted = ids.map(id => media.find(m => m.id === id)).filter(Boolean);
    app.querySelector('.section').innerHTML = `
      <div class="section-head"><h2><span class="material-symbols-rounded">bookmark</span> My Watchlist (${sorted.length})</h2></div>
      ${cardGridHTML(sorted)}`;
  } catch (err) {
    app.querySelector('.section').innerHTML += `<div class="empty-state"><p>Error loading: ${err.message}</p></div>`;
  }
}

// ---- HERO ----
function renderHero() {
  if (!heroData.length) return;
  const m = heroData[heroIdx];
  hero.innerHTML = heroHTML(m) + `
    <div class="hero-nav">
      ${heroData.map((_, i) => `<button class="hero-dot ${i === heroIdx ? 'active' : ''}" onclick="setHeroIdx(${i})"></button>`).join('')}
    </div>`;
}

function setHeroIdx(i) { heroIdx = i; renderHero(); startHeroTimer(); }
function startHeroTimer() {
  clearInterval(heroTimer);
  heroTimer = setInterval(() => { heroIdx = (heroIdx + 1) % heroData.length; renderHero(); }, 7000);
}
window.setHeroIdx = setHeroIdx;

// ---- SEARCH ----
let searchTimer;
const searchInput = document.getElementById('searchInput');
const searchResults = document.getElementById('searchResults');

searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (q.length < 2) { searchResults.classList.remove('open'); return; }
  searchResults.innerHTML = '<div class="sr-loading">Searching...</div>';
  searchResults.classList.add('open');
  searchTimer = setTimeout(async () => {
    try {
      const res = await AL.search(q, 1, 8);
      if (!res.media.length) {
        searchResults.innerHTML = '<div class="sr-empty">No results found</div>';
        return;
      }
      searchResults.innerHTML = res.media.map(m => `
        <div class="sr-item" onclick="searchResults.classList.remove('open');searchInput.value='';openDetail(${m.id})">
          <img src="${getCover(m)}" alt="" loading="lazy">
          <div class="sr-item-info">
            <h4>${getTitle(m)}</h4>
            <p>${m.format || ''} · ${m.seasonYear || ''} ${getScore(m) ? '· ★ ' + getScore(m) : ''}</p>
          </div>
        </div>`).join('');
    } catch {
      searchResults.innerHTML = '<div class="sr-empty">Search failed</div>';
    }
  }, 350);
});

document.addEventListener('click', e => {
  if (!e.target.closest('.search-container')) searchResults.classList.remove('open');
});

// ---- NAV SCROLL ----
window.addEventListener('scroll', () => {
  document.getElementById('navbar').classList.toggle('scrolled', window.scrollY > 20);
}, { passive: true });

// ---- MOBILE MENU ----
document.getElementById('menuToggle').addEventListener('click', () => {
  document.getElementById('mobileNav').classList.toggle('open');
});
function closeMobile() { document.getElementById('mobileNav').classList.remove('open'); }
window.closeMobile = closeMobile;

// ---- RANDOM ----
document.getElementById('randomBtn').addEventListener('click', async () => {
  try {
    const id = await AL.random();
    openDetail(id);
  } catch { toast('Failed to load random anime'); }
});

// ---- MODALS ----
document.getElementById('detailModal').addEventListener('click', e => {
  if (e.target === e.currentTarget) closeDetail();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !Player.isOpen()) closeDetail();
});

// ---- ROUTES ----
router.on('/', () => renderHome());
router.on('/trending', () => renderTrending());
router.on('/seasonal', () => renderSeasonal());
router.on('/watchlist', () => renderWatchlist());

// ---- INIT ----
router.init();
updateWlBadge();
router.resolve();
