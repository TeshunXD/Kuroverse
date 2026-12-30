// AniList GraphQL API + Kuroto streaming API integration
const ANILIST_URL = 'https://graphql.anilist.co';


const AL = {
  // For long jobs, `onWait` is told how many seconds a rate limit will hold things up, and the wait is as
  // long as it takes. `signal` cancels.
  async query(query, variables = {}, { attempt = 0, signal, onWait } = {}) {
    const res = await fetch(ANILIST_URL, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ query, variables })
    });
    // Rate limited: wait as long as AniList asks (up to 15s), then try again, twice at most.
    if (res.status === 429 && attempt < (onWait ? 8 : 2)) {
      const asked = Number(res.headers.get('Retry-After'));
      let wait = Math.min(15, Math.max(1, asked || 3 * (attempt + 1)));
      if (onWait) {
        // Browsers may hide Retry-After, but the reset time is readable. The usual lockout is a minute.
        const reset = Number(res.headers.get('X-RateLimit-Reset')) - Date.now() / 1000;
        wait = Math.min(90, Math.max(1, Math.ceil(asked || (reset > 0 ? reset : 60))));
      }
      onWait?.(wait);
      await pause(wait * 1000, signal);
      onWait?.(0);
      return this.query(query, variables, { attempt: attempt + 1, signal, onWait });
    }
    if (!res.ok) {
      const err = Object.assign(new Error(`AniList ${res.status}`), { status: res.status });
      try { err.detail = String((await res.json()).errors[0].message); } catch {}
      throw err;
    }
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0].message);
    return json.data;
  },

  mediaFields: `
    id
    title { romaji english native }
    coverImage { extraLarge large color }
    bannerImage
    description(asHtml: false)
    genres
    averageScore
    meanScore
    popularity
    trending
    favourites
    episodes
    duration
    status
    season
    seasonYear
    format
    source
    studios(isMain: true) { nodes { name } }
    startDate { year month day }
    endDate { year month day }
    nextAiringEpisode { airingAt episode timeUntilAiring }
    characters(sort: FAVOURITES_DESC, perPage: 8) {
      nodes { name { full } image { medium } }
    }
    relations {
      edges { relationType node { id title { romaji english } format type status seasonYear averageScore episodes coverImage { large color } } }
    }
    recommendations(sort: RATING_DESC, perPage: 18) {
      nodes { mediaRecommendation { id title { romaji english native } coverImage { large color } format seasonYear averageScore episodes status isAdult nextAiringEpisode { episode airingAt timeUntilAiring } } }
    }
    synonyms
    trailer { id site }
    isAdult
  `,

  // Lighter field set for cards and lists.
  cardFields: `
    id
    title { romaji english native }
    coverImage { extraLarge large color }
    bannerImage
    genres
    averageScore
    popularity
    episodes
    duration
    status
    season
    seasonYear
    format
    isAdult
    nextAiringEpisode { airingAt episode timeUntilAiring }
  `,

  // Everything the home page needs, in one request.
  async home() {
    const now = Math.floor(Date.now() / 1000);
    const season = getCurrentSeason(), year = new Date().getFullYear();
    const order = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];
    const ni = (order.indexOf(season) + 1) % 4;
    const nextSeason = order[ni], nextYear = ni === 0 ? year + 1 : year;
    const f = this.cardFields;
    const data = await this.query(`
      query ($season: MediaSeason, $year: Int, $nextSeason: MediaSeason, $nextYear: Int, $now: Int, $weekAgo: Int) {
        trending: Page(perPage: 20) { media(sort: TRENDING_DESC, type: ANIME, isAdult: false) { ${f} description studios(isMain: true) { nodes { name } } } }
        season: Page(perPage: 20) { media(season: $season, seasonYear: $year, sort: POPULARITY_DESC, type: ANIME, isAdult: false) { ${f} } }
        next: Page(perPage: 20) { media(season: $nextSeason, seasonYear: $nextYear, sort: POPULARITY_DESC, type: ANIME, isAdult: false) { ${f} } }
        popular: Page(perPage: 20) { media(sort: POPULARITY_DESC, type: ANIME, isAdult: false) { ${f} } }
        top: Page(perPage: 20) { media(seasonYear: $year, sort: SCORE_DESC, type: ANIME, isAdult: false, popularity_greater: 2000) { ${f} } }
        recent: Page(perPage: 50) { airingSchedules(airingAt_greater: $weekAgo, airingAt_lesser: $now, sort: TIME_DESC) { episode airingAt media { ${f} } } }
      }`, { season, year, nextSeason, nextYear, now, weekAgo: now - 7 * 86400 });
    const seen = new Set();
    const recent = data.recent.airingSchedules.filter(a => {
      if (!a.media || a.media.isAdult || seen.has(a.media.id)) return false;
      seen.add(a.media.id);
      return true;
    }).slice(0, 20);
    return {
      trending: data.trending.media, season: data.season.media, next: data.next.media,
      popular: data.popular.media, top: data.top.media, recent,
      labels: { season: `${cap(season)} ${year}`, next: `${cap(nextSeason)} ${nextYear}`, year }
    };
  },

  // Card data plus airing data for the user's shows. One request covers up to 200 titles; a second is
  // needed only for airing shows with no next episode date, to learn how far they have actually got.
  async tracked(ids) {
    const out = [];
    const now = Math.floor(Date.now() / 1000);
    for (let i = 0; i < ids.length; i += 200) {
      const chunks = [];
      for (let k = i; k < Math.min(i + 200, ids.length); k += 50) chunks.push(ids.slice(k, Math.min(k + 50, i + 200)).map(Number));
      const data = await this.query(`query { ${chunks.map((c, k) => `
        m${k}: Page(perPage: 50) { media(id_in: [${c}], type: ANIME) { ${this.cardFields} endDate { year month day } } }
        s${k}: Page(perPage: 50) { airingSchedules(mediaId_in: [${c}], airingAt_greater: ${now - 8 * 86400}, airingAt_lesser: ${now}, sort: TIME_DESC) { mediaId episode airingAt } }`).join('')} }`);
      const last = new Map();
      chunks.forEach((c, k) => data[`s${k}`].airingSchedules.forEach(a => { if (!last.has(a.mediaId)) last.set(a.mediaId, { episode: a.episode, airingAt: a.airingAt }); }));
      const media = chunks.flatMap((c, k) => data[`m${k}`].media);
      const unsure = media.filter(m => (m.status === 'RELEASING' || m.status === 'HIATUS') && !m.nextAiringEpisode && !last.has(m.id));
      for (let k = 0; k < unsure.length; k += 50) {
        const part = unsure.slice(k, k + 50);
        const more = await this.query(`query { ${part.map(m => `a${m.id}: Page(perPage: 1) { airingSchedules(mediaId: ${m.id}, airingAt_lesser: ${now}, sort: TIME_DESC) { episode airingAt } }`).join('\n')} }`);
        part.forEach(m => { const a = more[`a${m.id}`]?.airingSchedules?.[0]; if (a) last.set(m.id, a); });
      }
      media.forEach(m => { m.lastAired = last.get(m.id) || null; });
      out.push(...media);
    }
    return out;
  },

  // For push.js. When the coming episodes of up to 200 shows air, as far ahead as AniList lists them, 25 per
  // show at most: [[id, episode, air time]]. One request, which counts as one per 50 shows.
  async airTimes(ids, opts) {
    const parts = [];
    for (let i = 0; i < ids.length; i += 50) parts.push(`a${i}: Page(perPage: 50) { media(id_in: [${ids.slice(i, i + 50).map(Number)}], type: ANIME, isAdult: false) { id airingSchedule(notYetAired: true, perPage: 25) { nodes { episode airingAt } } } }`);
    if (!parts.length) return [];
    return Object.values(await this.query(`query { ${parts.join('\n')} }`, {}, opts)).flatMap(p => p.media).flatMap(m => m.airingSchedule.nodes.map(a => [m.id, a.episode, a.airingAt]));
  },

  // For import.js. Someone's public anime list, one part at a time. Scores, notes and the rest aren't asked for.
  async userList(name, chunk, opts) {
    const data = await this.query(`
      query ($name: String, $chunk: Int) {
        MediaListCollection(userName: $name, type: ANIME, chunk: $chunk, perChunk: 500, forceSingleCompletedList: true) {
          hasNextChunk
          lists { entries { mediaId status progress updatedAt completedAt { year month day } media { id episodes status title { romaji english native } } } }
        }
      }`, { name, chunk }, opts);
    return data.MediaListCollection;
  },

  // For import.js. AniList entries for up to 250 MyAnimeList ids, in one request.
  async byMal(ids, opts) {
    const pages = [];
    for (let i = 0; i < ids.length; i += 50) pages.push(`p${i}: Page(perPage: 50) { media(idMal_in: [${ids.slice(i, i + 50).map(Number)}], type: ANIME) { id idMal episodes status title { romaji english native } } }`);
    return Object.values(await this.query(`query { ${pages.join('\n')} }`, {}, opts)).flatMap(p => p?.media || []);
  },

  // Media for the user's own lists.
  async personal(ids) {
    const data = await this.query(`query ($ids: [Int]) { list: Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ${this.cardFields} } } }`, { ids });
    return { list: data.list.media };
  },

  // For recs.js: what it needs to know about some titles, up to 100 of each kind, in one request.
  //   sources: ids of the user's shows, with what the community recommends for them
  //   titles:  ids of shows that might be suggested
  //   lists:   what to look for besides, each { genre } or { tag } or {} for anything, with a sort
  // AniList counts every Page here towards its limit as if it were a request of its own.
  async recData({ sources = [], titles = [], lists = [] }, opts) {
    const f = `id type isAdult title { romaji english native } coverImage { extraLarge color } format status episodes duration seasonYear averageScore genres
      startDate { year month day } tags { name rank isAdult isGeneralSpoiler isMediaSpoiler } studios(isMain: true) { nodes { name } }
      relations { edges { relationType(version: 2) node { id type format status startDate { year month day } } } }`;
    const recs = 'recommendations(sort: RATING_DESC, perPage: 25) { nodes { rating mediaRecommendation { id type isAdult } } }';
    const parts = [];
    const byId = (name, ids, fields) => { for (let i = 0; i < ids.length; i += 50) parts.push(`${name}${i}: Page(perPage: 50) { media(id_in: [${ids.slice(i, i + 50).map(Number)}], type: ANIME) { ${fields} } }`); };
    byId('s', sources, `${f} ${recs}`);
    byId('t', titles, f);
    lists.forEach((l, i) => parts.push(`l${i}: Page(perPage: ${l.size}) { media(${l.genre ? `genre: ${JSON.stringify(l.genre)}, ` : l.tag ? `tag: ${JSON.stringify(l.tag)}, ` : ''}sort: ${l.sort}, popularity_greater: 5000, status_not: NOT_YET_RELEASED, type: ANIME, isAdult: false) { ${f} } }`));
    const data = await this.query(`query { ${parts.join('\n')} }`, {}, opts);
    const all = Object.entries(data).map(([k, v]) => [k, v?.media || []]);
    return { media: all.flatMap(([, v]) => v), lists: lists.map((_, i) => (data[`l${i}`]?.media || []).map(m => m.id)) };
  },

  async browse(opts = {}, page = 1, perPage = 30) {
    const v = {
      page, perPage,
      search: opts.q || undefined,
      genres: opts.genres?.length ? opts.genres : undefined,
      year: opts.year ? Number(opts.year) : undefined,
      season: opts.season || undefined,
      format: opts.format ? [opts.format] : undefined,
      status: opts.status || undefined,
      sort: [opts.sort || (opts.q ? 'SEARCH_MATCH' : 'POPULARITY_DESC')]
    };
    const data = await this.query(`
      query ($page: Int, $perPage: Int, $search: String, $genres: [String], $year: Int, $season: MediaSeason, $format: [MediaFormat], $status: MediaStatus, $sort: [MediaSort]) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage total }
          media(search: $search, genre_in: $genres, seasonYear: $year, season: $season, format_in: $format, status: $status, sort: $sort, type: ANIME, isAdult: false) { ${this.cardFields} }
        }
      }`, v);
    return data.Page;
  },

  async schedule(from, to) {
    const out = [];
    for (let page = 1; page <= 6; page++) {
      const data = await this.query(`
        query ($page: Int, $from: Int, $to: Int) {
          Page(page: $page, perPage: 50) {
            pageInfo { hasNextPage }
            airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) { id episode airingAt media { ${this.cardFields} } }
          }
        }`, { page, from, to });
      out.push(...data.Page.airingSchedules.filter(a => a.media && !a.media.isAdult));
      if (!data.Page.pageInfo.hasNextPage) break;
    }
    return out;
  },

  async genreCovers(genres) {
    // Several candidates per genre, so each tile can show a different show.
    const parts = genres.map((g, i) => `g${i}: Page(perPage: 8) { media(genre: ${JSON.stringify(g)}, sort: POPULARITY_DESC, type: ANIME, isAdult: false) { id bannerImage coverImage { large color } } }`);
    const data = await this.query(`query { ${parts.join('\n')} }`);
    const used = new Set();
    return genres.map((g, i) => {
      const list = (data[`g${i}`]?.media || []).filter(m => m.bannerImage);
      const pick = list.find(m => !used.has(m.id)) || list[0] || null;
      if (pick) used.add(pick.id);
      return { genre: g, media: pick };
    });
  },

  async trending(page = 1, perPage = 20) {
    const data = await this.query(`
      query ($page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(sort: TRENDING_DESC, type: ANIME, isAdult: false) { ${this.mediaFields} }
        }
      }`, { page, perPage });
    return data.Page;
  },

  async popular(page = 1, perPage = 20) {
    const data = await this.query(`
      query ($page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(sort: POPULARITY_DESC, type: ANIME, isAdult: false) { ${this.mediaFields} }
        }
      }`, { page, perPage });
    return data.Page;
  },

  async topRated(page = 1, perPage = 20) {
    const data = await this.query(`
      query ($page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(sort: SCORE_DESC, type: ANIME, isAdult: false) { ${this.mediaFields} }
        }
      }`, { page, perPage });
    return data.Page;
  },

  async seasonal(season, year, page = 1, perPage = 20) {
    const data = await this.query(`
      query ($season: MediaSeason, $year: Int, $page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(season: $season, seasonYear: $year, sort: POPULARITY_DESC, type: ANIME, isAdult: false) { ${this.mediaFields} }
        }
      }`, { season, year, page, perPage });
    return data.Page;
  },

  async search(query, page = 1, perPage = 10) {
    const data = await this.query(`
      query ($search: String, $page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(search: $search, type: ANIME, isAdult: false, sort: SEARCH_MATCH) { ${this.mediaFields} }
        }
      }`, { search: query, page, perPage });
    return data.Page;
  },

  async getById(id) {
    const data = await this.query(`
      query ($id: Int) {
        Media(id: $id, type: ANIME) { ${this.mediaFields} }
      }`, { id });
    return data.Media;
  },

  async getByIds(ids) {
    if (!ids.length) return [];
    const data = await this.query(`
      query ($ids: [Int]) {
        Page(perPage: 50) {
          media(id_in: $ids, type: ANIME) { ${this.mediaFields} }
        }
      }`, { ids });
    return data.Page.media;
  },

  async airing(page = 1, perPage = 20) {
    const data = await this.query(`
      query ($page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          airingSchedules(sort: TIME, notYetAired: true) {
            airingAt episode timeUntilAiring
            media { ${this.mediaFields} }
          }
        }
      }`, { page, perPage });
    return data.Page;
  },

  async genre(genre, page = 1, perPage = 20) {
    const data = await this.query(`
      query ($genre: String, $page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(genre: $genre, sort: TRENDING_DESC, type: ANIME, isAdult: false) { ${this.mediaFields} }
        }
      }`, { genre, page, perPage });
    return data.Page;
  },

  async random() {
    const page = Math.floor(Math.random() * 50) + 1;
    const data = await this.query(`
      query ($page: Int) {
        Page(page: $page, perPage: 1) {
          media(sort: POPULARITY_DESC, type: ANIME, isAdult: false) { id }
        }
      }`, { page });
    if (data.Page.media.length) return data.Page.media[0].id;
    return 1;
  }
};

// Kuroto streaming API. JSON goes through our Worker (/api/*); media is loaded
// straight from Kuroto's proxy, which already sends CORS headers.
const Kuroto = {
  base: 'https://kuroto-production.up.railway.app',

  abs(url) {
    return /^https?:\/\//i.test(url) ? url : this.base + url;
  },

  async getJSON(url, ms = 25000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  },

  episodes(anilistId) {
    return this.getJSON(`/api/watch/${anilistId}`);
  },

  watch(anilistId, ep) {
    return this.getJSON(`/api/watch/${anilistId}/${ep}`);
  },

  // Anivault's sources for an episode, in the same format.
  anivault(anilistId, ep) {
    return this.getJSON(`/api/anivault/${anilistId}/${ep}`, 20000);
  },

  // Episode list -> [{ number, title, thumbnail, filler, recap, airDate }], one per number.
  // Kuroto's list comes from TVDB. When it holds a main season plus specials, the first
  // entry for each number is the main episode. When TVDB numbers every arc from 1 again
  // (long runners like One Piece), titles can't be matched to absolute numbers, so none are used.
  normalizeEpisodes(data) {
    const raw = Array.isArray(data?.episodes) ? data.episodes : [];
    const ones = raw.filter(e => Number(e?.number) === 1).length;
    if (ones > 2) return [];
    const byNum = new Map();
    for (const e of raw) {
      const n = Number(e?.number);
      if (!Number.isInteger(n) || n <= 0 || byNum.has(n)) continue;
      byNum.set(n, {
        number: n,
        title: typeof e.title === 'string' ? e.title : '',
        thumbnail: typeof e.thumbnail === 'string' && /^https:\/\//.test(e.thumbnail) ? e.thumbnail : '',
        filler: !!e.filler, recap: !!e.recap,
        airDate: typeof e.airDate === 'string' ? e.airDate : ''
      });
    }
    return [...byNum.values()].sort((a, b) => a.number - b.number);
  },

  // "/e/<base64url json>" -> { stream, subs, intro, outro, ... }
  decode(src) {
    const m = /^\/e\/([^/?#]+)/.exec(src || '');
    if (!m) return null;
    try {
      const b64 = decodeURIComponent(m[1]).replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      const cfg = JSON.parse(new TextDecoder().decode(bytes));
      return cfg && typeof cfg.stream === 'string' ? cfg : null;
    } catch {
      return null;
    }
  }
};

// Helpers
// Wait, or stop at once with an AbortError when the signal says so.
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  });
}

const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];

function cap(s) {
  return s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '';
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function getCurrentSeason() {
  const m = new Date().getMonth();
  if (m < 3) return 'WINTER';
  if (m < 6) return 'SPRING';
  if (m < 9) return 'SUMMER';
  return 'FALL';
}

function getTitle(media) {
  return media.title.english || media.title.romaji || media.title.native || 'Unknown';
}

function getCover(media) {
  return media.coverImage?.extraLarge || media.coverImage?.large || '';
}

function getBanner(media) {
  return media.bannerImage || getCover(media);
}

function getScore(media) {
  return media.averageScore ? (media.averageScore / 10).toFixed(1) : null;
}

function scoreClass(score) {
  if (!score) return 'low';
  const n = parseFloat(score);
  if (n >= 8) return 'high';
  if (n >= 6.5) return 'mid';
  return 'low';
}

function getStudio(media) {
  return media.studios?.nodes?.[0]?.name || '';
}

function stripHtml(s) {
  if (!s) return '';
  return s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

function formatTime(seconds) {
  if (!seconds || seconds < 0) return '';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
