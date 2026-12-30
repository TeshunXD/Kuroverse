# Kuroverse

Anime browsing and streaming site. Catalog data comes from the public AniList API; episodes and streams come from the public [Kuroto API](https://github.com/mrcuriousmind3-web/Kuroto) (`https://kuroto.vercel.app`).

## How it's served

A Cloudflare Worker (`worker.js`) serves the static site in `public/` and proxies `/api/watch/:id` and `/api/watch/:id/:ep` to Kuroto, with caching, so the browser avoids CORS. `/api/anivault/:id/:ep` returns Anivault's sources for an episode in the same format, and `/api/watch` uses Anivault too when Kuroto fails. It also keeps accounts at `/api/account` (`account.js`, see [Accounts](#accounts)), stores synced data at `/api/sync` (see [Sync between devices](#sync-between-devices)), runs watch-together rooms at `/api/room` (`rooms.js`, see [Watch together](#watch-together)) and sends notifications for new episodes (`push.js`, `/api/push`, see [New episode notifications](#new-episode-notifications)). Every other `/api/*` path returns 404.

Pushing to `main` deploys automatically. The repository is connected in Cloudflare under Workers & Pages → kuroverse → Settings → Build.

### Cloudflare Pages

`pages/` is a Cloudflare Pages project that puts the same site on `kuroverse.pages.dev`. Pages can't run rooms or the notification timer, so it serves the files and passes `/api/*` to the Worker. The Worker has to stay deployed. Both deploy on a push to `main` and use the same database, and the Worker has no public address of its own (`workers_dev` in `wrangler.jsonc`).

Settings of the Pages project: name `kuroverse`, production branch `main`, no framework, root directory `pages`, build command `rm -rf dist && cp -r ../public dist`, output directory `dist`. The link to the Worker is in `pages/wrangler.jsonc`.

## Pages

Home (featured deck, continue watching, new episodes for you, newly released, picked for you, trending, this season, because you finished a show, next season), For you (more suggestions, and what you turned down), Discover, Browse (title, genres, year, season, format, status, sort), Genres, Schedule (day-by-day timeline in your time zone, with a My schedule filter), Library (continue watching, my shows, history), and an anime page with overview, episodes, trailer and similar titles. Press `/` anywhere to search. The profile drawer holds your account, local stats, accent color, starfield toggle, player defaults, notifications, list import, sync and backups.

## Smart tracking

Everything here is kept in the browser's localStorage. Nothing is stored on a server unless you make an account, turn on sync or notifications, or are in a room.

- **My shows and watch status.** Every show you add or start has a status: Watching, Planned, Completed, On hold or Dropped. Change it from the show's page, filter by it in Library → My shows. Adding a show makes it Planned, starting it makes it Watching, and finishing the last episode makes it Completed. A status you pick yourself stays until you change it or choose "Update automatically" in the same menu.
- **New episodes.** Home shows a row of shows with released episodes you haven't watched; each poster plays the next one. The number on Home in the navigation is how many shows that is. Release data comes from AniList, up to 200 shows per request, and is reused for 15 minutes (a day for shows that have finished airing).
  - "Not watched" means after the furthest episode you finished, plus any you marked unwatched. Earlier gaps are ignored.
  - On hold, Dropped and Completed shows never appear. A Planned show you haven't started appears while it is airing or within 30 days of its last episode, so old series on your list don't fill the row. Library shows the unseen count for the rest.
- **Marking episodes.** The ⋮ button on an episode marks it, or every episode up to it, as watched or unwatched. Do this for sources that don't report a position (VidNest and other plain embeds), since watching there isn't recorded.
- **My schedule** (on Schedule) shows only your shows, with a countdown to the next episode. Dropped shows are left out.
- **Backup and transfer** (profile drawer) saves everything to a JSON file. Importing checks every value and offers Merge (adds to what's here, keeps the furthest progress, leaves this device's settings alone) or Replace. If an import fails partway, the old data is put back.

| localStorage key | Holds |
| --- | --- |
| `kv_watchlist` | Shows you added or gave a status yourself |
| `kv_status` | Status of each show, and whether you set it by hand |
| `kv_progress` | Watch history: up to 5,000 titles, of which the 500 most recent can have a position per episode. The oldest go first |
| `kv_player`, `kv_settings`, `kv_searches` | Player defaults, appearance, recent searches |
| `kv_sync`, `kv_syncdoc` | Only with sync: this device's code and last result, and the record of when each thing changed. Not in backups |
| `kv_account` | Only with an account: its id and name, when it was last checked, and whether you were logged out or closed the offer to make one. Not in backups |
| `kv_anilist` | The AniList name you last imported from. Not in backups; stored encrypted with your account |
| `kv_room_name` | Your name in rooms, if you gave one. Not in backups. The room you are in is in sessionStorage as `kv_room` |
| `kv_push` | Notifications: on or off, this browser's push subscription, and that Home has asked about them. Not in backups or sync. A copy for the service worker, with the shows' titles and how far you've watched, is in IndexedDB as `kuroverse` while they are on |
| `kv_notinterested` | Titles you marked as not interested, up to 2,000. In backups, but not synced |
| `kv_trackcache`, `kv_airtimes`, `kv_reccache`, `kv_offline` | Temporary AniList data and the offline page's summary; safe to delete, not in backups |

## Suggestions

Home has a "Picked for you" row and up to two "Because you finished …" rows. **For you** (View all on that row, or the footer) lists up to 60, each with its reason, a button that adds it to Planned, and "Not interested" with undo. The code is `public/src/js/recs.js`.

**How they are ranked.** Everything is worked out in the browser, from two things:

- What people on AniList recommend for the shows you finished or watched. Finished shows count most, then shows you are well into, and recent ones up to 1.6 times as much.
- How your genres, tags and studios compare with what is usual on AniList. Half of all popular anime is Action, so a few action shows say little, while three sports shows say a lot.

Dropped shows count against similar titles by their share of what you tried of that kind, so one drop doesn't rule out a genre. A higher score helps a little, neighbours in the list are kept varied, and only one title per franchise appears.

**What is never suggested.** Anything in your shows or history, adult titles, unreleased ones, recaps, and other parts of a series you dropped, planned or are still watching. A later season becomes the first entry you haven't seen, going by AniList's prequel links and dates. When that can't be worked out, it is left out.

**Reasons.** "Because you finished X" appears only if you finished X and AniList users recommend the title for it. "You often watch Y" needs at least three such shows and a fifth of what you watched. A reason is checked again each time it is shown, so it goes away if you drop the show.

**New visitors** see no suggestion rows on Home, and For you shows popular titles and says so. With only plans, suggestions are based on those and worded that way.

**Imported lists.** The time of an import is never used. When more than six titles you didn't play here have the same date, that date is taken as the day the list was edited and ignored. Of a long list, up to 100 shows are used: the ones watched here most recently, and a fixed random draw from the rest.

**Not interested** affects suggestions only. It stays on the device and is in backups. It isn't synced, because tabs running an older version would drop it from the synced copy. Take titles off the list under For you → Not interested.

**Requests.** Rows load after the rest of Home, and if AniList fails or is busy they are left out, with no second try for 5 minutes on that page. The result is kept for the visit and changes a little each day. What AniList said about a title is reused for 14 days, or 4 days while it is airing. AniList counts each list inside a request towards its limit (30 a minute when last checked), so both are given:

| | Requests | Counted by AniList |
| --- | --- | --- |
| Suggestions, nothing saved yet | 2 to 4 | 3 to 8 |
| Same visit, or a new tab the same day | 0 | 0 |
| A later day | 1 to 3 | 1 to 3 |
| For you after Home | 0 | 0 |
| New visitor: Home / For you | 0 / 1 | 0 / 1 |

Only AniList ids and up to two genre or tag names are sent, and only to AniList.

## Importing a list

Profile drawer → Import a list, or the button on an empty Library page. It brings in statuses and how many episodes were watched, and shows a summary before saving anything. The code is `public/src/js/import.js`.

- **AniList:** a username or profile address. The profile has to be public; there is no login. The name is remembered, with your account if you have one, and **Refresh from AniList** then adds what's new in one click, without the summary.
- **MyAnimeList:** the export file from its [export page](https://myanimelist.net/panel.php?go=export) (`.xml.gz` or `.xml`). The file is read in the browser and never uploaded. Only the MyAnimeList ids are sent, to AniList, to find the matching shows, 250 per request. Titles AniList doesn't have are listed by name and left out.

| On the list | Here |
| --- | --- |
| Watching | Watching |
| Completed | Completed, with every episode watched |
| Paused, On-Hold | On hold |
| Dropped | Dropped |
| Planning, Plan to Watch | Planned |
| Repeating, rewatching | Completed, with Continue at the rewatch position |

The site's own rules still apply on top: a show with every episode watched is Completed, a planned one with progress is Watching, and a completed one that is missing episodes is Watching.

**When a show is already here.** Nothing is removed, and the furthest progress wins. A status you set by hand stays unless you turn on "Use the list's status for them" in the summary. An automatic one stays if you've watched further here than the list says; otherwise it takes the list's. When both have the same number of episodes, the later change wins (MyAnimeList gives no dates, so there it is the list's). Importing the same list again changes nothing.

**Imported statuses are automatic,** so watching updates them as usual. An imported On hold or Dropped stays until you next watch or mark an episode of that show.

**Limits.** My shows and history hold up to 5,000 titles through an import. If a list is longer, the summary says how many won't fit and names them; shows being watched go in first and plans last. Files can be 10 MB, or 40 MB unpacked, and one with a DOCTYPE is refused. Scores, notes and tags are never stored.

## Accounts

Profile drawer → Account, or Log in at the top. A username and password, no email. An account carries a sync code (next section) from browser to browser, so shows, statuses and history are the same everywhere. Settings, searches and "Not interested" stay on each device. The code is `account.js`, `public/src/js/account.js` and `public/src/js/accountpanel.js`; the tables are in `migrations/0003_accounts.sql`.

- **Signing up** puts everything on the device into the account. If the device already syncs with a code, the account takes over that code, and other devices using it carry on. **Logging in** combines the device with the account.
- **Staying logged in.** The server sets an HttpOnly cookie for 400 days and renews it about once a day when the site is opened. If the browser clears localStorage but not cookies, the site restores everything on opening. Nothing is uploaded before the account's copy has been read. Clearing cookies too, or a private window, means logging in again.
- **Forgotten password.** The recovery code shown at sign-up sets a new one. Without both, nobody can get the account back.
- **Changing the password, using the recovery code and "Log out all other devices"** move the data to a new sync code and end every other session, so old codes stop working too. Each gives a new recovery code. Shows already on the other devices stay there.
- **Logging out** asks whether to keep or remove the shows on that device. They are only removed once everything has been uploaded.
- Accounts not used for 400 days are deleted.

**What the server has.** The browser turns the password into two values (PBKDF2-SHA-256, 600,000 rounds, salted with the username, then HKDF). One is sent and stored as a salted hash. The other is a key that never leaves the browser. The sync code is stored encrypted three ways: with that key, with one from the recovery code, and for each session with one from the token in its cookie, of which only a hash is stored. So the database alone can't open anything; someone who had it would have to guess passwords. It does show usernames, when they were last used and how many browsers are logged in. The running Worker does receive the token on each visit, so whoever controls the Worker's code could unlock an account when its owner visits.

**Limits.** Wrong guesses per 15 minutes: 6 for one name from one address, 20 from one address, 40 for one name. They are counted in D1 under hashes salted anew each day, never as addresses or names. Someone with many addresses can use up the last one; until it resets, logged-in browsers and the recovery code still work. New accounts: 10 a day per address, 300 in total.

If the tables are missing, the panel says accounts aren't available and the rest works. Don't change `ROUNDS` or the salt in `public/src/js/account.js`: every existing password would stop working.

## Sync between devices

Profile drawer → Sync between devices. Turning it on makes a private code; enter it on another device, or open the link there, and confirm. After that shows, statuses and watch history stay the same on all of them. Player defaults, appearance and searches stay on each device.

**When it syncs.** On load, when you return to the tab or reconnect, 3 seconds after a change, every 5 minutes while an episode plays, and when the page is hidden or closed. The page always works from local data, so everything still works offline or when sync is down.

**What is stored.** The code has 130 random bits and stays in the browser. Two separate keys are derived from it (HKDF-SHA-256): a credential, sent in the `Authorization` header, and an AES-256-GCM key that is never sent. The database holds one row per code: a SHA-256 of the credential, a version number, the compressed and encrypted data, and the day it was last used. No one with only the database can read it, and a lost code can't be recovered. Anyone with the code can read and change the data. Rows unused for 400 days are removed.

**How changes are combined** (`public/src/js/sync.js`). Every value has the time it last changed, and removed things stay as "removed at" for 400 days. Combining two copies takes the later of each value, so the order doesn't matter and an older copy can't undo a removal. "Watched" is kept apart from the position, so restarting a finished episode elsewhere doesn't unmark it. Each upload names the version it started from; if another device was first, the server refuses it and the browser combines the two and tries again. Linking a new device uses the same merge as importing a backup, so nothing on it is lost, even shows removed elsewhere.

**Ending it.** "Stop syncing on this device" keeps local data and the synced copy. "Delete my synced data" removes the synced copy; other devices stop the next time they sync and keep what they have.

**Limits.** An hour of watching is about 12 uploads, 12 rows written and 24 rows read. The free plan allows 100,000 Worker requests and 100,000 rows written a day. New codes are limited to 10 an hour per address (counted in memory, never stored) and 1,000 a day in total, and stop when the database reaches 400 MB. One code holds up to 1 MB of encrypted data; 5,000 imported titles take about 0.16 MB, and 500 titles with 60 saved positions each on top of that bring it to about 0.7 MB.

**Record format.** The record is written as format 2 when it has more than 500 titles of history or an imported On hold or Dropped, and as format 1 otherwise. Tabs still running a version from before list imports refuse format 2 and ask to be reloaded, because they would cut the history to 500 titles.

### One-time setup

Sync needs a Cloudflare D1 database. The live site already has one, and its id is in `wrangler.jsonc`. To run your own copy on another Cloudflare account, do this before deploying.

1. Create a D1 database named `kuroverse-sync` (dashboard: Storage & Databases → D1, or `npx wrangler d1 create kuroverse-sync`).
2. Put its id in `wrangler.jsonc` as `database_id`, replacing the one there.
3. Create the tables: run `npx wrangler d1 migrations apply kuroverse-sync --remote`, or paste the files in `migrations/` into the database's console, in order.
4. Push to `main`.

If the database or its tables are missing, the rest of the site works as usual and sync says it isn't available.

## New episode notifications

Profile drawer → New episode notifications. A notification comes about half an hour after a new episode of a show you are watching airs, even when the site is closed. Home also offers this, once ever, to someone watching a show that is still airing. The browser's own question only opens after a click.

- **Which shows.** Those marked Watching. "Planned shows too" adds planned ones that are airing or have new episodes. Each device has its own switch. At most 500 shows are sent per device, airing ones first.
- **Keeping the list current.** The browser sends its list 5 seconds after a change and when the page is hidden, whether the change came from you, sync, an import or a backup. A change made on another device counts here only after the site has been opened here.
- **How far ahead.** The browser also sends when the coming episodes air, for as many weeks as AniList lists, and asks AniList again on visits, at most every 3 hours. So notifications go on without a visit until those weeks run out, and an air time that changes counts after the next visit. Someone who doesn't open the site for months stops getting them; the panel says so.
- **Aired isn't the same as playable.** The time comes from AniList. Kuroto lists some sources even for episodes that haven't aired, so asking it wouldn't tell. The notification says the episode has aired and can take a few hours to be playable.
- **Fewer interruptions.** Several episodes become one notification. One you have already watched on that device is shown without sound, because browsers require every message to show something. If you are looking at the site, a line on the page is shown instead (not in Safari, which doesn't allow that).
- **Tapping it** opens the show's episodes in a tab that is already open, unless that tab is playing something.
- **iPhone and iPad** need iOS 16.4 or later and the site added to the Home Screen. The panel lists the steps.

### How it works

`wrangler.jsonc` runs the Worker once a minute. The Worker never asks AniList itself, because its requests there failed on the live site. Browsers send the air times of their own shows with their list (`PUT /api/push`), up to 600 episodes. What a browser sends only decides what that same browser is told. Each has a time when its next message is due, and a run sends to the browsers that are past theirs, up to 12. A browser's row notes what it was told before the message is sent. So nothing is announced twice, also when its air time changes, but if Cloudflare stops a run halfway, up to 6 messages are lost.

- Episodes more than 48 hours old are never announced, nor any that aired before the device or the show was added. After an outage each device gets one message for what it missed in that time.
- If a push service is busy or down, the message is tried again up to 5 times, after as long as it asks for or 5 minutes, then twice as long each time. If it says a subscription has ended, the row is deleted.
- If AniList doesn't answer the browser, the times from before stay, and it tries again after 5 minutes if the site is still open. Asking takes one request, which AniList counts as one per 50 shows.
- The Worker only ever connects to the push services of Google, Mozilla, Apple and Microsoft, over https, and doesn't follow redirects. The list is `SERVICES` in `push.js`. A browser with another push service can't turn notifications on.

### What the server stores

Per device, one row in `push_device`: the push subscription (its address at the push service and the two keys that go with it), the AniList ids, the time it was added, the day it was last heard from, and counters for limits. One row in `push_times` has the air times, the last episode announced of each show and when that show was added. No names, titles, history, IP addresses or sync code. Turning notifications off deletes both rows at once, or on the next visit if the server can't be reached. They are also deleted when the subscription ends, or when the device hasn't opened the site for 180 days. Besides that there is one row of counters and the site's key pair. `push_episode` is from an earlier version and no longer used.

Changing or deleting a row needs the subscription's own secret, which only that browser and this server have. Messages are encrypted for the browser (RFC 8291), so the push service can see when one is sent but not what it says.

**The site's key pair** (VAPID, RFC 8292) is made by the Worker the first time it is needed and kept in D1, so there is no secret to set up. The private key is never in an answer or a log. The tradeoff: anyone who can read the database has it together with the subscriptions, and could send notifications to those devices. As a Worker secret it would be kept apart from them. To replace it, run `DELETE FROM push_key` in the database's console. Each browser subscribes again when it next reports in, which is at most a week later if the site is opened, and gets nothing until then. The contact given to push services is the site's address.

### Limits

| | |
| --- | --- |
| Devices | 2,000, and 300 new ones a day. After that, turning it on says no more can be added; the others carry on |
| Shows per device | 500, with air times for the 200 airing first and 600 episodes |
| Messages | Up to 12 a minute, 17,000 a day. An episode that 100 devices follow takes about 10 minutes, one that all 2,000 follow about 3 hours. What takes longer than 48 hours is dropped |
| AniList | Nothing from the Worker. Each browser asks at most once in 3 hours, plus when shows are added |
| D1, nothing to send | 2 rows read a minute, about 3,000 a day, and none written |
| D1, per message | About 3 rows read and 2 written: at most 35,000 written a day |
| D1, per change of air times | About 5 rows read and 2 written |

The free plan allows 5 million rows read and 100,000 written a day, shared with sync, and 5 scheduled triggers per account; this uses one. A scheduled run may use 10 ms of CPU. If the Worker's logs show "Exceeded CPU", set `CHUNKS` in `push.js` to 1, which halves the messages per minute. When D1's allowance is used up, notifications stop until midnight UTC, along with sync.

Per address, counted in memory and never stored: 60 requests a minute, 5 test notifications a minute and 10 new devices an hour. A device can save 40 changes to its list and 40 to its air times a day.

### Setting it up

The tables are in `migrations/0002_push.sql` and `migrations/0004_push_times.sql`. Create them once:

```
npx wrangler d1 migrations apply kuroverse-sync --remote
```

or paste those files into the database's console. It can be done before or after deploying. Until then the panel says notifications aren't available, Home doesn't offer them, and everything else works. With only the first file, notifications can be turned on and tested, but no episodes are announced. Devices that already have notifications on send their air times on their next visit.

### Turning notifications off

- **For everyone, for now:** set `"PUSH"` to `"off"` in `wrangler.jsonc` and push to `main`. Nothing is sent and nobody can turn them on. Devices can still delete their data. The tables stay, so `"on"` resumes, without announcing anything older than 48 hours.
- **To stop the scheduled runs as well:** change `"crons"` to `[]`. Don't delete the `triggers` block, because Wrangler then leaves the old schedule running.
- **To delete all of it:** after both, run `DROP TABLE push_times; DROP TABLE push_device; DROP TABLE push_episode; DROP TABLE push_key; DROP TABLE push_state;` in the database's console. To have them back later, paste both files there; the migrations command thinks it is done.

Before going back to a version of the site from before notifications, set `"crons"` to `[]` and deploy that first. Otherwise the schedule keeps calling a Worker that has nothing to run, which does no harm but logs an error every minute.

## Watch together

In the player, press the people button at the top and choose Start a room, then send the link or the code. Whoever opens it gets the same episode at the same moment. No account is needed, and a name is optional. Up to 8 people fit in a room.

**What is shared.** The episode, play, pause and jumps. Everyone can control playback, or the host can set "Only the host". If the host leaves, whoever has been there longest takes over; if their connection just drops, they have 30 seconds to come back first. A new episode starts once everyone has loaded it, or after 15 seconds. Auto next follows the host. Speed stays at normal and auto skip is off while in a room; Skip intro still works and moves everyone. Leaving keeps your video playing. Progress and sync work as usual.

**How well each source follows**

| Source | In a room |
| --- | --- |
| Direct HLS streams | Small differences are closed by playing up to 6% faster or slower, more than 1.5 seconds by a jump |
| MegaPlay | It has no speed control, so it jumps, and only when it is more than 2.5 seconds off. Shown as "About in time" |
| VidNest and other plain embeds | Can't follow. The player says so and offers to try a source that can |

If your browser doesn't let video start by itself, the player asks for one tap. If your phone pauses the video, the others keep watching and you can catch up. If the connection drops, the video plays on and the player rejoins by itself.

**Different versions.** Sources can differ in length or in when the intro starts. The room goes by time from the start and doesn't try to match scenes. If your version is at least 4 seconds longer or shorter than the host's, or its intro starts at least 3 seconds apart, the player says so and lets you shift your own video by a second at a time.

**How it works.** `rooms.js` keeps one line of state per room: the episode, playing or not, and the position at a moment on the server's clock. `public/src/js/together.js` measures its distance from that clock, works out where the video should be and steers the player there through `Player.remote`. Steering never sends anything to the room. Only what someone presses does, so a correction can't be mistaken for a press. When two people press at once, the order in which the server gets them decides. While everyone just watches, the only traffic is a ping every 40 seconds, answered without waking the room, and a clock check every 20 minutes.

**Privacy and limits.** A room holds the show, the episode, the position, and each person's name and status, never the source or stream address. The code has 50 random bits. It sits after the `#` in the link and travels in a WebSocket header, not in the address, so it stays out of ordinary request logs; logging that records request headers would include it. Rooms end after 12 hours, or 10 minutes after the last person left, and are then deleted. Per address, counted in memory and never stored: 20 new rooms an hour, 40 connections a minute, 10 wrong codes in 10 minutes. Messages are limited to 512 characters and about two a second per person.

**Free plan.** Each room is a Durable Object. The free plan allows 100,000 Durable Object requests a day (20 WebSocket messages count as one), 13,000 GB-seconds and 100,000 rows written. A two-hour film takes about 25 requests with 2 people and 70 with 6, so about 4,000 or 1,400 films a day. That counts on Cloudflare not charging for idle rooms, as its documentation says. If each message were charged for the 10 seconds until the room sleeps, it would be about 400 or 170. Past the limit, rooms say they aren't available until midnight UTC and the rest of the site carries on.

### Setup

Nothing to do by hand. `wrangler.jsonc` has the binding and the migration, and `npx wrangler deploy`, Cloudflare's default deploy command, creates everything on the next push to `main`. If the deploy command was changed to `npx wrangler versions upload`, change it back, because that one doesn't apply migrations.

### Turning rooms off

Once a deploy with rooms is live, Cloudflare can't roll back to a version from before it, and simply reverting the code will probably fail to deploy, because the `Room` class would be missing.

- **To turn rooms off:** delete only the `durable_objects` block in `wrangler.jsonc` and push. Keep `migrations`, `rooms.js` and its lines in `worker.js`. Rooms then say they aren't available; everything else works. Put the block back to turn them on again.
- **To remove them for good:** also remove the `Room` class and its export, and add `{ "tag": "v2", "deleted_classes": ["Room"] }` after the `v1` entry in `migrations`. This deletes all rooms.

## Installing it as an app

Phones: open the site and choose Install app (Android) or Share → Add to Home Screen (iPhone). Desktop Chrome and Edge show an install icon in the address bar.

`public/sw.js` is the service worker. When a page can't load because there is no connection, it shows an offline page with your unwatched and upcoming episodes. It also shows notifications. It stores no site files and ignores `/api/*`, other sites and video, so a new deploy always reaches people on their next load. Keep it that way when editing it.

## Player

`public/src/js/player.js` is one player for every source Kuroto returns:

- **One player.** It picks a source for you (Auto) and quietly moves to the next one if a source fails at startup or mid-episode, keeping your place. While that happens you only see "Loading episode N". The **Source** button under the video shows what is playing and why any other source was skipped, lets you pin a source, and has "Try another source".
- **Direct HLS streams** (HD sources) use the built-in controls: quality, audio language, subtitles (SRT/VTT/ASS), subtitle size/background/timing, speed, skip intro/outro, chapters on the seek bar, resume, auto next, PiP, theater mode, fullscreen, keyboard shortcuts (press `?`) and touch gestures.
- **Anivault** sources are added to the menu when they arrive, after Kuroto's and before the embeds. The player only waits for them when Kuroto has nothing, takes over 8 seconds, or the person picked Anivault before.
- **Subtitle languages** are worked out from the text of the files (`subs.js`) when tracks share a name, because Kuroto calls every track English. English dialogue is picked by itself; tracks with only signs and songs are named as such.
- **MegaPlay** plays under our own controls. Its frame takes no input, so its control bar stays hidden, and our play/pause, seek bar, ±10s, mute, fullscreen, theater, keyboard shortcuts, resume, Skip intro/outro (with the same times as the HD streams), auto skip and auto next drive it through its player API. If it reports a playback error, the player moves to the next source. If a phone blocks our play command, taps go through to the video until it starts. It has no API for volume level, speed, quality or subtitle choice, so those buttons are hidden for it.
- **Other embeds** (VidNest etc.) have no API, so they use their own controls; episode navigation, source choice and SUB/DUB still work around them.

Watch progress and player settings are saved in the browser's localStorage. While an episode sits paused, its position isn't saved again, so it can't overwrite a later one from another device.

## Local preview

```
npx wrangler d1 migrations apply kuroverse-sync --local   # once, for sync and notifications
npx wrangler dev
```

This uses a D1 database and rooms on your own machine, never the real ones. The scheduled run doesn't start by itself there; open `http://localhost:8787/cdn-cgi/handler/scheduled` to run it once.
