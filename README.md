# Kuroverse

Anime browsing and streaming site. Catalog data comes from the public AniList API; episodes and streams come from the public [Kuroto API](https://github.com/mrcuriousmind3-web/Kuroto) (`https://kuroto.vercel.app`).

## How it's served

A Cloudflare Worker (`worker.js`) serves the static site in `public/` and proxies only `/api/watch/:id` and `/api/watch/:id/:ep` to Kuroto, with caching, so the browser avoids CORS. The independent `/api/v1/*` catalog and playback routes are documented below. Other unknown API paths return 404.

Pushing to `main` deploys automatically. The repository is connected in Cloudflare under Workers & Pages → kuroverse → Settings → Build.

## Pages

Home (featured deck, continue watching, newly released, trending, this season, recommendations from your history, next season), Discover, Browse (title, genres, year, season, format, status, sort), Genres, Schedule (day-by-day timeline in your time zone), Library (continue watching, watchlist, history), and an anime page with overview, episodes, trailer and similar titles. Press `/` anywhere to search. The profile drawer holds your local stats, accent color, starfield toggle and player defaults.

## Player

`public/src/js/player.js` is one player for every source Kuroto returns:

- **One player.** It picks a source for you (Auto) and quietly moves to the next one if a source fails at startup or mid-episode, keeping your place. While that happens you only see "Loading episode N". The **Source** button under the video shows what is playing and why any other source was skipped, lets you pin a source, and has "Try another source".
- **Direct HLS streams** (HD sources) use the built-in controls: quality, audio language, subtitles (SRT/VTT/ASS), subtitle size/background/timing, speed, skip intro/outro, chapters on the seek bar, resume, auto next, PiP, theater mode, fullscreen, keyboard shortcuts (press `?`) and touch gestures.
- **MegaPlay** plays under our own controls. Its frame takes no input, so its control bar stays hidden, and our play/pause, seek bar, ±10s, mute, fullscreen, theater, keyboard shortcuts, resume, Skip intro/outro (with the same times as the HD streams), auto skip and auto next drive it through its player API. If it reports a playback error, the player moves to the next source. If a phone blocks our play command, taps go through to the video until it starts. It has no API for volume level, speed, quality or subtitle choice, so those buttons are hidden for it.
- **Other embeds** (VidNest etc.) have no API, so they use their own controls; episode navigation, source choice and SUB/DUB still work around them.

Watch progress and player settings are saved in the browser's localStorage.

## Local preview

```
npx wrangler dev
```

## Frontend architecture

The browser starts at `public/src/js/app.js` using native ES modules. No frontend framework, Python runtime, bundler, or build step is required. Modules import dependencies directly. The existing external provider adapter lives in `provider.js`, the AniList catalog in `api.js`, formatting in `anime-utils.js`, and the player, pages, router, storage and UI each retain their own module. Only legacy inline HTML actions are exposed on `window`.

Run regression tests using Node 22: `node --experimental-vm-modules --test tests/*.test.mjs`.

Each route controller now lives in its own `page-*.js` file; `page-common.js` owns shared page lifecycle, grids and navigation UI. `pages.js` re-exports these controllers for the app entry point.

`GET /api/health` checks whether the Worker responds and its static asset binding is configured. It does not test external providers or video playback.

Browser smoke tests run in Chromium at desktop and mobile viewport sizes, with synthetic metadata and mocked empty playback responses. They exercise navigation, search, watchlist persistence, episode selection, and player error recovery without contacting a streaming service.

## Independent playback API (preview)

- `GET /api/v1/catalog`: independently curated, rights-cleared titles.
- `GET /api/v1/episodes/namakura-gatana-1917`: episode metadata.
- `GET /api/v1/playback/namakura-gatana-1917/1`: normalized direct video sources, format and rights provenance.
- `/open-anime.html`: native video preview using these endpoints; not yet integrated into the main player.

The initial title is the 1917 public-domain Japanese short Namakura Gatana, from Wikimedia Commons. The Worker serves only metadata, not video bytes; media loads from its original host. Only add media for which distribution rights have been verified. This preview does not replace the existing catalog or automatically provide current commercial series.

## Optional Anivexa-compatible backend

The Worker can use a separately hosted, authorized Anivexa-compatible service for the existing numeric AniList episode and playback endpoints. This is an original API adapter, not a copy of the upstream server or its extractors.

Set these Worker environment variables only after verifying authorization for the actual providers and media:
- `PLAYBACK_BACKEND=anivexa` selects this backend; leave unset to retain the existing behavior.
- `ANIVEXA_BASE_URL`: HTTPS origin of the approved running Node service (no path).
- `ANIVEXA_PROVIDERS`: comma-separated approved provider route names.
- `ANIVEXA_MEDIA_HOSTS`: comma-separated exact approved HTTPS media/subtitle hostnames.

When selected, invalid configuration fails closed rather than falling back to the old service. The adapter uses documented episode IDs, returns normalized HLS/MP4/WebM sources, and rejects unapproved hosts, credential-dependent or explicitly protected streams, and unsupported formats. It does not spoof headers, decrypt sources, relay media, or bypass upstream restrictions. Browser-compatible streams must be supplied by the authorized service. Live integration has not been verified. The existing open anime preview remains independent.

Do not commit service credentials to this public repository.
