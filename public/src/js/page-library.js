import { AL } from './api.js';
import { esc, getTitle } from './anime-utils.js';
import { Store } from './store.js';
import { router } from './router.js';
import { icon, img, gridHTML, skeletonGrid, continueItems, continueCardHTML, emptyHTML, errorHTML, toast, timeAgo } from './components.js';
import { app, Page, beginPage, pageHead, tabsHTML, moveInk } from './page-common.js';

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

export { renderLibrary };
