// AniList GraphQL API + Kuroto streaming API integration
const ANILIST_URL = 'https://graphql.anilist.co';


const AL = {
  async query(query, variables = {}) {
    const res = await fetch(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ query, variables })
    });
    if (!res.ok) throw new Error(`AniList ${res.status}`);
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
      edges { relationType node { id title { romaji } format type coverImage { large } } }
    }
    trailer { id site }
    isAdult
  `,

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
  base: 'https://kuroto.vercel.app',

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
