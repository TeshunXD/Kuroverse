import { AL } from './api.js';
import { Kuroto } from './provider.js';
import { cap, esc, getTitle, getCover, getScore, stripHtml, formatTime } from './anime-utils.js';
import { Store } from './store.js';
import { router } from './router.js';
import { icon, img, fmtCount, formatLabel, statusLabel, releasedEpisodes, cardHTML, gridHTML, rowHTML, emptyHTML, errorHTML, wlButtonHTML } from './components.js';
import { app, Page, beginPage, tabsHTML, initRows, moveInk } from './page-common.js';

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

  let eps = null, epsPromise = null, panelVersion = 0;
  const loadEps = () => epsPromise || (epsPromise = Store.cached(`eps-${id}`, () => Kuroto.episodes(id), 30 * 60 * 1000)
    .then(r => { eps = r; return r; })
    .finally(() => { epsPromise = null; }));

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
    const version = ++panelVersion;
    const panel = app.querySelector('#dPanel');
    panel.classList.remove('enter'); void panel.offsetWidth; panel.classList.add('enter');
    if (tab === 'overview') drawOverview(panel);
    else if (tab === 'episodes') drawEpisodes(panel, version).catch(err => {
      if (panel.isConnected && version === panelVersion) panel.innerHTML = errorHTML(err);
    });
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
    if (data.version === 1 && Array.isArray(data.sources)) {
      const audio = new Set(data.sources.map(s=>s.audio));
      const labels = [...new Set(data.sources.flatMap(s=>(s.subtitles || []).map(t=>t.label)).filter(Boolean))];
      box.innerHTML = '<h2 class="h-sm">Audio and subtitles</h2><p class="muted">' +
        (audio.size ? esc([...audio].map(a=>a==='dub'?'Dub':'Sub').join(' · ')) + (labels.length ? ' · ' + labels.map(esc).join(', ') : '') : 'No compatible sources found.') + '</p>';
      return;
    }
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

  async function drawEpisodes(panel, version) {
    panel.innerHTML = `<div class="ep-tools"><span id="epCount" class="muted"></span><div class="ep-ranges" id="epRanges"></div>
      <label class="input-ic sm">${icon('search')}<input id="epFind" type="search" placeholder="Episode number or title" aria-label="Find episode"></label></div>
      <div class="eps" id="eps">${Array(8).fill('<div class="ep skel" style="height:86px"></div>').join('')}</div>`;
    await loadEps();
    if (!panel.isConnected || tab !== 'episodes' || version !== panelVersion) return;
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
    const kMax = [...k.keys()].reduce((max, n) => Math.max(max, n), 0);
    const count = m.episodes || Math.max(kMax, released);
    const total = Number.isSafeInteger(count) && count > 0 ? Math.min(count, 10000) : 0;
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

export { renderDetail };
