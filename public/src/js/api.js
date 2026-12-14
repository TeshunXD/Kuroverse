import { cap, getCurrentSeason } from './anime-utils.js';
// AniList catalog service
const ANILIST_URL = 'https://graphql.anilist.co';


const AL = {
  async query(query, variables = {}, attempt = 0) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(ANILIST_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: ctrl.signal
      });
    // Rate limited: wait as long as AniList asks (up to 15s), then try again, twice at most.
      if (res.status === 429 && attempt < 2) {
        clearTimeout(timer);
        const wait = Math.min(15, Math.max(1, Number(res.headers.get('Retry-After')) || 3 * (attempt + 1)));
        await new Promise(r => setTimeout(r, wait * 1000));
        return this.query(query, variables, attempt + 1);
      }
      if (!res.ok) throw new Error(`AniList ${res.status}`);
      const json = await res.json();
      if (json?.errors?.length) throw new Error(json.errors[0].message || 'AniList query failed');
      if (!json?.data || typeof json.data !== 'object' || Array.isArray(json.data)) throw new Error('AniList returned no catalog data');
      return json.data;
    } catch (err) {
      if (ctrl.signal.aborted) throw new Error('AniList network request timed out');
      throw err;
    } finally {
      clearTimeout(timer);
    }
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
    const recent = (data.recent?.airingSchedules || []).filter(a => {
      if (!a.media || a.media.isAdult || seen.has(a.media.id)) return false;
      seen.add(a.media.id);
      return true;
    }).slice(0, 20);
    return {
      trending: data.trending?.media || [], season: data.season?.media || [], next: data.next?.media || [],
      popular: data.popular?.media || [], top: data.top?.media || [], recent,
      labels: { season: `${cap(season)} ${year}`, next: `${cap(nextSeason)} ${nextYear}`, year }
    };
  },

  // Media for the user's own lists plus recommendations from one title.
  async personal(ids, recFrom) {
    const f = this.cardFields;
    const data = await this.query(`
      query ($ids: [Int], $rec: Int, $hasRec: Boolean!) {
        list: Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ${f} } }
        rec: Media(id: $rec) @include(if: $hasRec) {
          id title { romaji english }
          recommendations(sort: RATING_DESC, perPage: 20) { nodes { mediaRecommendation { ${f} } } }
        }
      }`, { ids: ids.length ? ids : [0], rec: recFrom || 0, hasRec: !!recFrom });
    const recs = (data.rec?.recommendations?.nodes || []).map(n => n.mediaRecommendation).filter(m => m && !m.isAdult);
    return { list: data.list.media, rec: data.rec ? { source: data.rec, media: recs } : null };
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

export { AL };
