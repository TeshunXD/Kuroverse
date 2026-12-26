# Kuroverse

Anime browsing and streaming site. Catalog data comes from the public AniList API; episodes and streams come from the public [Kuroto API](https://github.com/mrcuriousmind3-web/Kuroto) (`https://kuroto.vercel.app`).

## How it's served

A Cloudflare Worker (`worker.js`) serves the static site in `public/` and proxies only `/api/watch/:id` and `/api/watch/:id/:ep` to Kuroto, with caching, so the browser avoids CORS. Every other `/api/*` path returns 404.

Pushing to `main` deploys automatically. The repository is connected in Cloudflare under Workers & Pages → kuroverse → Settings → Build.

## Pages

Home (featured deck, continue watching, new episodes for you, newly released, trending, this season, recommendations from your history, next season), Discover, Browse (title, genres, year, season, format, status, sort), Genres, Schedule (day-by-day timeline in your time zone, with a My schedule filter), Library (continue watching, my shows, history), and an anime page with overview, episodes, trailer and similar titles. Press `/` anywhere to search. The profile drawer holds your local stats, accent color, starfield toggle, player defaults and backups.

## Smart tracking

Everything here is kept in the browser's localStorage. There are no accounts and no server storage.

- **My shows and watch status.** Every show you add or start has a status: Watching, Planned, Completed, On hold or Dropped. Change it from the show's page, filter by it in Library → My shows. Adding a show makes it Planned, starting it makes it Watching, and finishing the last episode makes it Completed. A status you pick yourself stays until you change it or choose "Update automatically" in the same menu.
- **New episodes.** Home shows a row of shows with released episodes you haven't watched; each poster plays the next one. The number on Home in the navigation is how many shows that is. Release data comes from AniList, up to 200 shows per request, and is reused for 15 minutes.
  - "Not watched" means after the furthest episode you finished, plus any you marked unwatched. Earlier gaps are ignored.
  - On hold, Dropped and Completed shows never appear. A Planned show you haven't started appears while it is airing or within 30 days of its last episode, so old series on your list don't fill the row. Library shows the unseen count for the rest.
- **Marking episodes.** The ⋮ button on an episode marks it, or every episode up to it, as watched or unwatched. Do this for sources that don't report a position (VidNest and other plain embeds), since watching there isn't recorded.
- **My schedule** (on Schedule) shows only your shows, with a countdown to the next episode. Dropped shows are left out.
- **Backup and transfer** (profile drawer) saves everything to a JSON file. Importing checks every value and offers Merge (adds to what's here, keeps the furthest progress, leaves this device's settings alone) or Replace. If an import fails partway, the old data is put back.

| localStorage key | Holds |
| --- | --- |
| `kv_watchlist` | Shows you added or gave a status yourself |
| `kv_status` | Status of each show, and whether you set it by hand |
| `kv_progress` | Watch position per episode (the 500 most recent titles) |
| `kv_player`, `kv_settings`, `kv_searches` | Player defaults, appearance, recent searches |
| `kv_trackcache`, `kv_offline` | Temporary AniList data and the offline page's summary; safe to delete, not in backups |

## Installing it as an app

Phones: open the site and choose Install app (Android) or Share → Add to Home Screen (iPhone). Desktop Chrome and Edge show an install icon in the address bar.

`public/sw.js` is the service worker. It does one thing: when a page can't load because there is no connection, it shows an offline page with your unwatched and upcoming episodes. It stores no site files and ignores `/api/*`, other sites and video, so a new deploy always reaches people on their next load. Keep it that way when editing it.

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
