import { esc } from './anime-utils.js';
import { router } from './router.js';
import { icon, cardHTML, skeletonCard, emptyHTML, errorHTML } from './components.js';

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

export { app, Page, beginPage, pageHead, tabsHTML, infiniteGrid, initRows, moveInk, renderNotFound };
