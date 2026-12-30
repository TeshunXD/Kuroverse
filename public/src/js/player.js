// Kuroverse player: one control surface over Kuroto's direct HLS streams and third-party embeds.
// On open every server is health-checked in parallel; the best healthy one plays, and any failure
// (startup, mid-episode error, stall) moves to the next server automatically.
const Player = (() => {
  const LANG_OF = { 'h-sub': 'sub', 's-sub': 'sub', 'sub': 'sub', 'e-sub': 'sub', 'dub': 'dub', 'e-dub': 'dub' };
  const TAG_OF = { 'h-sub': 'Direct · Hard sub', 's-sub': 'Direct · Soft sub', 'sub': 'Direct', 'dub': 'Direct · Dub' };
  // Embed order from testing real playback: MegaPlay and VidNest play most often; FlixCloud shares
  // the direct streams' backend; VidLink's URLs from Kuroto 404.
  const EMBED_RANK = [['megaplay', 0], ['vidnest', 1], ['flixcloud', 2], ['tryembed', 4], ['ani.pm', 5], ['vidlink', 6]];
  const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const SUB_SIZES = [['s', 'Small'], ['m', 'Medium'], ['l', 'Large'], ['xl', 'Extra large']];
  const REASONS = {
    key_blocked: 'Stream key is blocked upstream',
    manifest_unreachable: 'Stream is offline',
    playlist_unreachable: 'Stream is offline',
    bad_manifest: 'Stream is broken',
    timeout: 'Took too long to start',
    stalled: 'Playback stalled',
    unsupported: "Your browser can't play this stream",
    no_dub_audio: 'No English audio on this stream',
    flix_blocked: 'Same backend as the blocked HD streams',
    embed_error: 'Its player reported a playback error',
    keyLoadError: 'Stream key is blocked upstream',
    keyLoadTimeOut: 'Stream key timed out',
    manifestLoadError: 'Stream is offline',
    manifestLoadTimeOut: 'Stream timed out',
    manifestParsingError: 'Stream is broken',
    levelLoadError: 'Stream is offline',
    levelLoadTimeOut: 'Stream timed out',
    fragLoadError: 'Video data failed to load',
    fragLoadTimeOut: 'Video data timed out',
    bufferAppendError: 'Video data is corrupt',
    media_error: 'Video failed to decode',
    manual: 'Skipped',
  };

  const S = {
    open: false, token: 0, playToken: 0,
    animeId: null, media: null, ep: 1, episodes: [],
    servers: [], serverId: 0, lang: 'sub', current: null, mode: null,
    hls: null, payload: null, marks: {}, startAt: 0,
    started: false, ended: false, retries: { net: 0, media: 0 }, skipped: { intro: false, outro: false },
    subTracks: [], subIdx: -1, subWait: false, subCheck: null, subCtrl: null, subLoads: new Map(), cues: [], subsVisible: true, subDelay: 0, subKey: '',
    embedTime: null, lastSave: 0, timers: {}, waiters: new Set(),
    menu: null, epFilter: '', epRange: -1, scrub: null, raf: 0, lastSec: -1,
    applyingPrefs: false, blocked: false, failed: false, follow: false, pointerType: 'mouse', clickTimer: 0, lastTap: 0,
  };
  const el = {};
  const nativeChecks = new Map();
  const subCache = new Map();
  const epCache = new Map();
  let built = false;
  // Watch together (together.js) while in a room, else null. Its methods see what the user does first and return
  // true when they took care of it. What the room itself does goes through `remote`, which never calls them.
  let room = null;
  let hlsLoading = null;

  function loadHls() {
    if (window.Hls) return Promise.resolve();
    if (hlsLoading) return hlsLoading;
    hlsLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js';
      s.onload = resolve;
      s.onerror = () => { hlsLoading = null; reject(new Error('Failed to load HLS.js')); };
      document.head.appendChild(s);
    });
    return hlsLoading;
  }

  // ---------- helpers ----------
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = name => `<span class="material-symbols-rounded">${name}</span>`;
  const reasonText = r => REASONS[r] || (r ? String(r).replace(/_/g, ' ') : 'Failed');
  const isEnglish = t => /^en(g)?\b|english/i.test(`${t.lang || ''} ${t.name || ''}`.trim());
  const isJapanese = t => /^ja|^jp|jpn|japanese|native/i.test(`${t.lang || ''} ${t.name || ''}`.trim());

  function fmt(t) {
    if (!Number.isFinite(t) || t < 0) t = 0;
    t = Math.floor(t);
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }

  async function fetchWithTimeout(url, ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      return res.ok ? res : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchText(url, ms) {
    const res = await fetchWithTimeout(url, ms);
    if (!res) return null;
    try { return (await res.text()).replace(/^﻿/, ''); } catch { return null; }
  }

  function clearTimer(name) {
    clearTimeout(S.timers[name]);
    clearInterval(S.timers[name]);
    S.timers[name] = 0;
  }

  // ---------- DOM ----------
  function build() {
    if (built) return;
    built = true;
    const overlay = document.getElementById('playerOverlay');
    overlay.innerHTML = `
    <div class="kp" data-ref="root">
      <header class="kp-top">
        <button class="kp-icon" data-act="close" title="Back (Esc)" aria-label="Close player">${ic('arrow_back')}</button>
        <div class="kp-heading">
          <div class="kp-title" data-ref="title"></div>
          <div class="kp-subtitle" data-ref="subtitle"></div>
        </div>
        <button class="kp-icon kp-room-btn" data-room="panel" title="Watch together" aria-label="Watch together" aria-haspopup="dialog" aria-expanded="false">${ic('group')}</button>
        <div class="kp-seg" data-ref="langSeg" role="group" aria-label="Audio language">
          <button data-lang="sub">SUB</button><button data-lang="dub">DUB</button>
        </div>
        <button class="kp-icon kp-desktop" data-act="keys" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">${ic('keyboard')}</button>
      </header>
      <div class="kp-main">
        <div class="kp-col">
          <div class="kp-stage" data-ref="stage">
            <video data-ref="video" playsinline preload="auto"></video>
            <div class="kp-frame" data-ref="frame"></div>
            <div class="kp-subs" data-ref="subs"><div class="kp-subs-top" data-ref="subsTop"></div><div class="kp-subs-bottom" data-ref="subsBottom"></div></div>
            <div class="kp-flash" data-ref="flash"></div>
            <button class="kp-bigplay" data-act="play" data-ref="bigPlay" aria-label="Play">${ic('play_arrow')}</button>
            <button class="kp-skip" data-act="skip" data-ref="skip"></button>
            <div class="kp-resume" data-ref="resume">Resumed at <b data-ref="resumeAt"></b><button data-act="restart">Start over</button></div>
            <div class="kp-next" data-ref="nextCard">
              <div class="kp-next-label">Up next</div>
              <div class="kp-next-title" data-ref="nextTitle"></div>
              <div class="kp-next-actions">
                <button class="kp-btn kp-btn-accent" data-act="playNext">${ic('skip_next')} Play now <span data-ref="nextCount"></span></button>
                <button class="kp-btn" data-act="cancelNext">Cancel</button>
              </div>
            </div>
            <div class="kp-room-stage" id="roomStage"></div>
            <div class="kp-controls" data-ref="controls">
              <div class="kp-progress" data-ref="progress">
                <div class="kp-track">
                  <div class="kp-buffered" data-ref="buffered"></div>
                  <div class="kp-chapters" data-ref="chapters"></div>
                  <div class="kp-played" data-ref="played"></div>
                  <div class="kp-knob" data-ref="knob"></div>
                </div>
                <div class="kp-tip" data-ref="tip"></div>
              </div>
              <div class="kp-row">
                <button data-act="play" data-ref="playBtn" title="Play (k)" aria-label="Play">${ic('play_arrow')}</button>
                <button data-act="back10" title="Back 10s (j)" aria-label="Back 10 seconds">${ic('replay_10')}</button>
                <button data-act="fwd10" title="Forward 10s (l)" aria-label="Forward 10 seconds">${ic('forward_10')}</button>
                <button data-act="next" data-ref="nextBtn" title="Next episode (n)" aria-label="Next episode">${ic('skip_next')}</button>
                <div class="kp-vol">
                  <button data-act="mute" data-ref="muteBtn" title="Mute (m)" aria-label="Mute">${ic('volume_up')}</button>
                  <input type="range" min="0" max="1" step="0.01" data-ref="vol" aria-label="Volume">
                </div>
                <div class="kp-time"><span data-ref="cur">0:00</span><span class="kp-time-sep">/</span><span data-ref="dur">0:00</span></div>
                <div class="kp-spacer"></div>
                <button data-act="cc" data-ref="ccBtn" title="Subtitles (c)" aria-label="Subtitles">${ic('closed_caption')}</button>
                <button data-act="settings" data-ref="setBtn" title="Settings" aria-label="Settings">${ic('settings')}</button>
                <button data-act="pip" data-ref="pipBtn" title="Picture-in-picture (i)" aria-label="Picture-in-picture">${ic('picture_in_picture_alt')}</button>
                <button data-act="theater" class="kp-desktop" title="Theater mode (t)" aria-label="Theater mode">${ic('width_wide')}</button>
                <button data-act="fullscreen" data-ref="fsBtn" title="Fullscreen (f)" aria-label="Fullscreen">${ic('fullscreen')}</button>
              </div>
            </div>
            <div class="kp-menu" data-ref="menu"></div>
            <div class="kp-status" data-ref="status">
              <div class="kp-spinner"></div>
              <div class="kp-status-icon" data-ref="statusIcon"></div>
              <div class="kp-status-title" data-ref="statusTitle"></div>
              <div class="kp-status-text" data-ref="statusText"></div>
              <div class="kp-status-actions" data-ref="statusActions"></div>
            </div>
            <div class="kp-keys" data-ref="keys">
              <div class="kp-keys-card">
                <div class="kp-keys-head"><h3>Keyboard shortcuts</h3><button class="kp-icon" data-act="keys" aria-label="Close">${ic('close')}</button></div>
                <dl>
                  <dt>Space / K</dt><dd>Play / pause</dd>
                  <dt>← / →</dt><dd>Seek 5s</dd>
                  <dt>J / L</dt><dd>Seek 10s</dd>
                  <dt>↑ / ↓</dt><dd>Volume</dd>
                  <dt>M</dt><dd>Mute</dd>
                  <dt>F</dt><dd>Fullscreen</dd>
                  <dt>C</dt><dd>Subtitles on / off</dd>
                  <dt>S</dt><dd>Skip intro / outro</dd>
                  <dt>N / P</dt><dd>Next / previous episode</dd>
                  <dt>&lt; / &gt;</dt><dd>Slower / faster</dd>
                  <dt>0 – 9</dt><dd>Jump to 0% – 90%</dd>
                  <dt>T</dt><dd>Theater mode</dd>
                  <dt>I</dt><dd>Picture-in-picture</dd>
                  <dt>Esc</dt><dd>Close</dd>
                </dl>
              </div>
            </div>
          </div>
          <section class="kp-room" id="roomBar" aria-label="Watch together" hidden></section>
          <div class="kp-bar">
            <div class="kp-bar-nav">
              <button class="kp-btn" data-act="prev" data-ref="prevEp">${ic('skip_previous')}<span>Prev</span></button>
              <button class="kp-btn" data-act="next" data-ref="nextEp"><span>Next</span>${ic('skip_next')}</button>
            </div>
            <div class="kp-source" data-ref="source">
              <button class="kp-btn kp-src-btn" data-act="sourceMenu" data-ref="srcBtn" aria-haspopup="true" aria-expanded="false" title="Video source">
                ${ic('cell_tower')}<span class="kp-src-label" data-ref="srcLabel">Auto</span>${ic('expand_more')}
              </button>
              <div class="kp-src-menu" data-ref="srcMenu" role="menu" aria-label="Video source"></div>
            </div>
            <div class="kp-toggles">
              <label class="kp-toggle"><input type="checkbox" data-pref="autoNext"><span>Auto next</span></label>
              <label class="kp-toggle kp-skip-pref"><input type="checkbox" data-pref="autoSkipIntro"><span>Auto skip intro</span></label>
              <label class="kp-toggle kp-skip-pref"><input type="checkbox" data-pref="autoSkipOutro"><span>Auto skip outro</span></label>
            </div>
          </div>
        </div>
        <aside class="kp-eps">
          <div class="kp-eps-head">
            <h3>Episodes <span data-ref="epCount"></span></h3>
            <input type="search" placeholder="Search # or title" data-ref="epSearch" aria-label="Search episodes">
          </div>
          <div class="kp-ranges" data-ref="epRanges"></div>
          <div class="kp-ep-list" data-ref="epList"></div>
        </aside>
      </div>
      <div class="kp-room-panel" id="roomPanel" role="dialog" aria-label="Watch together" hidden></div>
    </div>`;
    overlay.querySelectorAll('[data-ref]').forEach(n => { el[n.dataset.ref] = n; });
    el.overlay = overlay;
    bindEvents();
  }

  // ---------- open / close ----------
  async function launch(animeId, ep) {
    build();
    animeId = Number(animeId);
    ep = Number(ep) || 1;
    if (room?.launch(animeId, ep)) return;
    saveProgressNow();
    const tok = ++S.token;
    const newAnime = S.animeId !== animeId;
    S.savedSpot = '';
    teardownPlayback();
    hideNextCard();
    closeMenu();

    S.animeId = animeId;
    S.ep = ep;
    S.servers = [];
    S.current = null;
    S.lang = Store.prefs.lang === 'dub' ? 'dub' : 'sub';
    S.subsVisible = !!Store.prefs.subsOn[S.lang];
    S.subDelay = 0;
    if (newAnime) {
      S.media = null;
      S.episodes = [];
      S.epFilter = '';
      el.epSearch.value = '';
      subCache.clear();
    }
    S.epRange = -1;

    if (!S.open) {
      S.open = true;
      el.overlay.classList.add('open');
      document.body.style.overflow = 'hidden';
      el.root.classList.toggle('kp-theater', !!Store.prefs.theater);
      syncToggles();
      startLoop();
      document.dispatchEvent(new CustomEvent('player:open'));
    }

    renderHeader();
    renderLang();
    renderServers();
    renderEpisodes();
    updateEpNav();
    setStatus('loading', `Loading episode ${ep}`, '');

    const mediaP = (S.media ? Promise.resolve(S.media) : Store.cached(`detail-${animeId}`, () => AL.getById(animeId))).catch(() => null);
    const epsP = loadEpisodes(animeId);
    const watchP = Kuroto.watch(animeId, ep);
    const extraP = Kuroto.anivault(animeId, ep);
    const wait = ms => new Promise(r => setTimeout(r, ms));

    mediaP.then(m => {
      if (tok !== S.token || !m) return;
      S.media = m;
      renderHeader();
      renderEpisodes();
      updateEpNav();
      setupMediaSession();
    });
    epsP.then(list => {
      if (tok !== S.token || !list.length) return;
      S.episodes = list;
      renderEpisodes();
      renderHeader();
      updateEpNav();
      setupMediaSession();
    });

    // Kuroto comes first. Anivault's sources join the menu when they arrive, and are only waited for when Kuroto has
    // nothing, is very slow, or lacks what this person picked.
    const first = await Promise.race([watchP, wait(8000).then(() => extraP).then(d => d || watchP)]);
    if (tok !== S.token) return;
    S.servers = buildServers(first);
    if (!S.servers.length) S.servers = buildServers(await extraP);
    if (tok !== S.token) return;
    if (!S.servers.length) S.servers = buildServers(await watchP);
    if (tok !== S.token) return;
    if (!S.servers.length) {
      S.failed = true;
      renderServers();
      setStatus('error', `No servers for episode ${ep}`,
        first ? "The streaming API didn't return any sources for this episode." : "Couldn't reach the streaming API. Check your connection and retry.",
        [{ act: 'retry', label: 'Retry', primary: true }]);
      return;
    }
    if (/^anivault/i.test(Store.prefs.preferred[S.lang]) || !S.servers.some(s => s.lang === S.lang)) {
      const more = await Promise.race([extraP, wait(6000)]);
      if (tok !== S.token) return;
      S.servers.push(...newServers(more));
    }
    if (!S.servers.some(s => s.lang === S.lang)) S.lang = S.lang === 'sub' ? 'dub' : 'sub';
    S.subsVisible = !!Store.prefs.subsOn[S.lang];
    renderLang();
    renderServers();
    setStatus('loading', `Loading episode ${ep}`, '');
    runHealthChecks(tok);

    [watchP, extraP].forEach(p => p.then(d => { if (tok === S.token) addServers(d, tok); }));
    begin(tok);
  }

  // Start the best source for this episode, where it was left.
  async function begin(tok) {
    const pick = await pickServer(tok, S.lang);
    if (tok !== S.token) return;
    if (!pick) { allFailed(); return; }
    const saved = Store.epProgress(S.animeId, S.ep);
    // Resume unless barely started or already into the credits.
    const startAt = saved && saved.t > 10 && saved.t < saved.d - Math.min(90, saved.d * 0.1) ? saved.t : 0;
    play(pick, { startAt, resumed: startAt > 0 });
  }

  function close() {
    if (!S.open) return;
    saveProgressNow();
    S.token++;
    teardownPlayback();
    hideNextCard();
    closeMenu();
    toggleKeys(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    S.open = false;
    el.overlay.classList.remove('open');
    document.body.style.overflow = '';
    cancelAnimationFrame(S.raf);
    S.raf = 0;
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.metadata = null; } catch {}
    }
    document.dispatchEvent(new CustomEvent('player:close'));
  }

  function escape() {
    if (el.keys?.classList.contains('show')) { toggleKeys(false); return; }
    if (el.source?.classList.contains('open')) { closeSrcMenu(); el.srcBtn.focus(); return; }
    if (S.menu) { closeMenu(); return; }
    if (el.nextCard?.classList.contains('show')) { hideNextCard(); return; }
    close();
  }

  // ---------- data ----------
  async function loadEpisodes(animeId) {
    if (epCache.has(animeId)) return epCache.get(animeId);
    const list = Kuroto.normalizeEpisodes(await Kuroto.episodes(animeId));
    if (list.length) epCache.set(animeId, list);
    return list;
  }

  // Episode numbers come from AniList (Kuroto's list can have gaps on long series); Kuroto adds titles and thumbnails.
  function episodeList() {
    const m = S.media;
    const known = S.episodes.filter(e => Number.isInteger(e.number));
    const kurotoMax = known.length ? known[known.length - 1].number : 0;
    const next = m?.nextAiringEpisode?.episode || null;
    let total;
    if (m?.episodes) total = m.episodes;
    else if (m) total = Math.max(kurotoMax, next ? next - 1 : 0);
    else total = kurotoMax;
    total = Math.max(total, S.ep, 1);
    const byNum = new Map(known.map(e => [e.number, e]));
    const now = Date.now();
    return Array.from({ length: total }, (_, i) => {
      const n = i + 1;
      const e = byNum.get(n) || { number: n, title: '', thumbnail: '', filler: false, recap: false, airDate: '' };
      const air = e.airDate ? Date.parse(e.airDate) : NaN;
      const upcoming = next != null ? n >= next : Number.isFinite(air) && air > now + 86400000;
      return upcoming === !!e.upcoming ? e : { ...e, upcoming };
    });
  }

  function buildServers(data) {
    const out = [];
    if (!data || typeof data !== 'object' || Array.isArray(data)) return out;
    let n = S.serverId;
    for (const [cat, group] of Object.entries(data)) {
      if (!group || typeof group !== 'object') continue;
      const lang = LANG_OF[cat] || (/dub/i.test(cat) ? 'dub' : 'sub');
      for (const [name, url] of Object.entries(group)) {
        if (typeof url !== 'string') continue;
        if (url.startsWith('/e/')) {
          const payload = Kuroto.decode(url);
          if (!payload) continue;
          out.push({ id: 's' + n++, kind: 'native', lang, cat, name, label: name, tag: TAG_OF[cat] || 'Direct', payload, stream: Kuroto.abs(payload.stream), health: payload.type === 'mp4' ? 'unknown' : 'pending', reason: '' });
        } else if (/^https:\/\//i.test(url)) {
          out.push({ id: 's' + n++, kind: 'embed', lang, cat, name, label: name, tag: 'Embed', url, bridge: bridgeOf(url), health: 'unknown', reason: '' });
        }
      }
    }
    S.serverId = n;
    return out;
  }

  const newServers = data => buildServers(data).filter(s => !S.servers.some(x => x.lang === s.lang && x.name === s.name && x.cat === s.cat));

  // Sources that arrive after the first ones.
  function addServers(data, tok) {
    const more = newServers(data);
    if (!more.length) return;
    S.servers.push(...more);
    renderLang();
    renderServers();
    runHealthChecks(tok);
    if (S.failed && more.some(s => s.lang === S.lang)) {
      S.failed = false;
      setStatus('loading', `Loading episode ${S.ep}`, '');
      begin(tok);
    }
  }

  function ordered(lang) {
    const pref = (Store.prefs.preferred[lang] || '').toLowerCase();
    const rank = s => {
      if (S.follow && room && !canFollow(s)) return 50;
      if (pref && s.name.toLowerCase() === pref && s.health !== 'dead') return -1;
      if (s.kind === 'native') return !/^anivault/i.test(s.name) ? 0 : s.payload.type === 'mp4' ? 2 : 1;
      const name = s.name.toLowerCase();
      const hit = EMBED_RANK.find(([k]) => name.includes(k));
      return 10 + (hit ? hit[1] : 3);
    };
    return S.servers.filter(s => s.lang === lang).map((s, i) => ({ s, i, r: rank(s) }))
      .sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.s);
  }

  // ---------- health checks ----------
  function checkNative(streamUrl) {
    if (nativeChecks.has(streamUrl)) return nativeChecks.get(streamUrl);
    const p = (async () => {
      const master = await fetchText(streamUrl, 9000);
      if (master == null) return { ok: false, reason: 'manifest_unreachable', audio: [] };
      if (!master.startsWith('#EXTM3U')) return { ok: false, reason: 'bad_manifest', audio: [] };
      const audio = (master.match(/#EXT-X-MEDIA:[^\n]*TYPE=AUDIO[^\n]*/g) || []).map(line => ({
        lang: /LANGUAGE="([^"]*)"/.exec(line)?.[1] || '',
        name: /NAME="([^"]*)"/.exec(line)?.[1] || '',
      }));
      let media = master, mediaUrl = streamUrl;
      if (master.includes('#EXT-X-STREAM-INF')) {
        const lines = master.split(/\r?\n/);
        const at = lines.findIndex(l => l.startsWith('#EXT-X-STREAM-INF'));
        const uri = lines.slice(at + 1).find(l => l.trim() && !l.startsWith('#'));
        if (!uri) return { ok: false, reason: 'bad_manifest', audio };
        mediaUrl = new URL(uri.trim(), streamUrl).href;
        media = await fetchText(mediaUrl, 9000);
        if (media == null || !media.startsWith('#EXTM3U')) return { ok: false, reason: 'playlist_unreachable', audio };
      }
      const key = /#EXT-X-KEY:[^\n]*METHOD=AES-128[^\n]*URI="([^"]+)"/.exec(media);
      if (key) {
        const res = await fetchWithTimeout(new URL(key[1], mediaUrl).href, 9000);
        let size = 0;
        try { size = res ? (await res.arrayBuffer()).byteLength : 0; } catch {}
        if (size !== 16) return { ok: false, reason: 'key_blocked', audio };
      }
      return { ok: true, reason: '', audio };
    })();
    nativeChecks.set(streamUrl, p);
    // Let a failing stream be re-checked later instead of remembering the failure forever.
    p.then(r => { if (!r.ok) setTimeout(() => nativeChecks.delete(streamUrl), 60000); });
    return p;
  }

  function runHealthChecks(tok) {
    for (const s of S.servers.filter(x => x.kind === 'native' && x.health === 'pending' && !x.checking)) {
      s.checking = true;
      checkNative(s.stream).then(r => {
        if (tok !== S.token || s.health !== 'pending') return;
        if (r.ok && s.lang === 'dub' && r.audio.length && !r.audio.some(isEnglish)) {
          s.health = 'dead'; s.reason = 'no_dub_audio';
        } else {
          s.health = r.ok ? 'ok' : 'dead';
          s.reason = r.reason;
        }
        s.audio = r.audio;
        applyFlixRule();
        onHealth();
      });
    }
  }

  // Embeds can't be checked ahead of time (they answer server checks differently from browsers), but
  // FlixCloud embeds run on the same backend as the direct streams: when those keys are blocked, so are they.
  function applyFlixRule() {
    const flixNative = S.servers.filter(s => s.kind === 'native' && /flixcloud/i.test(s.stream));
    if (!flixNative.length || flixNative.some(s => s.health !== 'dead' || s.reason !== 'key_blocked')) return;
    for (const s of S.servers) {
      if (s.kind === 'embed' && /flixcloud/i.test(s.name) && s.health === 'unknown') { s.health = 'dead'; s.reason = 'flix_blocked'; }
    }
  }

  function onHealth() {
    renderServers();
    S.waiters.forEach(fn => fn(false));
  }

  // Resolves to the first usable server in priority order, waiting only on servers ranked above it.
  function pickServer(tok, lang) {
    return new Promise(resolve => {
      let finished = false;
      const finish = s => {
        if (finished) return;
        finished = true;
        S.waiters.delete(check);
        clearTimeout(timer);
        resolve(tok === S.token ? s : null);
      };
      const check = force => {
        if (tok !== S.token) return finish(null);
        const list = ordered(lang);
        for (const s of list) {
          if (s.health === 'dead' || s.health === 'failed') continue;
          if (s.health === 'pending' && !force) return;
          return finish(s);
        }
        finish(null);
      };
      const timer = setTimeout(() => check(true), 10000);
      S.waiters.add(check);
      check(false);
    });
  }

  // ---------- playback ----------
  function parseMark(m) {
    return m && Number.isFinite(+m.start) && Number.isFinite(+m.end) && +m.end > +m.start
      ? { start: +m.start, end: +m.end, title: String(m.title || '') } : null;
  }
  // MegaPlay serves the same encode as the HD-1/HD-2 streams, so their intro/outro times line up with it.
  function marksFor(lang) {
    const src = S.servers.filter(x => x.kind === 'native' && x.lang === lang && x.payload)
      .sort((a, b) => (/^HD-/i.test(b.name) ? 1 : 0) - (/^HD-/i.test(a.name) ? 1 : 0))[0];
    return src ? { intro: parseMark(src.payload.intro), outro: parseMark(src.payload.outro) } : {};
  }

  function play(server, opts = {}) {
    if (room) opts = { startAt: room.startAt(opts.startAt || 0) };
    teardownPlayback();
    hideNextCard();
    S.current = server;
    S.started = false;
    S.ended = false;
    S.retries = { net: 0, media: 0 };
    S.skipped = { intro: false, outro: false };
    S.startAt = opts.startAt || 0;
    renderServers();
    const ptok = S.playToken;
    if (server.kind === 'native') playNative(server, ptok, opts);
    else playEmbed(server, ptok, opts);
  }

  async function playNative(s, ptok, opts) {
    S.mode = 'native';
    el.root.classList.add('is-native');
    el.root.classList.remove('is-embed');
    S.payload = s.payload;
    S.marks = { intro: parseMark(s.payload.intro), outro: parseMark(s.payload.outro) };
    el.root.classList.toggle('has-marks', !!(S.marks.intro || S.marks.outro));
    setStatus('loading', `Loading episode ${S.ep}`, '');
    loadSubtitles(s.payload.subs);
    applyMediaPrefs();
    if (opts.resumed) showResume(S.startAt);

    S.timers.startup = setTimeout(() => { if (ptok === S.playToken) fail(s, 'timeout'); }, 25000);
    const v = el.video;
    if (s.payload.type !== 'mp4') {
      try { await loadHls(); } catch { /* fall through to native check */ }
    }
    if (ptok !== S.playToken) return;
    if (window.Hls && Hls.isSupported() && s.payload.type !== 'mp4') {
      const policy = (ttfb, total, retries) => ({
        default: {
          maxTimeToFirstByteMs: ttfb, maxLoadTimeMs: total,
          timeoutRetry: { maxNumRetry: retries, retryDelayMs: 0, maxRetryDelayMs: 0 },
          errorRetry: { maxNumRetry: retries, retryDelayMs: 1000, maxRetryDelayMs: 4000 },
        },
      });
      const hls = new Hls({
        enableWorker: true,
        maxBufferLength: 30, maxMaxBufferLength: 120, backBufferLength: 90,
        startPosition: S.startAt > 0 ? S.startAt : -1,
        manifestLoadPolicy: policy(10000, 20000, 1),
        playlistLoadPolicy: policy(10000, 20000, 2),
        keyLoadPolicy: policy(8000, 15000, 1),
        fragLoadPolicy: policy(10000, 60000, 3),
      });
      S.hls = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (ptok !== S.playToken) return;
        if (!applyAudioLang() && S.lang === 'dub' && hls.audioTracks.length > 1) { fail(s, 'no_dub_audio'); return; }
        applyQualityPref();
        refreshMenu();
        tryPlay(ptok);
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => { if (ptok === S.playToken) { applyAudioLang(); refreshMenu(); } });
      hls.on(Hls.Events.LEVEL_SWITCHED, () => { if (ptok === S.playToken) refreshMenu(); });
      hls.on(Hls.Events.ERROR, (_, d) => onHlsError(s, d, ptok));
      hls.loadSource(s.stream);
      hls.attachMedia(v);
    } else if (s.payload.type === 'mp4' || v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = s.stream;
      v.addEventListener('loadedmetadata', () => {
        if (ptok !== S.playToken) return;
        if (S.startAt > 0) v.currentTime = S.startAt;
        applyAudioLang();
        tryPlay(ptok);
      }, { once: true });
    } else {
      fail(s, 'unsupported');
    }
  }

  function onHlsError(s, d, ptok) {
    if (ptok !== S.playToken || !d.fatal) return;
    const hls = S.hls;
    if (S.started && d.type === Hls.ErrorTypes.NETWORK_ERROR && !/^key/.test(d.details) && S.retries.net < 1) {
      S.retries.net++;
      hls.startLoad();
      return;
    }
    if (d.type === Hls.ErrorTypes.MEDIA_ERROR && S.retries.media < 2) {
      if (S.retries.media === 1) hls.swapAudioCodec();
      S.retries.media++;
      hls.recoverMediaError();
      return;
    }
    fail(s, d.details || (d.type === Hls.ErrorTypes.MEDIA_ERROR ? 'media_error' : 'failed'));
  }

  function playEmbed(s, ptok, opts = {}) {
    S.mode = 'embed';
    el.root.classList.add('is-embed');
    el.root.classList.remove('is-native');
    el.root.classList.toggle('is-bridged', !!s.bridge);
    S.payload = null;
    S.marks = s.bridge ? marksFor(s.lang) : {};
    el.root.classList.toggle('has-marks', !!(S.marks.intro || S.marks.outro));
    S.embedReady = false;
    S.embedMuted = false;
    S.embedMoved = false;
    S.embedPaused = false;
    S.pendingSeek = s.bridge && S.startAt > 5 ? S.startAt : 0;
    setStatus('loading', `Loading episode ${S.ep}`, '');
    const f = document.createElement('iframe');
    f.src = s.url;
    f.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media; screen-wake-lock';
    f.allowFullscreen = true;
    f.title = `${s.label} player`;
    // Linked players count as started once they report ready; others once the frame loads.
    if (!s.bridge) f.addEventListener('load', () => { if (ptok === S.playToken) embedStarted(); });
    S.timers.startup = setTimeout(() => { if (ptok === S.playToken) fail(s, 'timeout'); }, 20000);
    el.frame.appendChild(f);
  }

  function tryPlay(ptok) {
    if (room?.waiting()) return;
    playVideo(ptok);
  }

  function playVideo(ptok) {
    S.blocked = false;
    const p = el.video.play();
    if (p && p.catch) {
      p.catch(err => {
        if (ptok !== S.playToken) return;
        if (err && err.name === 'NotAllowedError') {
          S.blocked = true;
          if (S.started) setStatus(null);
          el.root.classList.add('is-paused');
        }
      });
    }
  }

  function fail(s, reason) {
    if (s !== S.current) return;
    const at = currentTime() || S.startAt;
    s.health = 'failed';
    s.reason = reason;
    teardownPlayback();
    const next = ordered(S.lang).find(x => x !== s && x.health !== 'dead' && x.health !== 'failed');
    renderServers();
    if (!next) { allFailed(); return; }
    // Move on quietly; the source menu shows what failed and why.
    setStatus('loading', `Loading episode ${S.ep}`, '');
    const tok = S.token, ptok = S.playToken;
    setTimeout(() => {
      if (tok === S.token && ptok === S.playToken) play(next, { startAt: at });
    }, 250);
  }

  function allFailed() {
    S.current = null;
    S.failed = true;
    renderServers();
    const other = S.lang === 'sub' ? 'dub' : 'sub';
    const actions = [{ act: 'retry', label: 'Try again', primary: true }];
    if (S.servers.some(s => s.lang === other && s.health !== 'dead' && s.health !== 'failed')) {
      actions.push({ act: 'otherLang', label: `Try ${other.toUpperCase()} instead` });
    }
    setStatus('error', `Episode ${S.ep} won't play right now`,
      'None of the sources could play it. They often recover within a few minutes. Try again, or pick a source from the Source menu below.', actions);
  }

  function teardownPlayback() {
    S.playToken++;
    S.failed = S.blocked = false;
    ['startup', 'stall', 'resume', 'tapthrough'].forEach(clearTimer);
    if (S.hls) {
      try { S.hls.destroy(); } catch {}
      S.hls = null;
    }
    const v = el.video;
    if (v) {
      try { v.pause(); } catch {}
      if (v.getAttribute('src') || v.src) {
        v.removeAttribute('src');
        try { v.load(); } catch {}
      }
    }
    if (el.frame) el.frame.innerHTML = '';
    S.mode = null;
    S.started = false;
    S.payload = null;
    S.marks = {};
    S.cues = [];
    S.subTracks = [];
    S.subIdx = -1;
    S.subWait = false;
    S.subCheck = null;
    S.subCtrl?.abort();
    S.subLoads.clear();
    S.subKey = '';
    S.embedTime = null;
    S.embedReady = false;
    S.pendingSeek = 0;
    S.shownDur = null;
    S.scrub = null;
    if (el.root) {
      el.root.classList.remove('is-native', 'is-embed', 'is-bridged', 'is-linked', 'needs-tap', 'has-marks', 'is-paused', 'is-buffering');
      el.skip.classList.remove('show');
      el.resume.classList.remove('show');
      el.subsTop.textContent = '';
      el.subsBottom.textContent = '';
      el.chapters.innerHTML = '';
      el.played.style.width = '0%';
      el.buffered.style.width = '0%';
      el.knob.style.left = '0%';
      el.cur.textContent = '0:00';
      el.dur.textContent = '0:00';
    }
    closeMenu();
  }

  function switchServer(s, manual) {
    if (!s) return;
    if (manual) {
      Store.setPref('preferred', { ...Store.prefs.preferred, [s.lang]: s.name });
      if (s.health === 'failed' || s.health === 'dead') { s.health = 'unknown'; s.reason = ''; }
    }
    const at = currentTime() || S.startAt;
    if (manual) S.follow = false;
    if (s.lang !== S.lang) {
      S.lang = s.lang;
      Store.setPref('lang', s.lang);
      S.subsVisible = !!Store.prefs.subsOn[s.lang];
      renderLang();
    }
    play(s, { startAt: at });
  }

  function nextServer() {
    const list = ordered(S.lang).filter(s => s.health !== 'dead' && s.health !== 'failed');
    if (!list.length) { toast('No other sources to try'); return; }
    const i = list.indexOf(S.current);
    const next = list[(i + 1) % list.length];
    if (next === S.current) { toast('This is the only working source'); return; }
    closeSrcMenu();
    switchServer(next, true);
  }

  function setLang(lang) {
    if (lang === S.lang || !S.servers.length) {
      if (!S.servers.length) { Store.setPref('lang', lang); S.lang = lang; renderLang(); }
      return;
    }
    if (!S.servers.some(s => s.lang === lang)) { toast(`No ${lang === 'dub' ? 'dub' : 'sub'} sources for this episode`); return; }
    Store.setPref('lang', lang);
    S.lang = lang;
    S.subsVisible = !!Store.prefs.subsOn[lang];
    if (S.subsVisible && S.subIdx < 0 && S.subTracks.length) autoSub();
    renderLang();
    renderCC();

    // Same direct stream carries both audio tracks: switch audio in place without reloading.
    const cur = S.current;
    if (cur && cur.kind === 'native' && S.started) {
      const twin = S.servers.find(s => s.kind === 'native' && s.lang === lang && s.stream === cur.stream && s.health !== 'dead');
      if (twin && audioTracks().some(lang === 'dub' ? isEnglish : isJapanese)) {
        S.current = twin;
        applyAudioLang();
        renderServers();
        toast(lang === 'dub' ? 'English audio' : 'Japanese audio');
        return;
      }
    }
    const at = currentTime();
    teardownPlayback();
    S.current = null;
    renderServers();
    setStatus('loading', `Loading ${lang === 'dub' ? 'English dub' : 'subtitled version'}`, '');
    const tok = S.token;
    pickServer(tok, lang).then(s => {
      if (tok !== S.token || S.lang !== lang) return;
      if (s) play(s, { startAt: at }); else allFailed();
    });
  }

  function retryAll() {
    nativeChecks.clear();
    launch(S.animeId, S.ep);
  }

  // ---------- audio / quality / subtitles ----------
  function audioTracks() {
    if (S.hls) return S.hls.audioTracks.map((t, i) => ({ i, lang: t.lang, name: t.name }));
    const list = el.video.audioTracks;
    if (!list) return [];
    return Array.from(list, (t, i) => ({ i, lang: t.language, name: t.label }));
  }

  // Selects the track for the current SUB/DUB mode. Returns false when no matching track exists.
  function applyAudioLang() {
    const tracks = audioTracks();
    if (tracks.length < 2) return tracks.length > 0 || S.lang === 'sub';
    const want = tracks.find(S.lang === 'dub' ? isEnglish : isJapanese);
    if (!want) return false;
    if (S.hls) {
      if (S.hls.audioTrack !== want.i) S.hls.audioTrack = want.i;
    } else if (el.video.audioTracks) {
      Array.from(el.video.audioTracks).forEach((t, i) => { t.enabled = i === want.i; });
    }
    return true;
  }

  function setAudio(i) {
    if (S.hls) S.hls.audioTrack = i;
    else if (el.video.audioTracks) Array.from(el.video.audioTracks).forEach((t, k) => { t.enabled = k === i; });
    refreshMenu();
  }

  function levels() {
    if (!S.hls) return [];
    return S.hls.levels.map((l, i) => ({ i, height: l.height || 0, bitrate: l.bitrate || 0 }));
  }

  function applyQualityPref() {
    if (!S.hls) return;
    const want = Store.prefs.quality;
    const lv = want > 0 ? levels().find(l => l.height === want) : null;
    S.hls.currentLevel = lv ? lv.i : -1;
  }

  function setQuality(i) {
    if (!S.hls) return;
    S.hls.currentLevel = i;
    Store.setPref('quality', i < 0 ? -1 : (S.hls.levels[i]?.height || -1));
    refreshMenu();
  }

  function qualityLabel() {
    if (!S.hls || !S.hls.levels.length) return 'Auto';
    const cur = S.hls.levels[S.hls.currentLevel];
    const h = cur?.height ? `${cur.height}p` : '';
    return S.hls.autoLevelEnabled ? `Auto${h ? ` (${h})` : ''}` : (h || 'Auto');
  }

  function subExt(url) {
    try {
      const outer = new URL(url);
      const inner = outer.searchParams.get('url');
      const path = inner ? new URL(inner).pathname : outer.pathname;
      return (/\.([a-z0-9]+)$/i.exec(path)?.[1] || '').toLowerCase();
    } catch {
      return '';
    }
  }

  // Kuroto calls every track English, whatever is in it. So when tracks share a name, or there is only one, the text
  // of the files decides: which language, and whether it holds the dialogue or only signs and songs.
  const UNKNOWN = 'Unknown language';
  const SIGNS = ' (signs and songs)';
  const BIG_SUB = 3e6; // some files hold 40 MB of animated signs; only the start of those is read to identify them

  function loadSubtitles(list) {
    const tracks = (Array.isArray(list) ? list : [])
      .filter(t => t && typeof t.url === 'string')
      .map((t, i) => {
        const url = Kuroto.abs(t.url);
        const name = String(t.label || t.lang || `Track ${i + 1}`);
        return { i, url, name, label: name, given: name, ext: subExt(url), def: !!t.default, file: Subs.file(url), full: true, info: null };
      })
      .filter(t => t.ext !== 'sup'); // pictures, not text
    tracks.forEach((t, i) => {
      t.i = i;
      t.pending = tracks.length === 1 || tracks.some(x => x !== t && x.given === t.given);
      t.shared = t.pending && tracks.length > 1;
      if (t.shared) t.name = t.label = UNKNOWN;
    });
    S.subTracks = tracks;
    S.subIdx = -1;
    S.subWait = false;
    S.subCheck = null;
    S.subCtrl = new AbortController();
    S.cues = [];
    renderCC();
    if (tracks.length && S.subsVisible) autoSub();
  }

  async function readSub(track, whole) {
    const ctrl = new AbortController(), outer = S.subCtrl.signal;
    const stop = () => ctrl.abort();
    const timer = setTimeout(stop, whole ? 120000 : 30000);
    outer.addEventListener('abort', stop, { once: true });
    try {
      const res = await fetch(track.url, { signal: ctrl.signal });
      if (!res.ok) throw new Error('load');
      const max = whole || !res.body ? Infinity : +res.headers.get('content-length') > BIG_SUB ? BIG_SUB / 6 : BIG_SUB;
      let text = '', size = 0, partial = false;
      if (max === Infinity) text = await res.text();
      else {
        const reader = res.body.getReader(), dec = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += dec.decode(value, { stream: true });
          size += value.length;
          if (size > max) { partial = true; reader.cancel().catch(() => {}); break; }
        }
      }
      const cues = Subs.parse(text.replace(/^\uFEFF/, ''), track.ext ? '.' + track.ext : '');
      return { cues, partial, ...Subs.inspect(cues) };
    } finally {
      clearTimeout(timer);
      outer.removeEventListener('abort', stop);
    }
  }

  // The HD servers list the same files on different hosts, so what was read is kept by path.
  function loadSub(track, whole) {
    const key = track.file.path || track.url;
    const had = subCache.get(key);
    if (had && !(whole && had.partial)) return Promise.resolve(had);
    const id = key + (whole ? '|whole' : '');
    if (!S.subLoads.has(id)) {
      const loads = S.subLoads, ptok = S.playToken;
      const p = readSub(track, whole).then(info => { subCache.set(key, info); return info; })
        .finally(() => { if (ptok === S.playToken) loads.delete(id); });
      loads.set(id, p);
    }
    return S.subLoads.get(id);
  }

  // Reads the tracks whose names can't be trusted, the likely English ones first. Runs once per source.
  function checkSubs() {
    if (S.subCheck) return;
    const ptok = S.playToken;
    const todo = S.subTracks.filter(t => t.pending).sort((a, b) => !likely(a, 'English') - !likely(b, 'English') || a.i - b.i);
    const worker = async () => {
      for (let t; ptok === S.playToken && (t = todo.shift());) {
        const info = await loadSub(t).catch(() => null);
        if (ptok !== S.playToken) return;
        settleSub(t, info);
      }
    };
    S.subCheck = Promise.all([worker(), worker(), worker(), worker()]);
  }

  function settleSub(t, info) {
    t.pending = false;
    if (info) t.info = info;
    nameSubs();
    pickSub();
    refreshMenu();
  }

  const likely = (t, name) => !t.file.lang || Subs.NAMES[t.file.lang] === name;
  const baseName = name => name.replace(/ \(.*$/, '');

  // Best first: dialogue before captions, a release's own tracks before the unnumbered file, which is machine made.
  const subRank = t => [t.info?.partial, t.info?.cc, t.shared && !t.file.no, !t.def].reduce((n, x) => n * 2 + (x ? 1 : 0), 0) * 1000 + (t.file.no || t.i);

  function nameSubs() {
    const known = S.subTracks.filter(t => t.info);
    const minutes = Math.max(...known.map(t => t.info.end)) / 60, lines = Math.max(...known.map(t => t.info.lines));
    for (const t of known) {
      const { info } = t;
      const lang = Subs.NAMES[info.lang];
      t.full = !info.partial && info.minutes >= minutes * 0.5 && info.lines >= lines * 0.3 && info.lines >= 15;
      if (!t.shared && (!lang || lang === baseName(t.given))) { t.name = t.given; t.full = true; continue; }
      t.name = (lang || UNKNOWN) + (info.partial ? ' (very large file)' : !t.full && info.lines + info.cues.length ? SIGNS : info.cc ? ' (CC)' : '');
    }
    const seen = new Map(), count = {};
    const order = [...S.subTracks].sort((a, b) => (b.i === S.subIdx) - (a.i === S.subIdx) || subRank(a) - subRank(b));
    for (const t of order) {
      const sig = t.shared && t.info && !t.info.partial ? `${t.name}|${t.info.sig}` : '';
      t.same = !!sig && seen.has(sig);
      if (sig) seen.set(sig, t);
    }
    for (const t of [...S.subTracks].sort((a, b) => subRank(a) - subRank(b))) {
      if (t.same || t.pending) continue;
      count[t.name] = (count[t.name] || 0) + 1;
      t.label = t.name + (count[t.name] > 1 ? ` ${count[t.name]}` : '');
    }
  }

  // English first, then by name, with the unidentified ones last.
  function subList() {
    const group = t => (baseName(t.name) === 'English' ? 0 : t.name.startsWith(UNKNOWN) ? 2 : 1);
    return S.subTracks.filter(t => !t.same && !(t.pending && t.shared))
      .sort((a, b) => group(a) - group(b) || baseName(a.name).localeCompare(baseName(b.name)) || !a.full - !b.full || a.name.localeCompare(b.name) || subRank(a) - subRank(b));
  }

  function autoSub() {
    S.subWait = Date.now();
    const ptok = S.playToken;
    checkSubs();
    if (S.subTracks.some(t => t.pending)) setTimeout(() => { if (ptok === S.playToken) pickSub(); }, 6000);
    pickSub();
    renderCC();
  }

  // Turns on the wanted track as soon as it is certain: the saved choice, else English dialogue. Until then nothing
  // shows, so a wrong one never does.
  function pickSub() {
    if (!S.subWait) return;
    // Before tracks were identified, choices were saved as "English · ASS 4", which says nothing about the track.
    const saved = Store.prefs.subLabel.replace(/ · [A-Z0-9]+( \d+)?$/, '');
    const pending = S.subTracks.filter(t => t.pending);
    const late = Date.now() - S.subWait >= 5900;
    const ready = subList().filter(t => !t.pending).sort((a, b) => subRank(a) - subRank(b));
    const find = want => {
      const name = want.replace(/ \d+$/, ''), base = baseName(name), signs = name.endsWith(SIGNS);
      if (pending.some(t => likely(t, base) || want !== name) && !late) return null;
      const same = ready.filter(t => baseName(t.name) === base && (signs ? t.name.endsWith(SIGNS) : t.full));
      return ready.find(t => t.label === want) || same.find(t => t.name === name) || same[0] || null;
    };
    let pick = saved && !saved.startsWith(UNKNOWN) ? find(saved) : null;
    if (!pick && pending.length && saved && saved !== 'English' && !(late && baseName(saved) === 'English')) return;
    pick = pick || find('English') || ready.find(t => t.full && isEnglish({ name: t.name }));
    if (pick && (!pending.length || late || !pending.some(t => likely(t, baseName(pick.name))))) { selectSub(pick.i); return; }
    if (pending.length) return;
    S.subWait = false;
    renderCC();
    toast(ready.some(t => t.info || !t.shared) ? 'No English subtitles on this source. Settings has the others.' : 'Subtitles failed to load on this source');
  }

  async function selectSub(i) {
    const ptok = S.playToken;
    S.subWait = false;
    S.subIdx = i;
    S.cues = [];
    S.subKey = '';
    renderCC();
    refreshMenu();
    const track = S.subTracks[i];
    if (!track) return;
    try {
      const info = await loadSub(track, true);
      if (ptok !== S.playToken) return;
      if (track.info !== info && (track.shared || track.info)) { track.info = info; nameSubs(); refreshMenu(); }
      if (S.subIdx !== i) return;
      S.cues = info.cues;
      S.subKey = '';
      if (!info.cues.length) toast('That subtitle track is empty');
    } catch {
      if (ptok === S.playToken && S.subIdx === i) toast('Subtitles failed to load. Try another track.');
    }
  }

  function setSubsVisible(on) {
    S.subsVisible = on;
    Store.setPref('subsOn', { ...Store.prefs.subsOn, [S.lang]: on });
    if (on && S.subIdx < 0 && S.subTracks.length) autoSub();
    S.subKey = '';
    renderCC();
    refreshMenu();
  }

  function renderSubs(t) {
    const active = S.subsVisible && S.cues.length ? Subs.at(S.cues, t - S.subDelay) : [];
    const key = active.map(c => c.start + ':' + c.text).join('|');
    if (key === S.subKey) return;
    S.subKey = key;
    const fill = (box, cues) => {
      box.textContent = '';
      for (const c of cues) {
        const line = document.createElement('span');
        line.textContent = c.text;
        box.appendChild(line);
      }
    };
    fill(el.subsTop, active.filter(c => c.top));
    fill(el.subsBottom, active.filter(c => !c.top));
  }

  function renderCC() {
    if (!el.ccBtn) return;
    el.ccBtn.classList.toggle('on', S.subsVisible && S.subTracks.length > 0);
    el.ccBtn.disabled = !S.subTracks.length;
    el.ccBtn.title = S.subTracks.length ? 'Subtitles (c)' : 'No subtitles on this source';
    el.subs.className = `kp-subs size-${Store.prefs.subSize}${Store.prefs.subBg ? ' with-bg' : ''}`;
  }

  // ---------- prefs ----------
  function applyMediaPrefs() {
    const v = el.video, p = Store.prefs;
    S.applyingPrefs = true;
    v.volume = Math.min(1, Math.max(0, +p.volume || 0));
    v.muted = !!p.muted;
    v.defaultPlaybackRate = v.playbackRate = !room && RATES.includes(p.rate) ? p.rate : 1;
    renderVolume();
    setTimeout(() => { S.applyingPrefs = false; }, 0);
  }

  function setRate(r) {
    if (room) { toast('Speed stays at normal while you watch together'); return; }
    el.video.defaultPlaybackRate = el.video.playbackRate = r;
    Store.setPref('rate', r);
    flash('speed', `${r}x`);
    refreshMenu();
  }

  function syncToggles() {
    el.overlay.querySelectorAll('[data-pref]').forEach(i => { i.checked = !!Store.prefs[i.dataset.pref]; });
  }

  // ---------- progress ----------
  function saveProgressNow(force) {
    if (S.animeId == null) return;
    // Left paused here while another device or tab carried on: don't put this older spot on top.
    const spot = `${S.animeId}:${S.ep}:${Math.round(mediaTime())}`;
    if (!force && spot === S.savedSpot) { S.lastSave = Date.now(); return; }
    S.savedSpot = spot;
    if (S.mode === 'native' && S.started) {
      const v = el.video;
      if (Number.isFinite(v.duration) && v.duration > 0) {
        Store.saveProgress(S.animeId, S.ep, force ? v.duration : v.currentTime, v.duration);
      }
    } else if (S.mode === 'embed' && S.embedTime) {
      Store.saveProgress(S.animeId, S.ep, force ? S.embedTime.d : S.embedTime.t, S.embedTime.d);
    } else if (force) {
      Store.saveProgress(S.animeId, S.ep, 1, 1);
    }
    S.lastSave = Date.now();
  }

  function onEnded() {
    if (S.ended) return;
    S.ended = true;
    saveProgressNow(true);
    renderEpisodes();
    const next = adjacentEp(1);
    if (next == null || !Store.prefs.autoNext || room?.waiting()) { showUI(); return; }
    showNextCard(next);
  }

  function showNextCard(next) {
    el.root.classList.add('has-next');
    const info = episodeList().find(e => e.number === next);
    el.nextTitle.textContent = `Episode ${next}${info?.title ? ' · ' + info.title : ''}`;
    el.nextCard.classList.add('show');
    let left = 8;
    el.nextCount.textContent = `(${left})`;
    clearTimer('next');
    S.timers.next = setInterval(() => {
      left--;
      el.nextCount.textContent = `(${left})`;
      if (left <= 0) { hideNextCard(); if (!room?.autoNext(next)) launch(S.animeId, next); }
    }, 1000);
  }

  function hideNextCard() {
    clearTimer('next');
    el.root?.classList.remove('has-next');
    el.nextCard?.classList.remove('show');
  }

  function showResume(t) {
    el.resumeAt.textContent = fmt(t);
    el.resume.classList.add('show');
    clearTimer('resume');
    S.timers.resume = setTimeout(() => el.resume.classList.remove('show'), 7000);
  }

  // ---------- episodes ----------
  function adjacentEp(delta) {
    const nums = episodeList().filter(e => !e.upcoming).map(e => e.number);
    const i = nums.indexOf(S.ep);
    if (i >= 0) return nums[i + delta] ?? null;
    const guess = S.ep + delta;
    return guess >= 1 && nums.includes(guess) ? guess : null;
  }

  function goEp(delta) {
    const n = adjacentEp(delta);
    if (n == null) { toast(delta > 0 ? 'This is the last episode' : 'This is the first episode'); return; }
    launch(S.animeId, n);
  }

  function updateEpNav() {
    if (!el.prevEp) return;
    const prev = adjacentEp(-1), next = adjacentEp(1);
    el.prevEp.disabled = prev == null;
    el.nextEp.disabled = next == null;
    el.nextBtn.disabled = next == null;
  }

  function renderEpisodes() {
    const list = episodeList();
    el.epCount.textContent = list.length ? `(${list.length})` : '';
    const filter = S.epFilter.trim().toLowerCase();
    let shown = list;
    let rangesHtml = '';
    if (filter) {
      shown = list.filter(e => String(e.number).startsWith(filter) || e.title.toLowerCase().includes(filter)).slice(0, 200);
    } else if (list.length > 100) {
      const chunks = Math.ceil(list.length / 100);
      if (S.epRange < 0 || S.epRange >= chunks) {
        const at = list.findIndex(e => e.number === S.ep);
        S.epRange = at < 0 ? 0 : Math.floor(at / 100);
      }
      rangesHtml = Array.from({ length: chunks }, (_, r) => {
        const a = list[r * 100].number, b = list[Math.min(list.length, r * 100 + 100) - 1].number;
        return `<button class="kp-range ${r === S.epRange ? 'on' : ''}" data-range="${r}">${a}–${b}</button>`;
      }).join('');
      shown = list.slice(S.epRange * 100, S.epRange * 100 + 100);
    }
    el.epRanges.innerHTML = rangesHtml;
    el.epRanges.style.display = rangesHtml ? '' : 'none';
    el.epList.innerHTML = shown.length ? shown.map(e => {
      const prog = Store.epProgress(S.animeId, e.number);
      const pct = prog && prog.d ? Math.min(100, Math.round(prog.t / prog.d * 100)) : 0;
      const upcoming = e.upcoming && e.number !== S.ep;
      const tags = [e.filler && 'Filler', e.recap && 'Recap', upcoming && 'Upcoming'].filter(Boolean);
      return `<button class="kp-ep ${e.number === S.ep ? 'is-current' : ''} ${pct >= 90 ? 'is-watched' : ''} ${upcoming ? 'is-upcoming' : ''}" data-ep="${e.number}" ${upcoming ? 'disabled' : ''}>
        <span class="kp-ep-num">${e.number}</span>
        ${e.thumbnail ? `<span class="kp-ep-thumb"><img src="${esc(e.thumbnail)}" alt="" loading="lazy"></span>` : ''}
        <span class="kp-ep-info">
          <span class="kp-ep-title">${esc(e.title || `Episode ${e.number}`)}</span>
          ${tags.length ? `<span class="kp-ep-tags">${tags.map(t => `<span class="kp-tag kp-tag-${t.toLowerCase()}">${t}</span>`).join('')}</span>` : ''}
        </span>
        ${e.number === S.ep ? `<span class="kp-ep-playing">${ic('equalizer')}</span>` : pct >= 90 ? `<span class="kp-ep-check">${ic('check_circle')}</span>` : ''}
        ${pct > 0 && pct < 90 ? `<span class="kp-ep-bar" style="width:${pct}%"></span>` : ''}
      </button>`;
    }).join('') : `<div class="kp-empty">No episodes match “${esc(S.epFilter)}”</div>`;
    const cur = el.epList.querySelector('.is-current');
    if (cur && !filter) el.epList.scrollTop = cur.offsetTop - el.epList.clientHeight / 2 + cur.offsetHeight / 2;
  }

  // ---------- render ----------
  function renderHeader() {
    const m = S.media;
    el.title.textContent = m ? getTitle(m) : 'Loading…';
    const info = S.episodes.find(e => e.number === S.ep);
    el.subtitle.textContent = `Episode ${S.ep}${info?.title ? ' · ' + info.title : ''}`;
  }

  function renderLang() {
    el.langSeg.querySelectorAll('[data-lang]').forEach(b => {
      const lang = b.dataset.lang;
      b.classList.toggle('on', lang === S.lang);
      b.disabled = S.servers.length > 0 && !S.servers.some(s => s.lang === lang);
    });
  }

  function renderServers() {
    const list = ordered(S.lang);
    const auto = !Store.prefs.preferred[S.lang];
    const cur = S.current;
    el.srcLabel.textContent = cur ? (auto ? `Auto · ${cur.label}` : cur.label) : (list.length ? 'Auto' : 'Source');
    const status = x => x === cur ? 'Playing'
      : x.health === 'dead' || x.health === 'failed' ? reasonText(x.reason)
      : x.health === 'pending' ? 'Checking…'
      : x.health === 'ok' ? 'Ready' : 'Not checked yet';
    const opt = x => `<button class="kp-src-opt is-${x === cur ? 'current' : x.health}" role="menuitemradio" aria-checked="${!auto && x === cur}" data-server="${x.id}">
        ${ic(!auto && x === cur ? 'radio_button_checked' : 'radio_button_unchecked')}
        <span class="kp-src-text"><b>${esc(x.label)}</b><small>${esc(status(x))}</small></span>
        <span class="kp-src-kind">${x.kind === 'native' ? 'Full controls' : x.bridge ? 'Our controls' : 'Its own controls'}</span>
      </button>`;
    const usable = list.filter(x => x.health !== 'dead' && x.health !== 'failed').length;
    el.srcMenu.innerHTML = list.length ? `
      <button class="kp-src-opt kp-src-auto" role="menuitemradio" aria-checked="${auto}" data-src="auto">
        ${ic(auto ? 'radio_button_checked' : 'radio_button_unchecked')}
        <span class="kp-src-text"><b>Auto</b><small>Plays the best working source and moves on if one fails</small></span>
      </button>
      <div class="kp-src-sep"></div>
      ${list.map(opt).join('')}
      <button class="kp-src-try" data-act="nextServer" ${usable < 2 ? 'disabled' : ''}>${ic('swap_horiz')}<span>Try another source</span></button>`
      : `<div class="kp-empty">${S.servers.length ? `No ${S.lang === 'dub' ? 'dub' : 'sub'} sources for this episode` : 'Looking for sources…'}</div>`;
  }


  function toggleSrcMenu(force) {
    const open = force ?? !el.source.classList.contains('open');
    el.source.classList.toggle('open', open);
    el.srcBtn.setAttribute('aria-expanded', open);
    if (open) renderServers();
  }
  function closeSrcMenu() { toggleSrcMenu(false); }

  function useAuto() {
    closeSrcMenu();
    if (!Store.prefs.preferred[S.lang]) return;
    Store.setPref('preferred', { ...Store.prefs.preferred, [S.lang]: '' });
    const best = ordered(S.lang).find(x => x.health !== 'dead' && x.health !== 'failed');
    if (best && best !== S.current) switchServer(best, false); else renderServers();
  }

  function setStatus(kind, title = '', text = '', actions = []) {
    if (!el.status) return;
    el.status.className = 'kp-status' + (kind ? ` show is-${kind}` : '');
    el.statusIcon.innerHTML = kind === 'error' ? ic('error') : '';
    el.statusTitle.textContent = title;
    el.statusText.textContent = text;
    el.statusActions.innerHTML = actions.map(a =>
      `<button class="kp-btn ${a.primary ? 'kp-btn-accent' : ''}" data-act="${a.act}">${esc(a.label)}</button>`).join('');
  }

  function renderVolume() {
    if (linked()) { el.muteBtn.innerHTML = ic(S.embedMuted ? 'volume_off' : 'volume_up'); return; }
    const v = el.video;
    const level = v.muted ? 0 : v.volume;
    el.vol.value = level;
    el.vol.style.setProperty('--v', `${level * 100}%`);
    el.muteBtn.innerHTML = ic(level === 0 ? 'volume_off' : level < 0.5 ? 'volume_down' : 'volume_up');
  }

  function renderPlayState() {
    const paused = mediaPaused();
    S.shownPaused = paused;
    el.playBtn.innerHTML = ic(paused ? 'play_arrow' : 'pause');
    el.root.classList.toggle('is-paused', paused && ((S.mode === 'native' && S.started) || linked()));
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = paused ? 'paused' : 'playing'; } catch {}
    }
  }

  function renderChapters() {
    const d = mediaDur();
    if (!Number.isFinite(d) || d <= 0) { el.chapters.innerHTML = ''; return; }
    el.chapters.innerHTML = ['intro', 'outro'].map(k => {
      const m = S.marks[k];
      if (!m) return '';
      const left = Math.max(0, m.start / d * 100), width = Math.min(100 - left, (m.end - m.start) / d * 100);
      return `<span class="kp-chapter" style="left:${left}%;width:${width}%" title="${esc(m.title || k)}"></span>`;
    }).join('');
  }

  function renderBuffered() {
    const v = el.video, d = v.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    let end = 0;
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= v.currentTime + 0.5) end = Math.max(end, v.buffered.end(i));
    }
    el.buffered.style.width = `${Math.min(100, end / d * 100)}%`;
  }

  function updateSkip() {
    const t = mediaTime();
    const lead = linked() ? 0 : 1;
    const { intro, outro } = S.marks;
    let target = null, text = '';
    if (intro && t >= intro.start && t < intro.end - lead) {
      if (Store.prefs.autoSkipIntro && !S.skipped.intro && !room) { S.skipped.intro = true; seekTo(intro.end); flash('fast_forward', 'Skipped intro'); return; }
      target = intro.end; text = 'Skip intro';
    } else if (outro && t >= outro.start && t < outro.end - lead) {
      if (Store.prefs.autoSkipOutro && !S.skipped.outro && !room) { S.skipped.outro = true; seekTo(outro.end); flash('fast_forward', 'Skipped outro'); return; }
      target = outro.end; text = 'Skip outro';
    }
    S.skipTarget = target;
    if (target != null) el.skip.innerHTML = `${ic('fast_forward')}${text}`;
    el.skip.classList.toggle('show', target != null);
  }

  function loop() {
    if (!S.open) { S.raf = 0; return; }
    S.raf = requestAnimationFrame(loop);
    const isLinked = linked();
    if (S.mode !== 'native' && !isLinked) return;
    const v = el.video, d = mediaDur();
    const t = S.scrub != null ? S.scrub : mediaTime();
    if (isLinked) {
      if (mediaPaused() !== S.shownPaused) renderPlayState();
      if (Number.isFinite(d) && d !== S.shownDur) { S.shownDur = d; el.dur.textContent = fmt(d); renderChapters(); }
    }
    if (Number.isFinite(d) && d > 0) {
      const pct = Math.min(100, t / d * 100);
      el.played.style.width = pct + '%';
      el.knob.style.left = pct + '%';
    }
    const sec = Math.floor(t);
    if (sec !== S.lastSec) {
      S.lastSec = sec;
      el.cur.textContent = fmt(t);
    }
    if (!isLinked) renderSubs(v.currentTime);
  }

  function startLoop() {
    if (!S.raf) S.raf = requestAnimationFrame(loop);
  }

  // ---------- menu ----------
  function openMenu(page = 'main') {
    S.menu = page;
    el.menu.classList.add('show');
    showUI();
    refreshMenu();
  }

  function closeMenu() {
    S.menu = null;
    el.menu?.classList.remove('show');
  }

  function refreshMenu() {
    if (!S.menu) return;
    const row = (attrs, label, value, chevron = true) =>
      `<button class="kp-mi" ${attrs}><span>${label}</span><span class="kp-mi-val">${esc(value)}</span>${chevron ? ic('chevron_right') : ''}</button>`;
    const opt = (attrs, label, on) =>
      `<button class="kp-mi kp-opt ${on ? 'on' : ''}" ${attrs}>${ic(on ? 'radio_button_checked' : 'radio_button_unchecked')}<span>${esc(label)}</span></button>`;
    const head = title => `<button class="kp-mi kp-mi-back" data-menu="main">${ic('chevron_left')}<span>${title}</span></button>`;
    const subLabel = !S.subTracks.length ? 'None' : S.subsVisible && S.subWait ? 'Checking languages…' : !S.subsVisible || S.subIdx < 0 ? 'Off' : S.subTracks[S.subIdx]?.label || 'On';
    const audio = audioTracks();
    const curAudio = S.hls ? S.hls.audioTrack : audio.findIndex((t, i) => el.video.audioTracks?.[i]?.enabled);
    let html = '';
    switch (S.menu) {
      case 'quality': {
        const auto = !S.hls || S.hls.autoLevelEnabled;
        html = head('Quality') + opt('data-q="-1"', 'Auto', auto) +
          levels().sort((a, b) => b.height - a.height || b.bitrate - a.bitrate)
            .map(l => opt(`data-q="${l.i}"`, l.height ? `${l.height}p` : `${Math.round(l.bitrate / 1000)} kbps`, !auto && S.hls.currentLevel === l.i)).join('');
        break;
      }
      case 'audio':
        html = head('Audio') + audio.map(t => opt(`data-audio="${t.i}"`, t.name || t.lang || `Track ${t.i + 1}`, t.i === curAudio)).join('');
        break;
      case 'subs':
        html = head('Subtitles') + opt('data-sub="-1"', 'Off', !S.subsVisible || (S.subIdx < 0 && !S.subWait)) +
          subList().map(t => opt(`data-sub="${t.i}"`, t.label, S.subsVisible && t.i === S.subIdx)).join('') +
          (S.subTracks.some(t => t.pending && t.shared) ? '<div class="kp-empty">Checking languages…</div>' : '');
        break;
      case 'size':
        html = head('Subtitle size') + SUB_SIZES.map(([k, l]) => opt(`data-size="${k}"`, l, Store.prefs.subSize === k)).join('') +
          `<button class="kp-mi" data-act="subBg"><span>Background box</span><span class="kp-mi-val">${Store.prefs.subBg ? 'On' : 'Off'}</span></button>`;
        break;
      case 'timing':
        html = head('Subtitle timing') +
          `<div class="kp-timing"><button data-delay="-0.5">−0.5s</button><span>${S.subDelay > 0 ? '+' : ''}${S.subDelay.toFixed(1)}s</span><button data-delay="0.5">+0.5s</button></div>
           <button class="kp-mi" data-delay="reset"><span>Reset</span></button>`;
        break;
      case 'speed':
        html = head('Speed') + RATES.map(r => opt(`data-rate="${r}"`, r === 1 ? 'Normal' : `${r}x`, room ? r === 1 : el.video.playbackRate === r)).join('');
        break;
      default:
        html = (S.hls && S.hls.levels.length ? row('data-menu="quality"', 'Quality', qualityLabel()) : '') +
          (audio.length > 1 ? row('data-menu="audio"', 'Audio', audio[curAudio]?.name || audio[curAudio]?.lang || '—') : '') +
          (S.subTracks.length ? row('data-menu="subs"', 'Subtitles', subLabel) : '') +
          (S.subTracks.length ? row('data-menu="size"', 'Subtitle style', SUB_SIZES.find(([k]) => k === Store.prefs.subSize)?.[1] || 'Medium') : '') +
          (S.subTracks.length ? row('data-menu="timing"', 'Subtitle timing', `${S.subDelay > 0 ? '+' : ''}${S.subDelay.toFixed(1)}s`) : '') +
          row('data-menu="speed"', 'Speed', room || el.video.playbackRate === 1 ? 'Normal' : `${el.video.playbackRate}x`);
    }
    el.menu.innerHTML = html;
  }

  function onMenuClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    e.stopPropagation();
    const d = b.dataset;
    if (d.menu) { S.menu = d.menu; if (d.menu === 'subs') checkSubs(); refreshMenu(); return; }
    if (d.q != null) { setQuality(+d.q); return; }
    if (d.audio != null) { setAudio(+d.audio); return; }
    if (d.sub != null) {
      const i = +d.sub;
      if (i < 0) { setSubsVisible(false); return; }
      const { label } = S.subTracks[i];
      Store.setPref('subLabel', label.startsWith(UNKNOWN) ? '' : label);
      if (!S.subsVisible) { S.subsVisible = true; Store.setPref('subsOn', { ...Store.prefs.subsOn, [S.lang]: true }); }
      selectSub(i);
      return;
    }
    if (d.size) { Store.setPref('subSize', d.size); renderCC(); refreshMenu(); return; }
    if (d.act === 'subBg') { Store.setPref('subBg', !Store.prefs.subBg); renderCC(); refreshMenu(); return; }
    if (d.delay) {
      S.subDelay = d.delay === 'reset' ? 0 : Math.round((S.subDelay + +d.delay) * 10) / 10;
      S.subKey = '';
      refreshMenu();
      return;
    }
    if (d.rate) { setRate(+d.rate); }
  }

  // ---------- controls ----------
  // Embeds with a host API (MegaPlay) take the same commands as our own video.
  function bridgeOf(url) {
    try { return /(^|\.)megaplay\.buzz$/i.test(new URL(url).hostname) ? 'megaplay' : null; } catch { return null; }
  }
  function bridged() { return S.mode === 'embed' && !!S.current?.bridge && S.embedReady; }
  function sendEmbed(msg) {
    const f = el.frame.querySelector('iframe');
    if (!f?.contentWindow) return;
    try { f.contentWindow.postMessage(msg, new URL(f.src).origin); } catch {}
  }
  // Paused if we asked for it, or if the host has stopped reporting progress (paused from its own controls).
  function embedPaused() { return S.embedPaused || Date.now() - (S.embedTick || 0) > 2000; }
  function linked() { return bridged(); }
  // Some phones only let a video start from a tap inside its own frame. If our play command
  // doesn't get it moving, let taps through to the frame until it plays.
  function watchStart() {
    clearTimer('tapthrough');
    const ptok = S.playToken, since = Date.now();
    S.timers.tapthrough = setTimeout(() => {
      if (ptok !== S.playToken || !linked() || S.embedPaused || (S.embedTick || 0) > since) return;
      el.root.classList.add('needs-tap');
      flash('touch_app', 'Tap the video to start');
    }, 3000);
  }
  function mediaTime() { return S.mode === 'native' ? el.video.currentTime : (S.embedTime?.t || 0); }
  function mediaDur() { return S.mode === 'native' ? el.video.duration : (S.embedTime?.d || NaN); }
  function mediaPaused() { return S.mode === 'native' ? el.video.paused : linked() ? embedPaused() : false; }
  function currentTime() {
    if (S.mode === 'native' && S.started) return el.video.currentTime || 0;
    if (S.mode === 'embed' && S.embedTime) return S.embedTime.t || 0;
    return 0;
  }
  function toggleMute() {
    if (bridged()) {
      sendEmbed({ cmd: 'MUTE' });
      S.embedMuted = !S.embedMuted;
      flash(S.embedMuted ? 'volume_off' : 'volume_up');
      renderVolume();
      return;
    }
    if (S.mode !== 'native') return;
    el.video.muted = !el.video.muted;
    flash(el.video.muted ? 'volume_off' : 'volume_up');
  }

  function toggleEmbed(paused) {
    sendEmbed({ cmd: 'PLAY_TOGGLE' });
    // The host only reports time while playing, so track the state we asked for.
    S.embedPaused = paused;
    S.embedToggledAt = Date.now();
    if (!S.embedPaused) S.embedTick = Date.now();
    if (S.embedPaused) saveProgressNow(); else watchStart();
    renderPlayState();
  }

  function togglePlay() {
    if (room?.toggle()) return;
    if (bridged()) {
      toggleEmbed(!embedPaused());
      flash(S.embedPaused ? 'pause' : 'play_arrow');
      showUI();
      return;
    }
    if (S.mode !== 'native' || !S.started) return;
    const v = el.video;
    if (v.paused || v.ended) { tryPlay(S.playToken); flash('play_arrow'); } else { v.pause(); flash('pause'); }
  }

  function seekTo(t) {
    if (!room?.seek(t)) moveTo(t);
  }

  function moveTo(t) {
    if (bridged()) { sendEmbed({ cmd: 'SEEK', value: Math.max(0, t) }); S.ended = false; return; }
    const v = el.video, d = v.duration;
    if (!Number.isFinite(d)) return;
    v.currentTime = Math.max(0, Math.min(d - 0.25, t));
    S.ended = false;
  }

  function seekBy(dt) {
    if (room?.seekBy(dt)) return;
    if (bridged()) {
      sendEmbed({ cmd: 'SEEK', value: dt, skip: true });
      flash(dt < 0 ? 'fast_rewind' : 'fast_forward', `${dt > 0 ? '+' : ''}${dt}s`);
      return;
    }
    if (S.mode !== 'native' || !S.started) return;
    seekTo(el.video.currentTime + dt);
    flash(dt < 0 ? 'fast_rewind' : 'fast_forward', `${dt > 0 ? '+' : ''}${dt}s`);
    showUI();
  }

  function changeVolume(dv) {
    const v = el.video;
    v.muted = false;
    v.volume = Math.max(0, Math.min(1, Math.round((v.volume + dv) * 100) / 100));
    flash(v.volume === 0 ? 'volume_off' : 'volume_up', `${Math.round(v.volume * 100)}%`);
  }

  function toggleFullscreen() {
    const doc = document;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      return;
    }
    const st = el.stage;
    if (st.requestFullscreen) {
      st.requestFullscreen().then(() => {
        try { screen.orientation?.lock?.('landscape').catch(() => {}); } catch {}
      }).catch(() => {});
    } else if (st.webkitRequestFullscreen) {
      st.webkitRequestFullscreen();
    } else if (S.mode === 'native' && el.video.webkitEnterFullscreen) {
      el.video.webkitEnterFullscreen();
    }
  }

  async function togglePip() {
    if (S.mode !== 'native' || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await el.video.requestPictureInPicture();
    } catch { toast('Picture-in-picture is unavailable'); }
  }

  function toggleTheater() {
    const on = !el.root.classList.contains('kp-theater');
    el.root.classList.toggle('kp-theater', on);
    Store.setPref('theater', on);
  }

  function toggleKeys(force) {
    const show = force ?? !el.keys.classList.contains('show');
    el.keys.classList.toggle('show', show);
  }

  function flash(icon, text = '') {
    el.flash.innerHTML = `${ic(icon)}${text ? `<span>${esc(text)}</span>` : ''}`;
    el.flash.classList.remove('show');
    void el.flash.offsetWidth;
    el.flash.classList.add('show');
  }

  function showUI() {
    el.root.classList.add('ui');
    clearTimer('hide');
    S.timers.hide = setTimeout(() => {
      const v = el.video;
      if (S.menu || mediaPaused() || S.scrub != null || el.controls.matches(':hover')) { showUI(); return; }
      el.root.classList.remove('ui');
    }, 2800);
  }

  function setupMediaSession() {
    if (!('mediaSession' in navigator) || !S.media) return;
    const info = S.episodes.find(e => e.number === S.ep);
    try {
      const cover = getCover(S.media);
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `Episode ${S.ep}${info?.title ? ' · ' + info.title : ''}`,
        artist: getTitle(S.media),
        album: 'Kuroverse',
        artwork: cover ? [{ src: cover, sizes: '460x650', type: 'image/jpeg' }] : [],
      });
      const handlers = {
        play: () => { if (room || bridged()) { if (mediaPaused()) togglePlay(); } else tryPlay(S.playToken); },
        pause: () => { if (room || bridged()) { if (!mediaPaused()) togglePlay(); } else el.video.pause(); },
        seekbackward: () => seekBy(-10),
        seekforward: () => seekBy(10),
        seekto: d => { if (d.seekTime != null) seekTo(d.seekTime); },
        previoustrack: () => goEp(-1),
        nexttrack: () => goEp(1),
      };
      for (const [k, fn] of Object.entries(handlers)) {
        try { navigator.mediaSession.setActionHandler(k, fn); } catch {}
      }
    } catch {}
  }

  // ---------- events ----------
  function bindEvents() {
    const v = el.video;

    el.overlay.addEventListener('click', e => {
      if (e.target.closest('.kp-menu')) { onMenuClick(e); return; }
      const lang = e.target.closest('[data-lang]');
      if (lang) { setLang(lang.dataset.lang); return; }
      if (e.target.closest('[data-src="auto"]')) { useAuto(); return; }
      const srv = e.target.closest('[data-server]');
      if (srv) { closeSrcMenu(); const x = S.servers.find(s => s.id === srv.dataset.server); if (x !== S.current) switchServer(x, true); else { Store.setPref('preferred', { ...Store.prefs.preferred, [x.lang]: x.name }); renderServers(); } return; }
      if (el.source.classList.contains('open') && !e.target.closest('.kp-source')) closeSrcMenu();
      const epBtn = e.target.closest('[data-ep]');
      if (epBtn) { launch(S.animeId, +epBtn.dataset.ep); return; }
      const range = e.target.closest('[data-range]');
      if (range) { S.epRange = +range.dataset.range; renderEpisodes(); el.epList.scrollTop = 0; return; }
      const actEl = e.target.closest('[data-act]');
      if (actEl) { e.stopPropagation(); act(actEl.dataset.act); return; }
      if (S.menu && !e.target.closest('.kp-menu')) closeMenu();
    });

    el.stage.addEventListener('pointerdown', e => { S.pointerType = e.pointerType || 'mouse'; }, true);
    el.stage.addEventListener('click', e => {
      if ((S.mode !== 'native' && !linked()) || e.target.closest('.kp-controls, .kp-menu, .kp-skip, .kp-next, .kp-resume, .kp-status, .kp-bigplay, .kp-keys, .kp-room-stage')) return;
      if (S.menu) { closeMenu(); return; }
      if (S.pointerType === 'touch') {
        const now = Date.now();
        const rect = el.stage.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width;
        if (now - S.lastTap < 300 && (x < 0.35 || x > 0.65)) { seekBy(x < 0.35 ? -10 : 10); S.lastTap = 0; return; }
        S.lastTap = now;
        if (el.root.classList.contains('ui')) el.root.classList.remove('ui'); else showUI();
        return;
      }
      clearTimeout(S.clickTimer);
      S.clickTimer = setTimeout(togglePlay, 220);
    });
    el.stage.addEventListener('dblclick', e => {
      if (S.pointerType === 'touch' || e.target.closest('.kp-controls, .kp-menu, .kp-status, .kp-next, .kp-keys, .kp-room-stage')) return;
      clearTimeout(S.clickTimer);
      toggleFullscreen();
    });
    el.stage.addEventListener('mousemove', showUI);
    el.stage.addEventListener('mouseleave', () => { if (!mediaPaused() && !S.menu) el.root.classList.remove('ui'); });

    // progress scrubbing
    const posToTime = clientX => {
      const r = el.progress.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      const d = mediaDur();
      return { x, t: x * (Number.isFinite(d) ? d : 0) };
    };
    const tipAt = (clientX) => {
      const { x, t } = posToTime(clientX);
      const ch = ['intro', 'outro'].map(k => S.marks[k]).find(m => m && t >= m.start && t < m.end);
      el.tip.textContent = fmt(t) + (ch?.title ? ` · ${ch.title}` : '');
      el.tip.style.left = `${x * 100}%`;
    };
    el.progress.addEventListener('pointerdown', e => {
      if ((S.mode !== 'native' && !linked()) || !(mediaDur() > 0)) return;
      el.progress.setPointerCapture(e.pointerId);
      S.scrub = posToTime(e.clientX).t;
      el.progress.classList.add('scrubbing');
      tipAt(e.clientX);
    });
    el.progress.addEventListener('pointermove', e => {
      tipAt(e.clientX);
      if (S.scrub != null) S.scrub = posToTime(e.clientX).t;
    });
    const endScrub = e => {
      if (S.scrub == null) return;
      seekTo(posToTime(e.clientX).t);
      S.scrub = null;
      el.progress.classList.remove('scrubbing');
    };
    el.progress.addEventListener('pointerup', endScrub);
    el.progress.addEventListener('pointercancel', () => { S.scrub = null; el.progress.classList.remove('scrubbing'); });

    el.vol.addEventListener('input', () => {
      v.volume = +el.vol.value;
      v.muted = +el.vol.value === 0;
    });

    el.epSearch.addEventListener('input', () => { S.epFilter = el.epSearch.value; renderEpisodes(); });
    el.overlay.addEventListener('change', e => {
      const p = e.target.dataset?.pref;
      if (p) Store.setPref(p, e.target.checked);
    });

    // video element
    v.addEventListener('canplay', () => {
      if (S.mode !== 'native' || S.started) return;
      S.started = true;
      clearTimer('startup');
      const s = S.current;
      if (s && s.health !== 'ok') { s.health = 'ok'; s.reason = ''; renderServers(); }
      setStatus(null);
      renderChapters();
      renderPlayState();
      showUI();
    });
    v.addEventListener('playing', () => {
      clearTimer('stall');
      el.root.classList.remove('is-buffering');
      renderPlayState();
    });
    v.addEventListener('waiting', () => {
      if (S.mode !== 'native' || !S.started) return;
      el.root.classList.add('is-buffering');
      clearTimer('stall');
      const s = S.current, ptok = S.playToken;
      S.timers.stall = setTimeout(() => { if (ptok === S.playToken && !v.paused) fail(s, 'stalled'); }, 25000);
    });
    v.addEventListener('timeupdate', () => {
      if (S.mode !== 'native' || !S.started) return;
      if (el.root.classList.contains('is-buffering') && v.readyState >= 3) {
        el.root.classList.remove('is-buffering');
        clearTimer('stall');
      }
      updateSkip();
      if (Date.now() - S.lastSave > 5000) saveProgressNow();
    });
    v.addEventListener('seeking', () => {
      if (S.ended && v.currentTime < v.duration - 1) { S.ended = false; hideNextCard(); }
    });
    v.addEventListener('progress', renderBuffered);
    v.addEventListener('seeked', renderBuffered);
    v.addEventListener('play', renderPlayState);
    v.addEventListener('pause', () => {
      renderPlayState();
      clearTimer('stall');
      if (S.started) { saveProgressNow(); showUI(); }
    });
    v.addEventListener('ended', () => { if (S.mode === 'native') onEnded(); });
    v.addEventListener('durationchange', () => {
      if (S.mode !== 'native') return;
      el.dur.textContent = fmt(v.duration);
      renderChapters();
    });
    v.addEventListener('volumechange', () => {
      renderVolume();
      if (!S.applyingPrefs) { Store.setPref('volume', v.volume); Store.setPref('muted', v.muted); }
    });
    v.addEventListener('error', () => {
      // Only Safari's native HLS path reports through the element; hls.js reports via its own events.
      if (S.mode === 'native' && !S.hls && S.current && v.getAttribute('src')) fail(S.current, 'media_error');
    });

    document.addEventListener('fullscreenchange', () => {
      if (el.fsBtn) el.fsBtn.innerHTML = ic(document.fullscreenElement ? 'fullscreen_exit' : 'fullscreen');
    });
    if (!document.pictureInPictureEnabled) el.pipBtn.style.display = 'none';

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pagehide', () => saveProgressNow());
    document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgressNow(); });
  }

  function act(name) {
    switch (name) {
      case 'close': close(); break;
      case 'play': togglePlay(); break;
      case 'back10': seekBy(-10); break;
      case 'fwd10': seekBy(10); break;
      case 'next': goEp(1); break;
      case 'prev': goEp(-1); break;
      case 'mute': toggleMute(); break;
      case 'cc': if (S.subTracks.length) setSubsVisible(!S.subsVisible); break;
      case 'settings': S.menu ? closeMenu() : openMenu(); break;
      case 'pip': togglePip(); break;
      case 'theater': toggleTheater(); break;
      case 'fullscreen': toggleFullscreen(); break;
      case 'skip': if (S.skipTarget != null) seekTo(S.skipTarget); el.skip.classList.remove('show'); break;
      case 'restart': seekTo(0); el.resume.classList.remove('show'); break;
      case 'nextServer': nextServer(); break;
      case 'sourceMenu': toggleSrcMenu(); break;
      case 'retry': retryAll(); break;
      case 'otherLang': setLang(S.lang === 'sub' ? 'dub' : 'sub'); break;
      case 'playNext': { const n = adjacentEp(1); hideNextCard(); if (n != null) launch(S.animeId, n); break; }
      case 'cancelNext': hideNextCard(); showUI(); break;
      case 'keys': toggleKeys(); break;
    }
  }

  // Embeds that post playback events (time / ended) feed progress saving and auto-next.
  function onMessage(e) {
    if (!S.open || S.mode !== 'embed') return;
    const f = el.frame.querySelector('iframe');
    if (!f || e.source !== f.contentWindow) return;
    let d = e.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
    if (!d || typeof d !== 'object') return;
    const p = d.data && typeof d.data === 'object' ? { ...d, ...d.data } : d;
    const ev = String(p.event || p.type || p.action || '').toLowerCase();
    if (ev === 'player_ready') {
      if (S.embedReady || !S.current?.bridge) return;
      S.embedReady = true;
      S.embedTick = Date.now();
      el.root.classList.add('is-linked');
      const { intro, outro } = S.marks;
      // Give MegaPlay the same intro/outro times so its own skip prompt matches ours (ours sits over it).
      if (intro || outro) sendEmbed({ cmd: 'SKP_DATA', value: { intro: intro ? [intro.start, intro.end] : null, outro: outro ? [outro.start, outro.end] : null }, auto: false });
      embedStarted();
      renderVolume();
      renderPlayState();
      showUI();
      if (S.current?.bridge && S.pendingSeek > 0) {
        const at = S.pendingSeek;
        S.pendingSeek = 0;
        sendEmbed({ cmd: 'SEEK', value: at });
        if (!room) showResume(at);
      }
      return;
    }
    const t = Number(p.currentTime ?? p.time ?? p.position);
    const dur = Number(p.duration);
    if (Number.isFinite(t) && Number.isFinite(dur) && dur > 0) {
      const prevT = S.embedTime;
      S.embedTime = { t, d: dur };
      if (ev === 'time') {
        const moved = prevT && Math.abs(t - prevT.t) > 0.2;
        if (moved) { S.embedMoved = true; S.embedTick = Date.now(); el.root.classList.remove('needs-tap'); }
        if (moved && Date.now() - (S.embedToggledAt || 0) > 1500) S.embedPaused = false;
        embedStarted();
        if (linked()) updateSkip();
      }
      if (S.ended && t < dur - 2) { S.ended = false; hideNextCard(); }
      if (Date.now() - S.lastSave > 5000) saveProgressNow();
    }
    if (ev === 'error' && S.current?.bridge) { fail(S.current, 'embed_error'); return; }
    if (ev === 'seek_done' && S.embedTime && Number.isFinite(+p.value)) S.embedTime = { t: +p.value, d: S.embedTime.d };
    if (ev === 'pause') { S.embedPaused = true; saveProgressNow(); }
    if (/^(ended|complete|completed|finish|finished|video_ended|end)$/.test(ev)) { S.embedPaused = true; onEnded(); }
  }

  function embedStarted() {
    if (S.started) return;
    S.started = true;
    Store.markStarted(S.animeId);
    clearTimer('startup');
    const s = S.current;
    if (s && s.health !== 'ok') { s.health = 'ok'; s.reason = ''; renderServers(); }
    setStatus(null);
  }

  function onKey(e) {
    if (!S.open || e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = e.target.closest?.('input[type="search"], input[type="text"], textarea, [contenteditable="true"]');
    if (e.key === 'Escape') {
      e.preventDefault();
      if (typing && e.target.value) { e.target.value = ''; S.epFilter = ''; renderEpisodes(); return; }
      if (typing) { e.target.blur(); return; }
      if (document.fullscreenElement) return;
      escape();
      return;
    }
    if (typing) return;
    if (e.target.matches?.('input[type="range"]') && /^Arrow/.test(e.key)) return;
    const native = S.mode === 'native' && S.started;
    const k = e.key;
    let handled = true;
    switch (k) {
      case ' ': case 'k': case 'K': togglePlay(); break;
      case 'ArrowLeft': seekBy(-5); break;
      case 'ArrowRight': seekBy(5); break;
      case 'j': case 'J': seekBy(-10); break;
      case 'l': case 'L': seekBy(10); break;
      case 'ArrowUp': if (native) changeVolume(0.05); else handled = false; break;
      case 'ArrowDown': if (native) changeVolume(-0.05); else handled = false; break;
      case 'm': case 'M': toggleMute(); break;
      case 'f': case 'F': toggleFullscreen(); break;
      case 'c': case 'C': act('cc'); if (S.subTracks.length) flash('closed_caption', S.subsVisible ? 'Subtitles on' : 'Subtitles off'); break;
      case 's': case 'S': if (el.skip.classList.contains('show')) act('skip'); break;
      case 'n': case 'N': goEp(1); break;
      case 'p': case 'P': goEp(-1); break;
      case 't': case 'T': toggleTheater(); break;
      case 'i': case 'I': togglePip(); break;
      case '?': toggleKeys(); break;
      case '<': case ',': if (native && (e.shiftKey || k === '<')) { const i = RATES.indexOf(el.video.playbackRate); if (i > 0) setRate(RATES[i - 1]); } else handled = false; break;
      case '>': case '.': if (native && (e.shiftKey || k === '>')) { const i = RATES.indexOf(el.video.playbackRate); if (i >= 0 && i < RATES.length - 1) setRate(RATES[i + 1]); } else handled = false; break;
      default:
        if (/^[0-9]$/.test(k) && native) seekTo(el.video.duration * (+k / 10));
        else if (/^[0-9]$/.test(k) && bridged() && S.embedTime) seekTo(S.embedTime.d * (+k / 10));
        else handled = false;
    }
    if (handled) e.preventDefault();
  }

  // ---------- watch together ----------
  const canFollow = s => s.kind === 'native' || !!s.bridge;

  const remote = {
    // A room, or null when leaving one. The video carries on either way.
    join(r) {
      if (r) build();
      if (!!r !== !!room) S.follow = false;
      room = r;
      el.root?.classList.toggle('in-room', !!r);
      if (S.mode === 'native') applyMediaPrefs();
      refreshMenu();
      return S.open ? { id: S.animeId, ep: S.ep } : null;
    },
    look() {
      if (!S.open) return { open: false };
      const v = el.video, native = S.mode === 'native', now = Date.now();
      const since = now - (S.embedTick || 0);
      return {
        open: S.open, id: S.animeId, ep: S.ep, mode: native ? 'native' : linked() ? 'linked' : S.mode === 'embed' && !S.current?.bridge ? 'embed' : null,
        started: S.started, failed: S.failed, blocked: !!S.blocked, source: S.current?.label || '',
        // MegaPlay reports its position a few times a second, so fill in the time since the last report.
        time: native ? v.currentTime : (S.embedTime?.t || 0) + (linked() && S.embedTime && !S.embedPaused && since < 1500 ? since / 1000 : 0),
        dur: Number.isFinite(mediaDur()) ? mediaDur() : 0,
        paused: native ? v.paused : S.embedPaused,
        busy: native ? v.seeking || v.readyState < 3 : since > 2000 || !S.embedMoved,
        settled: native || now - (S.embedToggledAt || 0) > 2000,
        ended: native ? v.ended : S.ended, intro: S.marks.intro ? S.marks.intro.start : -1,
      };
    },
    launch,
    play() { if (bridged()) toggleEmbed(false); else if (S.mode === 'native') playVideo(S.playToken); },
    pause() { if (bridged()) toggleEmbed(true); else if (S.mode === 'native') el.video.pause(); },
    seek(t) {
      if (S.ended) hideNextCard();
      moveTo(t);
      if (bridged() && S.embedTime) S.embedTime = { t, d: S.embedTime.d };
    },
    rate(r) { if (S.mode === 'native' && el.video.playbackRate !== r) el.video.playbackRate = r; },
    // Let taps reach the frame, for browsers that only start video from a tap inside it.
    letTap() { if (linked()) el.root.classList.add('needs-tap'); },
    // Put sources that can follow a room first, and move to one. False when this episode has none.
    follow() {
      const s = S.servers.filter(x => x.lang === S.lang && x !== S.current && canFollow(x) && x.health !== 'dead')
        .sort((a, b) => (a.health === 'failed') - (b.health === 'failed') || !!a.bridge - !!b.bridge)[0];
      if (!s) return false;
      if (s.health === 'failed') { s.health = 'unknown'; s.reason = ''; }
      switchServer(s, false);
      S.follow = true;
      return true;
    },
    flash, showUI,
  };

  return { launch, close, escape, isOpen: () => S.open, remote };
})();

window.Player = Player;
window.launchPlayer = (id, ep) => Player.launch(id, ep ?? Store.lastEpisode(Number(id)) ?? 1);
window.closePlayer = () => Player.close();
