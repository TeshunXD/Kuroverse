# Kuroverse

Anime browsing and streaming site. Catalog data comes from the public AniList API; episodes and streams come from the public [Kuroto API](https://github.com/mrcuriousmind3-web/Kuroto) (`https://kuroto.vercel.app`).

## How it's served

A Cloudflare Worker (`worker.js`) serves the static site in `public/` and proxies only `/api/watch/:id` and `/api/watch/:id/:ep` to Kuroto, with caching, so the browser avoids CORS. Every other `/api/*` path returns 404.

Pushing to `main` deploys automatically. The repository is connected in Cloudflare under Workers & Pages → kuroverse → Settings → Build.

## Pages

Home (featured deck, continue watching, newly released, trending, this season, recommendations from your history, next season), Discover, Browse (title, genres, year, season, format, status, sort), Genres, Schedule (day-by-day timeline in your time zone), Library (continue watching, watchlist, history), and an anime page with overview, episodes, trailer and similar titles. Press `/` anywhere to search. The profile drawer holds your local stats, accent color, starfield toggle and player defaults.

## Player

`public/src/js/player.js` is one player for every source Kuroto returns:

- **Direct HLS streams** (HD servers) play in the built-in player, which has full controls: quality, audio language, subtitles (SRT/VTT/ASS), subtitle size/background/timing, speed, skip intro/outro, chapters on the seek bar, resume, auto next, PiP, theater mode, fullscreen, keyboard shortcuts (press `?`) and touch gestures.
- **Embeds** (MegaPlay, VidNest, etc.) play inside their own iframe with their own controls. Episode navigation, server switching and the SUB/DUB toggle still work around them.
- Each direct stream is checked first (manifest, playlist and decryption key). If a server fails at startup or mid-playback, the player switches to the next one automatically and keeps your position. "Not working? Next server" switches manually.

Watch progress and player settings are saved in the browser's localStorage.

## Local preview

```
npx wrangler dev
```
