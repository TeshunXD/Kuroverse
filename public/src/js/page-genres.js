import { AL } from './api.js';
import { GENRES, esc } from './anime-utils.js';
import { Store } from './store.js';
import { router } from './router.js';
import { img } from './components.js';
import { app, beginPage, pageHead } from './page-common.js';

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

export { renderGenres };
