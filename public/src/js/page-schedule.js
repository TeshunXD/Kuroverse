import { AL } from './api.js';
import { esc, getTitle, formatTime } from './anime-utils.js';
import { Store } from './store.js';
import { router } from './router.js';
import { icon, img, formatLabel, emptyHTML, errorHTML } from './components.js';
import { app, beginPage, pageHead } from './page-common.js';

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

export { renderSchedule };
