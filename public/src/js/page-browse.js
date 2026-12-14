import { AL } from './api.js';
import { GENRES, cap, esc } from './anime-utils.js';
import { Store } from './store.js';
import { router } from './router.js';
import { icon, formatLabel, statusLabel } from './components.js';
import { app, Page, beginPage, pageHead, infiniteGrid } from './page-common.js';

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

export { renderBrowse };
