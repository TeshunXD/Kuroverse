// Suggestions, worked out in this browser.
//
// Two things are combined: what AniList's community recommends for shows the user finished or is well into,
// and the user's own taste in genres, tags and studios. Only AniList ids are sent, for up to 100 of their shows.
//
//   taste()    what each show in the library says about the user
//   sample()   the shows to ask AniList about, so thousands of titles cost as little as a hundred
//   build()    loads what's missing, then rank() makes a plan: a list with a true reason for every pick
//
// A plan lasts for the visit, so nothing reshuffles while someone browses. The next day's differs a little.
const Recs = (() => {
  const KEY = 'kv_reccache';                 // facts about titles; a cache, never part of a backup
  const PLAN = 'kv_recplan';                 // in sessionStorage
  const DAY = 86400000;
  const KEEP_ENDED = 14 * DAY, KEEP_AIRING = 4 * DAY;
  const KEEP_MAX = 450000;                   // characters of localStorage the facts may use
  const VISIT = 4 * 3600000;                 // a plan made yesterday still holds this long after it was last shown
  const WAIT = 5 * 60000;                    // leave AniList alone this long after a failure
  const SAMPLE = 100, DETAILS = 100, PICKS = 60;

  /* ---------- how common things are ----------
     Share of the 1,000 most popular titles on AniList with each genre or tag, in percent (December 2026).
     Half of all anime is Action, so watching some says little; watching a lot of Sports says more. */
  const COMMON = {
    Action: 50, Comedy: 47, Drama: 41, Fantasy: 38, Romance: 36, Adventure: 29, Supernatural: 28, 'Slice of Life': 26, 'Sci-Fi': 17, Mystery: 16, Psychological: 15,
    Ecchi: 12, Thriller: 7, Horror: 5, Sports: 4, Mecha: 3, Music: 2, 'Mahou Shoujo': 1.5,
    'Male Protagonist': 77, 'Female Protagonist': 41, Heterosexual: 38, 'Ensemble Cast': 36, School: 33, 'Primarily Teen Cast': 32, Shounen: 28, 'Urban Fantasy': 28, Magic: 27,
    'Coming of Age': 23, 'Super Power': 23, 'Primarily Adult Cast': 22, Urban: 22, 'Primarily Female Cast': 21, Philosophy: 17, Swordplay: 16, 'Primarily Male Cast': 15, Gore: 15,
    'Female Harem': 15, Tsundere: 14, 'Anti-Hero': 14, Isekai: 14, Demons: 13, Episodic: 13, Seinen: 13, Kuudere: 12, Slapstick: 12, 'Found Family': 11, Parody: 11, Medieval: 10,
    Travel: 10, Nudity: 10, 'School Club': 9, Politics: 9, Foreign: 9, Guns: 9, Survival: 8, Crime: 8, Work: 8, 'Family Life': 8, Military: 8, Gods: 8, 'Surreal Comedy': 8, War: 8,
    'Love Triangle': 8, Revenge: 8, Meta: 8, Rural: 7, Historical: 7, 'Body Horror': 7, CGI: 6, Mythology: 6, Henshin: 6
  };
  const common = name => (COMMON[name] || 4) / 100;

  // What can be named in "You often watch …", and how to say it. Other tags count, but aren't mentioned.
  const NAMES = {
    Action: 'action', Adventure: 'adventure', Comedy: 'comedy', Drama: 'drama', Ecchi: 'ecchi', Fantasy: 'fantasy', Horror: 'horror', 'Mahou Shoujo': 'magical girl shows', Mecha: 'mecha',
    Music: 'shows about music', Mystery: 'mysteries', Psychological: 'psychological stories', Romance: 'romance', 'Sci-Fi': 'sci-fi', 'Slice of Life': 'slice of life',
    Sports: 'sports anime', Supernatural: 'supernatural stories', Thriller: 'thrillers',
    Isekai: 'isekai', 'Urban Fantasy': 'urban fantasy', School: 'school stories', 'Coming of Age': 'coming-of-age stories', Swordplay: 'sword fights', Parody: 'parody', Medieval: 'medieval settings',
    'School Club': 'school club stories', Politics: 'political stories', Survival: 'survival stories', Crime: 'crime stories', Work: 'workplace stories', 'Family Life': 'family stories',
    Military: 'military stories', 'Surreal Comedy': 'surreal comedy', War: 'war stories', Revenge: 'revenge stories', Historical: 'historical settings', Dystopian: 'dystopian settings',
    Iyashikei: 'calm, soothing shows', 'Post-Apocalyptic': 'post-apocalyptic settings', Satire: 'satire', 'Martial Arts': 'martial arts', 'Video Games': 'shows about games', Youkai: 'youkai stories',
    Food: 'shows about food', 'Time Loop': 'time loops', Space: 'shows set in space', Cyberpunk: 'cyberpunk', Band: 'shows about bands', Idol: 'idol shows', Vampire: 'vampire stories',
    Detective: 'detective stories', Shounen: 'shounen', Seinen: 'seinen', Shoujo: 'shoujo', Josei: 'josei', 'Real Robot': 'robot shows', 'Super Robot': 'robot shows', 'Death Game': 'death games',
    Samurai: 'samurai stories', Superhero: 'superhero stories', Espionage: 'spy stories', Police: 'police stories', 'Virtual World': 'virtual worlds', 'Love Triangle': 'love triangles'
  };

  /* ---------- facts about titles ----------
     { t: loaded at, m: card data, ok: can be suggested at all, d: start date as yyyymmdd,
       k: [[tag, 0..1], ...], s: [studio, ...], r: [[relation, id, format, start date], ...],
       c: [[id, votes], ...] community recommendations, only for the user's own shows } */
  let facts = null, lists = null;

  function open() {
    if (facts) return;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch {}
    const good = saved?.v === 1 && saved.facts && saved.lists;
    facts = good ? saved.facts : {};
    lists = good ? saved.lists : {};
  }

  // Keep what this plan used, then the newest of the rest.
  function save(used) {
    const parts = [];
    let size = 0;
    for (const id of Object.keys(facts).sort((a, b) => used.has(+b) - used.has(+a) || facts[b].t - facts[a].t)) {
      const p = `"${id}":${JSON.stringify(facts[id])}`;
      if ((size += p.length + 1) > KEEP_MAX) break;
      parts.push(p);
    }
    for (const k of Object.keys(lists)) if (Date.now() - lists[k].t > KEEP_ENDED) delete lists[k];
    try { localStorage.setItem(KEY, `{"v":1,"lists":${JSON.stringify(lists)},"facts":{${parts.join()}}}`); } catch { localStorage.removeItem(KEY); }
  }

  const dateOf = d => (d?.year ? d.year * 10000 + (d.month || 0) * 100 + (d.day || 0) : 99999999);
  const RELATIONS = ['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY', 'SPIN_OFF', 'ALTERNATIVE', 'SUMMARY'];

  // Adverts, trailers and one-minute clips are listed on AniList too.
  const clip = m => !!m.duration && m.status === 'FINISHED' && m.duration * (m.episodes || 1) < 15;

  function learn(m) {
    const f = {
      t: Date.now(),
      m: { id: m.id, title: { english: m.title.english, romaji: m.title.romaji, native: m.title.english || m.title.romaji ? null : m.title.native }, coverImage: m.coverImage, format: m.format, status: m.status, episodes: m.episodes, seasonYear: m.seasonYear, averageScore: m.averageScore, genres: m.genres || [] },
      ok: m.type === 'ANIME' && !m.isAdult && m.format !== 'MUSIC' && !clip(m) && ['FINISHED', 'RELEASING', 'HIATUS'].includes(m.status) ? 1 : 0,
      d: dateOf(m.startDate),
      k: (m.tags || []).filter(k => k.rank >= 60 && !k.isAdult && !k.isGeneralSpoiler && !k.isMediaSpoiler).slice(0, 12).map(k => [k.name, k.rank / 100]),
      s: (m.studios?.nodes || []).map(s => s.name).slice(0, 2),
      r: (m.relations?.edges || []).filter(e => e.node?.type === 'ANIME' && RELATIONS.includes(e.relationType)).map(e => [e.relationType, e.node.id, e.node.format, dateOf(e.node.startDate)])
    };
    if (m.recommendations) f.c = m.recommendations.nodes.filter(n => n.rating > 0 && n.mediaRecommendation?.type === 'ANIME' && !n.mediaRecommendation.isAdult).map(n => [n.mediaRecommendation.id, n.rating]);
    else if (facts[m.id]?.c) f.c = facts[m.id].c;
    facts[m.id] = f;
  }

  const old = t => Date.now() - t > KEEP_ENDED;
  const stale = id => { const f = facts[id]; return !f || Date.now() - f.t > (!f.m || f.m.status === 'FINISHED' ? KEEP_ENDED : KEEP_AIRING); };

  // `background` gives up at once when AniList says to slow down.
  async function fetchFacts({ sources = [], titles = [], find = [] }, background) {
    if (!sources.length && !titles.length && !find.length) return;
    const got = await AL.recData({ sources, titles, lists: find.map(f => f.ask) }, background ? { attempt: 2 } : {});
    got.media.forEach(learn);
    find.forEach((f, i) => { lists[f.key] = { t: Date.now(), ids: got.lists[i] }; });
    // Entries AniList no longer has. Remembered, so they aren't asked for again and again.
    for (const id of [...sources, ...titles]) if (stale(id)) facts[id] = { t: Date.now(), m: null, ok: 0, d: 0, k: [], s: [], r: [], c: [] };
  }

  /* ---------- what the library says about the user ---------- */
  const mine = id => !!Store.status(id) || !!Store.progress[id];
  const finishedAll = (id, total) => !!total && Store.highestSeen(id) >= total;
  const totalOf = id => (facts?.[id]?.m || Track.known(id))?.episodes || 0;

  // How the user got on with a title. Reasons are checked against this each time they're shown.
  function tie(id) {
    const s = Store.status(id), e = Store.progress[id];
    if (s === 'dropped') return null;
    if (s === 'completed' || finishedAll(id, totalOf(id))) return 'finished';
    const seen = e ? Store.seenCount(id) : 0;
    if (!seen) return s === 'planned' ? 'listed' : e || s === 'watching' ? 'started' : null;
    return share(id, seen) < 0.25 ? 'started' : s === 'watching' ? 'watching' : 'watched';
  }

  // How much of it was watched, 0 to 1. A long show counts in full from 24 episodes.
  const share = (id, seen) => Math.min(1, Math.max(seen / 24, totalOf(id) ? seen / totalOf(id) : 0));

  // A number from 0 to 1 that only depends on the text.
  function chance(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  const today = () => new Date().toLocaleDateString('en-CA');

  // Every title that says something: { id, w: -1..1.6, at: when it was watched, 0 if not known, how }
  //
  // Dates. Lists brought in from elsewhere carry dates, but often one day for hundreds of titles: the day the
  // list was made or edited. A day with more than six titles that weren't played here says nothing, so those
  // count as undated. When something was imported is never used.
  function taste() {
    open();
    const out = [], days = {}, now = Date.now();
    for (const id of new Set([...Object.keys(Store.statuses), ...Object.keys(Store.progress)])) {
      const s = Store.status(id), e = Store.progress[id], st = Store.statuses[id], how = tie(id), seen = e ? Store.seenCount(id) : 0, part = share(id, seen);
      if (s === 'planned' && !seen) { out.push({ id: +id, w: 0, how, at: st.at || 0, played: false }); continue; }
      const w = s === 'dropped' ? -0.6 + 0.3 * part : how === 'finished' ? 1 : s === 'hold' ? -0.1 + 0.35 * part : 0.1 + 0.85 * part;
      const played = !!e && Object.values(e.eps || {}).some(p => p.d > 1 && p.t > 0);
      const at = Math.min(now, e?.at || (!e && st?.m ? st.at : 0) || 0), day = Math.floor(at / DAY);
      if (at && !played) days[day] = (days[day] || 0) + 1;
      out.push({ id: +id, w, how, at, day, played });
    }
    for (const x of out) {
      if (!x.w) continue;
      if (!x.played && days[x.day] > 6) x.at = 0;
      // Half as strong after three months. Dates from a list or a bulk mark count for less than watching here.
      x.fresh = x.at ? 2 ** (-(now - x.at) / (90 * DAY)) * (x.played ? 1 : 0.5) : 0;
      if (x.w > 0) x.w *= 1 + 0.6 * x.fresh;
    }
    return out;
  }

  // Up to 100 shows: recent ones, and a fixed random draw from the rest, which represents a long list fairly
  // however it was put together. The draw doesn't change from day to day, so neither do the requests.
  function sample(all) {
    const draw = list => [...list].sort((a, b) => chance(`draw${a.id}`) - chance(`draw${b.id}`));
    const recent = list => list.filter(x => x.at).sort((a, b) => b.at - a.at || a.id - b.id);
    const take = (list, played, dated, max) => {
      const first = [...recent(list.filter(x => x.played)).slice(0, played), ...recent(list.filter(x => !x.played)).slice(0, dated)];
      return [...new Set([...first, ...draw(list)])].slice(0, max);
    };
    const down = take(all.filter(x => x.w < 0), 8, 4, 20);
    const up = take(all.filter(x => x.w > 0), 40, 12, SAMPLE - down.length);
    if (up.some(x => x.w >= 0.3)) return [...up, ...down];
    // Nothing watched yet beyond a taste: go by what they plan to watch.
    const planned = all.filter(x => x.how === 'listed').sort((a, b) => b.at - a.at || a.id - b.id).slice(0, 10).map(x => ({ ...x, w: 0.3, fresh: 0 }));
    return [...up, ...planned, ...down];
  }

  /* ---------- taste in genres, tags and studios ---------- */
  const traits = f => [...f.m.genres.map(g => ['g:' + g, 1]), ...f.k.map(([k, x]) => ['t:' + k, x]), ...f.s.map(s => ['s:' + s, 1])];

  function profile(list) {
    const up = {}, down = {}, seen = {};
    let P = 0, N = 0, n = 0;
    for (const x of list) {
      const f = facts[x.id];
      if (!f?.m) continue;
      if (x.w > 0) P += x.w; else N -= x.w;
      const real = x.w >= 0.5;
      if (real) n++;
      for (const [k, v] of traits(f)) {
        const side = x.w > 0 ? up : down;
        side[k] = (side[k] || 0) + Math.abs(x.w) * v;
        if (real) seen[k] = (seen[k] || 0) + 1;
      }
    }
    // How much more than usual the user goes for something, from about -1 to 2.
    const like = k => {
      const pos = up[k] || 0, neg = down[k] || 0;
      if (k[0] === 's') return pos >= 1.5 ? Math.min(1, 0.25 * pos) - Math.min(0.5, 0.1 * neg) : 0;
      const usual = common(k.slice(2));
      const more = Math.log2((pos + 4 * usual) / (P + 4) / usual);
      // Four imaginary average shows keep a short history from meaning too much. Not having watched
      // something is weak evidence. Dropped shows count by their share of all they tried of a kind, so one
      // drop among ten hardly matters, and ten drops for every one finished turn a liking into the opposite.
      return (more > 0 ? Math.min(2, more) * pos / (pos + 1.5) * pos / (pos + neg) : Math.max(-1, more * 0.5)) - 1.2 * neg / (pos + neg + 2);
    };
    // "You often watch …" has to be true: three shows or more, and a fifth of them or more.
    const often = k => k[0] !== 's' && !!NAMES[k.slice(2)] && seen[k] >= 3 && seen[k] >= n * 0.2 && like(k) > 0.15;
    return { like, often, seen, n, P, N, keys: Object.keys(up) };
  }

  function match(f, who) {
    const mean = list => { let sum = 0, all = 0; for (const [k, v] of list) { sum += who.like(k) * v; all += v; } return all ? sum / all : 0; };
    const t = traits(f), of = c => t.filter(([k]) => k[0] === c);
    const studio = Math.max(0, ...of('s').map(([k]) => who.like(k)));
    return Math.max(-1, Math.min(1.2, 0.55 * mean(of('g')) + 0.55 * mean(of('t')) + 0.35 * studio));
  }

  /* ---------- where to start in a franchise ---------- */
  const MAIN = ['TV', 'TV_SHORT', 'ONA'];

  // Entries that come before this one: earlier seasons, the show an extra belongs to, the series a film retells.
  // An entry made later but set earlier doesn't have to be seen first.
  function before(f) {
    const earlier = f.r.filter(r => r[3] < f.d && r[2] !== 'MUSIC'), of = rel => earlier.filter(r => r[0] === rel);
    let list = of('PREQUEL').filter(r => r[2] !== 'SPECIAL');
    if (list.some(r => r[2] !== 'OVA')) list = list.filter(r => r[2] !== 'OVA');
    const extra = !['TV', 'ONA'].includes(f.m.format);
    if (extra) list.push(...of('PARENT'));
    // A film or a short OVA that retells a series. A longer OVA, like Hellsing Ultimate, stands on its own.
    if (extra && (f.m.format === 'MOVIE' || f.m.episodes <= 3)) list.push(...of('ALTERNATIVE').filter(r => MAIN.includes(r[2])));
    return list.sort((a, b) => MAIN.includes(b[2]) - MAIN.includes(a[2]) || a[3] - b[3]);
  }

  // The first entry the user hasn't seen: { id }, { need } when that takes facts not loaded yet, or null when
  // there is nothing to suggest, because an earlier entry is already on their list or can't be had.
  function start(id, path = []) {
    const f = facts[id];
    if (!f) return { need: id };
    if (!f.m || path.length > 12 || path.includes(id)) return null;
    const list = before(f);
    if (list.length && !list.some(r => tie(r[1]) === 'finished')) {
      if (list.some(r => mine(r[1]))) return null;
      return start(list[0][1], [...path, id]);
    }
    return { id };
  }

  const sequels = id => (facts[id]?.r || []).filter(r => r[0] === 'SEQUEL' && r[3] >= facts[id].d && r[2] !== 'SPECIAL' && r[2] !== 'MUSIC')
    .sort((a, b) => (b[2] === 'TV') - (a[2] === 'TV') || (a[2] === 'OVA') - (b[2] === 'OVA') || a[3] - b[3]);

  const related = (a, b) => facts[a]?.r.some(r => r[1] === b) || facts[b]?.r.some(r => r[1] === a);
  const free = id => !!facts[id]?.ok && !mine(id) && !Store.notInterested[id];

  // Parts of a series they dropped, or of one they're in the middle of or already have planned, are left alone,
  // and so are recaps. A spin-off counts as something else.
  function leaveOut() {
    const recap = new Set(Object.values(facts).flatMap(f => f.r.filter(r => r[0] === 'SUMMARY').map(r => r[1])));
    const under = id => mine(id) && tie(id) !== 'finished', same = r => r[0] !== 'SPIN_OFF';
    const near = new Set(Object.keys(facts).filter(under).flatMap(id => facts[id].r.filter(same).map(r => r[1])));
    return id => recap.has(id) || near.has(id) || facts[id].r.some(r => same(r) && under(r[1]));
  }

  /* ---------- candidates ---------- */
  // What the community recommends for these shows: { [id]: { sum, from: [[source id, how much], ...] } }
  function community(list) {
    const out = {};
    for (const x of list) {
      const recs = facts[x.id]?.c;
      if (!recs?.length) continue;
      // The share of votes, so a hit with thousands doesn't drown out everything else. The 30 keeps a
      // couple of votes on an obscure title from looking like agreement.
      const votes = recs.reduce((n, r) => n + r[1], 30);
      for (const [id, n] of recs) {
        const c = out[id] = out[id] || { sum: 0, from: [] }, v = x.w * Math.sqrt(n / votes);
        c.sum += v < 0 ? v * 0.4 : v;
        if (v > 0) c.from.push([x.id, v]);
      }
    }
    Object.values(out).forEach(c => c.from.sort((a, b) => b[1] - a[1]));
    return out;
  }

  // Shows for "Because you finished …" rows, best first: a different mix every day from the recent ones, with
  // older favourites in between.
  function rowSources(list, day) {
    const good = list.filter(x => facts[x.id]?.c?.length >= 6 && (x.how === 'finished' || (x.how === 'watching' && x.w >= 0.5)));
    const byDay = tag => (a, b) => chance(`${tag}${day}${a.id}`) - chance(`${tag}${day}${b.id}`);
    const recent = good.filter(x => x.fresh > 0.1).sort((a, b) => b.at - a.at || a.id - b.id).slice(0, 5).sort(byDay('new'));
    const rest = good.filter(x => !recent.includes(x)).sort(byDay('old')).slice(0, 8 - recent.length);
    return recent.length ? [recent[0], ...(rest.length && chance('mix' + day) < 0.5 ? [rest[0], ...recent.slice(1), ...rest.slice(1)] : [...recent.slice(1), ...rest])] : rest;
  }

  // What to look for besides recommendations: the two things the user goes for most, compared with everyone.
  function searches(who, seenAll) {
    const list = who.keys.filter(k => who.often(k)).sort((a, b) => who.like(b) * who.seen[b] ** 0.5 - who.like(a) * who.seen[a] ** 0.5).slice(0, 2);
    // Someone with a long list has seen what's popular; what's well rated goes further.
    const sort = seenAll > 150 ? 'SCORE_DESC' : 'POPULARITY_DESC';
    const out = list.map(k => ({ key: `${k}|${sort}`, ask: { [k[0] === 'g' ? 'genre' : 'tag']: k.slice(2), sort, size: 30 } }));
    if (who.n < 3) out.push({ key: 'popular', ask: { sort: 'POPULARITY_DESC', size: 50 } });
    return out;
  }

  /* ---------- the ranking ---------- */
  function rank(list, who, find, day) {
    const recs = community(list), found = {}, top = Math.max(0.5, ...Object.values(recs).map(c => c.sum));
    const add = (id, c) => {
      const at = start(id);
      if (!at?.id || !free(at.id)) return;
      const best = found[at.id];
      if (!best || c.score > best.score) found[at.id] = { ...c, id: at.id };
    };
    const left = leaveOut();

    for (const [id, c] of Object.entries(recs)) if (c.sum > 0) add(+id, { score: (c.sum / top) ** 0.7, from: c.from });
    // The next part of something they finished: the first series that follows, or else a film or an extra.
    for (const x of list) if (x.how === 'finished') {
      const next = sequels(x.id).find(r => free(r[1]));
      if (next) add(next[1], { score: (next[2] === 'OVA' ? 0.3 : 0.6) + 0.35 * x.fresh, from: [], next: x.id });
    }
    for (const f of find) for (const id of lists[f.key]?.ids || []) if (!recs[id]) add(id, { score: 0, from: [], popular: f.key === 'popular' });

    const out = [];
    for (const c of Object.values(found)) {
      const f = facts[c.id];
      if (left(c.id)) continue;
      // Extras of something else are only worth a mention as the next part of what was finished.
      if (!c.next && ['OVA', 'SPECIAL', 'TV_SHORT'].includes(f.m.format) && before(f).length) continue;
      const fit = who.P ? match(f, who) : 0, src = c.next || c.from[0]?.[0];
      // The reason is what put it here. A recommendation says more than a genre, so when both had a part in
      // it the recommendation is named, unless the genre did far more.
      const named = traits(f).filter(([k]) => who.often(k)).sort((a, b) => who.like(b[0]) * b[1] - who.like(a[0]) * a[1])[0]?.[0];
      const studio = f.s.find(s => who.seen['s:' + s] >= 3);
      let why = null;
      if (c.next) why = { k: 'next', id: c.next };
      else if (named && 0.6 * fit > 1.6 * c.score) why = { k: 'often', v: named.slice(2) };
      else if (src) why = { k: 'src', id: src };
      else if (named) why = { k: 'often', v: named.slice(2) };
      else if (studio) why = { k: 'studio', v: studio };
      else if (c.popular) why = { k: 'popular' };
      if (!why) continue;
      if (why.id) why.t = getTitle(facts[why.id].m);
      const rated = Math.max(-1, Math.min(1, ((f.m.averageScore || 65) - 72) / 12)), extra = ['OVA', 'SPECIAL'].includes(f.m.format) ? 0.1 : 0;
      out.push({ id: c.id, why, src: c.next ? 'next' : src || why.v || '', score: c.score + 0.6 * fit + 0.18 * rated - extra + 0.08 * (chance(day + c.id) - 0.5) - (c.popular && why.k === 'popular' ? 2 : 0) });
    }
    return spread(out);
  }

  // Take the best each time, but hold back what resembles the last few, and take one title per franchise.
  function spread(all) {
    const out = [], alike = (a, b) => { const A = facts[a].m.genres, B = facts[b].m.genres; return A.filter(g => B.includes(g)).length / (new Set([...A, ...B]).size || 1); };
    while (all.length && out.length < PICKS) {
      const last = out.slice(-8);
      let best = null, high = -Infinity;
      for (const c of all) {
        let s = c.score;
        for (const p of last) if (p.src === c.src) s -= c.src === 'next' ? 0.2 : 0.1;
        for (const p of last.slice(-3)) s -= 0.08 * alike(c.id, p.id);
        if (s > high) { high = s; best = c; }
      }
      all = all.filter(c => c !== best && !related(c.id, best.id));
      out.push(best);
    }
    return out;
  }

  // One row: what the community recommends for this show, in its order, nudged by taste.
  function rowFor(x, who, day, skip) {
    const recs = facts[x.id].c, votes = recs.reduce((n, r) => n + r[1], 30), out = new Map(), left = leaveOut();
    for (const [id, n] of recs) {
      const at = start(id);
      if (!at?.id || !free(at.id) || skip.has(at.id) || out.has(at.id) || related(at.id, x.id) || left(at.id)) continue;
      out.set(at.id, Math.sqrt(n / votes) + 0.25 * match(facts[at.id], who) + 0.04 * chance(day + at.id));
    }
    const ids = [...out.keys()].sort((a, b) => out.get(b) - out.get(a)).filter((id, i, a) => !a.slice(0, i).some(b => related(id, b)));
    return { id: x.id, t: getTitle(facts[x.id].m), items: ids.slice(0, 18) };
  }

  function makePlan(all, list, who, find, day) {
    const picks = rank(list, who, find, day);
    // Home shows some of the picks from any one show, so its own row has something left.
    const count = {};
    let home = picks.filter(p => p.why.k !== 'popular' && (count[p.src] = (count[p.src] || 0) + 1) <= 5).slice(0, 20);
    const mixed = home.length >= 8 && Object.keys(count).length > 1;
    const skip = new Set(mixed ? home.map(p => p.id) : []), rows = [], sources = rowSources(list, day);
    const like = (a, b) => { const A = facts[a].m.genres, B = facts[b].m.genres; return A.filter(g => B.includes(g)).length / (new Set([...A, ...B]).size || 1); };
    while (sources.length && rows.length < 2) {
      // The second row comes from something different where there is a choice.
      const i = rows.length ? Math.max(0, sources.findIndex(x => like(x.id, rows[0].id) < 0.6 && !related(x.id, rows[0].id))) : 0;
      const x = sources.splice(i, 1)[0];
      let row = rowFor(x, who, day, skip);
      // Someone who has seen most of what's recommended for it: the picks give some back to the row.
      const spare = home.filter(p => p.src === x.id).slice(2);
      if (row.items.length < 6 && spare.length && home.length - spare.length >= 12) {
        spare.forEach(p => skip.delete(p.id));
        row = rowFor(x, who, day, skip);
        if (row.items.length < 6) spare.forEach(p => skip.add(p.id));
        else home = home.filter(p => !spare.includes(p));
      }
      if (row.items.length < 6) continue;
      rows.push(row);
      row.items.forEach(id => skip.add(id));
    }
    const media = {};
    for (const id of [...picks.map(p => p.id), ...rows.flatMap(r => r.items)]) media[id] = facts[id].m;
    return { day, used: Date.now(), size: basis(all), home: mixed ? home.map(p => p.id) : [], picks: picks.map(({ id, why }) => ({ id, why })), rows, media };
  }

  /* ---------- loading ---------- */
  // At most four requests, holding eight lookups between them.
  async function build(background) {
    open();
    const day = today();
    let all = taste(), list = sample(all);
    if (background && !list.some(x => x.w > 0)) return null;     // nothing to go on, and Home has plenty else
    let failed = null;
    const load = async what => { try { await fetchFacts(what, background); } catch (err) { failed = err; } };

    await load({ sources: list.map(x => x.id).filter(id => stale(id) || !facts[id].c) });
    if (failed && !list.some(x => facts[x.id]?.c)) throw failed;
    // Episode counts are known now, which settles what was finished.
    all = taste();
    const w = new Map(all.filter(x => x.w).map(x => [x.id, x]));
    list = list.map(x => w.get(x.id) || x);

    const who = profile(list), find = searches(who, all.length), recs = community(list);
    const wanted = new Set([
      ...list.filter(x => x.how === 'finished').sort((a, b) => b.fresh - a.fresh).flatMap(x => sequels(x.id).map(r => r[1])).filter(id => !mine(id)).slice(0, 15),
      ...rowSources(list, day).slice(0, 3).flatMap(x => facts[x.id].c.filter(r => !mine(r[0])).slice(0, 12).map(r => r[0])),
      ...Object.entries(recs).filter(([, c]) => c.sum > 0).sort((a, b) => b[1].sum - a[1].sum).map(([id]) => +id)
    ].filter(id => !mine(id) && !Store.notInterested[id] && (!facts[id] || facts[id].ok || stale(id))));
    if (!failed) await load({ titles: [...wanted].slice(0, DETAILS).filter(stale), find: find.filter(f => !lists[f.key] || old(lists[f.key].t)) });

    // Earlier seasons of what turned up. Two rounds reach the start of most franchises; the rest are left out.
    for (let i = 0; i < 2 && !failed; i++) {
      const need = new Set();
      for (const id of [...wanted, ...find.flatMap(f => lists[f.key]?.ids || [])]) if (facts[id]) { const at = start(id); if (at?.need) need.add(at.need); }
      if (!need.size) break;
      await load({ titles: [...need].slice(0, 50) });
    }

    const plan = makePlan(all, list, who, find, day);
    save(new Set([...list.map(x => x.id), ...plan.picks.map(p => p.id), ...plan.rows.flatMap(r => r.items)]));
    // With enough from before, the plan stands. Otherwise what did arrive is kept for the next try.
    if (failed && plan.picks.length < 12) throw failed;
    return plan;
  }

  // What a plan is based on: how many shows were watched, or a minus sign and one when there are only plans.
  const basis = all => all.filter(x => x.w > 0).length || -all.some(x => x.how === 'listed');

  let plan = null, making = null, failedAt = 0;

  function saved() {
    if (!plan) try { plan = JSON.parse(sessionStorage.getItem(PLAN)); } catch {}
    return plan?.picks && plan.media && plan.rows && plan.home ? plan : null;
  }

  // The plan for this visit, if there is one that still fits. A few more finished episodes don't change it;
  // the first shows someone watches, or an import, do.
  function current() {
    const p = saved();
    if (!p || (p.day !== today() && Date.now() - p.used > VISIT)) return null;
    const n = basis(taste());
    if (n !== p.size && (p.size < 3 || Math.abs(n - p.size) >= Math.max(5, p.size / 4))) return null;
    return p;
  }

  function keep(p) {
    if (p && p === plan && Date.now() - p.used < 60000) return p;
    plan = p;
    if (p) p.used = Date.now();
    try { if (p) sessionStorage.setItem(PLAN, JSON.stringify(p)); else sessionStorage.removeItem(PLAN); } catch {}
    return p;
  }

  // A title can be suggested again. If this visit's plan was made without it, make another; that uses what is
  // already here, and the order only depends on the day, so the rest stays much the same.
  function allow(id) {
    const p = saved();
    if (p && !p.media[id]) keep(null);
  }

  // Gives the plan, making one if needed. For Home it waits until airing data has loaded, asks AniList
  // once and then leaves it alone for a while. The page of its own is worth waiting and trying again for.
  async function get({ background = false } = {}) {
    const p = current();
    if (p) return keep(p);
    if (making) {
      const got = await making.catch(() => null);
      if (got || background) return got;
    }
    if (background && Date.now() - failedAt < WAIT) return null;
    making = (async () => {
      if (background) await Track.media([]).catch(() => {});
      return keep(await build(background));
    })();
    try { return await making; }
    catch (err) { failedAt = Date.now(); if (!background) throw err; return null; }
    finally { making = null; }
  }

  /* ---------- what to show ---------- */
  const BECAUSE = { finished: 'Because you finished', watching: 'Because you\'re watching', watched: 'Because you watched', started: 'Because you started' };

  // The reason in words, or '' when it no longer holds, for instance because the show was dropped since.
  function reason(why) {
    if (why.k === 'often') return `You often watch ${NAMES[why.v]}`;
    if (why.k === 'studio') return `By ${why.v}, who made other shows you watched`;
    if (why.k === 'popular') return 'Popular on AniList';
    const how = tie(why.id);
    if (why.k === 'next') return how === 'finished' ? `Continues ${why.t}` : '';
    return how === 'listed' ? `Similar to ${why.t}, which you plan to watch` : how ? `${BECAUSE[how]} ${why.t}` : '';
  }

  // Picks that still make sense: not added, watched or turned down since the plan was made.
  const live = p => p.picks.map(x => ({ m: p.media[x.id], why: reason(x.why), popular: x.why.k === 'popular' })).filter(x => x.why && !mine(x.m.id) && !Store.notInterested[x.m.id]);

  function rows(p) {
    return p.rows.map(r => {
      const how = tie(r.id);
      return { id: r.id, title: how === 'listed' ? '' : how ? `${BECAUSE[how]} ${r.t}` : '', items: r.items.filter(id => !mine(id) && !Store.notInterested[id]).map(id => p.media[id]) };
    }).filter(r => r.title && r.items.length >= 4);
  }

  // Is there anything to base suggestions on? Decides whether Home keeps a place for them.
  const hasTaste = () => taste().some(x => x.w > 0 || x.how === 'listed');

  return { get, current, allow, live, rows, home: p => { const on = new Set(p.home); return live(p).filter(x => on.has(x.m.id)); }, hasTaste };
})();
