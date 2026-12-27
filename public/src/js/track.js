// New episodes: which released episodes the user hasn't watched, worked out from AniList airing data
// and saved progress. Airing data is kept per title for a short while and fetched in batches.
const Track = (() => {
  const KEY = 'kv_trackcache';           // a cache, never part of a backup
  const OFFLINE_KEY = 'kv_offline';      // short summary the offline page reads
  const FRESH = 15 * 60 * 1000;
  const FRESH_ENDED = 24 * 3600 * 1000;  // finished shows hardly change
  const KEEP_MAX = 1200000;              // characters of localStorage the cache may use, of about 5 million
  const RETRY = 60 * 1000;
  const RECENT = 30 * 86400;             // seconds
  let info = null, queue = Promise.resolve(), failed = 0;

  function cache() {
    if (!info) {
      info = {};
      try { info = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
    }
    return info;
  }

  function save() {
    // Keep only titles the user still has; the cache is not worth storage space otherwise. With a long list
    // not all of it is stored, so the shows that need checking for new episodes go first.
    const all = cache(), first = [], rest = [];
    info = {};
    for (const id of Object.keys(all)) {
      const s = Store.status(id);
      if (!s && !Store.progress[id]) continue;
      info[id] = all[id];
      (['watching', 'planned', 'hold'].includes(s) ? first : rest).push(id);
    }
    let size = 0;
    const parts = [];
    for (const id of [...first, ...rest]) {
      const p = `"${id}":${JSON.stringify(all[id])}`;
      if ((size += p.length + 1) > KEEP_MAX) break;
      parts.push(p);
    }
    try { Store.put(KEY, `{${parts.join()}}`); } catch { try { localStorage.removeItem(KEY); } catch {} }
  }

  const isFresh = id => { const c = cache()[id]; return !!c && Date.now() - c.t < (c.m?.status === 'FINISHED' ? FRESH_ENDED : FRESH); };

  // Best media we have for a title right now, without a request.
  function known(id) {
    return cache()[id]?.m || Store._cache.get(`detail-${id}`)?.data || null;
  }

  // Media for these titles, in the same order. Calls run one after another, so two parts of a page
  // asking for the same titles share one request. Old data is better than none when AniList fails.
  function media(ids) {
    ids = [...new Set(ids.map(Number))];
    const run = async () => {
      const need = ids.filter(id => !isFresh(id));
      if (need.length) {
        try {
          // 200 is one request. What has arrived is kept if a later one fails.
          for (let i = 0; i < need.length; i += 200) {
            const part = need.slice(i, i + 200), got = new Map((await AL.tracked(part)).map(m => [m.id, m]));
            const t = Date.now();
            part.forEach(id => { cache()[id] = { t, m: got.get(id) || null }; });
            got.forEach((m, id) => { if (Store.status(id)) Store.resolveStatus(id, m); });
          }
        } catch (err) {
          if (!need.every(id => cache()[id])) throw err;
          failed = Date.now();
        } finally { save(); }
      }
      return ids.map(id => cache()[id]?.m).filter(Boolean);
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  const followed = () => byStatus('watching', 'planned', 'hold');
  const byStatus = (...list) => Object.keys(Store.statuses).filter(id => list.includes(Store.status(id))).map(Number);

  // On hold, Dropped and Completed never raise anything. Neither does a show the user took out of
  // Continue watching, unless they also saved it or set its status.
  function raises(id) {
    const s = Store.status(id);
    if (s !== 'watching' && s !== 'planned') return false;
    return !(Store.progress[id]?.hidden && !Store.isManual(id) && !Store.isInWatchlist(id));
  }

  // When the latest released episode aired (seconds), as closely as we know.
  function lastAiredAt(m) {
    const now = Date.now() / 1000;
    if (m.nextAiringEpisode?.airingAt <= now) return m.nextAiringEpisode.airingAt;
    if (m.lastAired) return m.lastAired.airingAt;
    if (m.endDate?.year) return Math.min(now, Date.UTC(m.endDate.year, (m.endDate.month || 1) - 1, m.endDate.day || 1) / 1000);
    return 0;
  }

  // A planned show the user hasn't started counts as news only while it airs or just after it ends.
  // Otherwise every old series on the list would sit in the row, and in the badge, for good.
  function isNews(m) {
    if (Store.status(m.id) !== 'planned' || Store.highestSeen(m.id)) return true;
    return m.status === 'RELEASING' || Date.now() / 1000 - lastAiredAt(m) < RECENT;
  }

  // Shows with unseen episodes, latest release first. Uses whatever is loaded.
  function news() {
    return byStatus('watching', 'planned').filter(raises).map(id => {
      const m = cache()[id]?.m;
      if (!m || !isNews(m)) return null;
      const u = Store.unseen(id, releasedEpisodes(m));
      return u.count ? { m, count: u.count, next: u.next, at: lastAiredAt(m) } : null;
    }).filter(Boolean).sort((a, b) => b.at - a.at);
  }

  // The user's next airing episodes, soonest first.
  function upcoming() {
    const now = Date.now() / 1000;
    return followed().map(id => cache()[id]?.m)
      .filter(m => m?.nextAiringEpisode?.airingAt > now)
      .sort((a, b) => a.nextAiringEpisode.airingAt - b.nextAiringEpisode.airingAt);
  }

  function saveOffline(list) {
    const short = m => getTitle(m).slice(0, 120);
    try {
      localStorage.setItem(OFFLINE_KEY, JSON.stringify({
        news: list.slice(0, 12).map(n => ({ t: short(n.m), c: n.count, n: n.next })),
        next: upcoming().slice(0, 8).map(m => ({ t: short(m), e: m.nextAiringEpisode.episode, a: m.nextAiringEpisode.airingAt }))
      }));
    } catch {}
  }

  function updateBadge() {
    const list = news(), n = list.length;
    document.querySelectorAll('[data-new-count]').forEach(b => {
      b.innerHTML = n ? `${n > 99 ? '99+' : n}<span class="sr"> ${n === 1 ? 'show' : 'shows'} with new episodes</span>` : '';
      b.hidden = !n;
    });
    saveOffline(list);
  }

  // Shows to announce new episodes of: the ones that would show up under New episodes, except those that
  // ended a while ago. Ones known to be airing come first, then the latest changes.
  function announceable(planned) {
    const rank = id => (cache()[id]?.m?.nextAiringEpisode ? 1 : 0);
    return byStatus('watching', ...(planned ? ['planned'] : [])).filter(raises).filter(id => {
      const m = cache()[id]?.m;
      return !(m?.status === 'CANCELLED' || (m?.status === 'FINISHED' && Date.now() / 1000 - lastAiredAt(m) > RECENT));
    }).sort((a, b) => rank(b) - rank(a) || (Store.statuses[b].at || 0) - (Store.statuses[a].at || 0));
  }

  // Load what's missing or out of date for the shows we follow, then redraw.
  let syncing = null;
  function sync() {
    syncing = syncing || (async () => {
      try { await media(followed()); } catch { failed = Date.now(); }
      syncing = null;
      showsChanged();
    })();
    return syncing;
  }

  const loaded = ids => ids.every(isFresh);

  // Nothing to load, or a load failed moments ago.
  const fresh = () => !!syncing || Date.now() - failed < RETRY || followed().every(isFresh);

  return { media, loaded, known, news, upcoming, announceable, sync, fresh, updateBadge, timer: 0 };
})();
