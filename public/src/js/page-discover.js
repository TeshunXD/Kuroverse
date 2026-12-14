import { AL } from './api.js';
import { Store } from './store.js';
import { app, beginPage, pageHead, tabsHTML, infiniteGrid, moveInk } from './page-common.js';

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

export { renderDiscover };
