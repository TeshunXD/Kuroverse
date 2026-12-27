// Watch together: the browser's side of a room (the server's is rooms.js).
//
// A room is one line of state: the episode, whether it plays, and the position at a moment on the server's
// clock. This file measures how far this device's clock is from that one, works out where the video should
// be right now, and steers the player there. Steering goes through Player.remote and is never sent to the
// room. Only the hooks below, which the player calls for something the user did, send anything.
//
// It is idle until someone starts or opens a room: no requests, no timers.
const Together = (() => {
  const API = '/api/room';
  const PROTOCOL = 'kvroom1';
  const SAVED = 'kv_room';            // sessionStorage: { code, key, at }, to come back after a reload
  const NAME = 'kv_room_name';        // localStorage
  const RESUME = 10 * 60 * 1000;      // rooms.js keeps an empty room this long
  const PING = 40000, CLOCK = 20 * 60000, GIVE_UP = 6 * 60000;

  // How far off is still fine, in seconds. Our own video can be nudged by speed, so it is held closely.
  // MegaPlay can only jump, which stutters, and reports its position a few times a second at best.
  const NATIVE = { inTime: 0.5, jump: 1.5 }, LINKED = { inTime: 2.5, jump: 2.5 };
  const NUDGE_FROM = 0.12, NUDGE_TO = 0.05, NUDGE_MAX = 0.06;

  const STATUS = {
    ok: ['In time', 'good'], about: ['About in time', 'good'], late: ['Catching up', 'busy'], load: ['Loading', 'busy'],
    buf: ['Buffering', 'busy'], ready: ['Ready', 'good'], tap: ['Needs a tap', 'busy'], away: ['Paused on their device', 'busy'],
    cant: ['Can\'t sync', 'bad'], none: ['No working source', 'bad'], gone: ['Reconnecting', 'busy']
  };
  const REACTIONS = [['favorite', 'Love'], ['sentiment_very_satisfied', 'Laugh'], ['local_fire_department', 'Fire'], ['sentiment_stressed', 'Shock'], ['sentiment_sad', 'Sad']];
  const ERRORS = {
    none: 'That room doesn\'t exist or has ended. Check the code, or ask for a new link.',
    expired: 'This room has ended. Rooms last up to 12 hours.',
    full: 'That room is full. A room holds 8 people.',
    busy: 'Too many tries. Wait a few minutes, then try again.',
    down: 'Rooms aren\'t available right now. Everything else on the site works as usual.',
    replaced: 'This room is now open in another tab, so this one left it.',
    lost: 'Couldn\'t reconnect to the room. The video keeps playing.',
    code: 'That code doesn\'t look right. It has 10 letters and numbers.'
  };
  const WHY = { 4001: 'replaced', 4403: 'full', 4404: 'none', 4410: 'expired', 4429: 'busy', 4503: 'down' };

  let R = null;                                     // the room, or null
  const ui = { panel: false, error: '', work: '', noFollow: false, page: '' };
  const $ = id => document.getElementById(id);
  const V = () => Player.remote;
  const tick0 = () => performance.now();

  /* ---------- codes, names ---------- */
  function readCode(text) {
    text = String(text || '').trim();
    const at = text.lastIndexOf('#/room/');
    if (at >= 0) text = text.slice(at + 7);
    const code = text.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
    return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(code) ? code : null;
  }
  const pretty = code => code.slice(0, 5) + '-' + code.slice(5);
  const link = code => location.origin + location.pathname + '#/room/' + code;
  const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const myName = () => { try { return (localStorage.getItem(NAME) || '').slice(0, 60); } catch { return ''; } };
  const store = data => { try { data ? sessionStorage.setItem(SAVED, JSON.stringify(data)) : sessionStorage.removeItem(SAVED); } catch {} };
  const saved = () => { try { const s = JSON.parse(sessionStorage.getItem(SAVED)); return s && readCode(s.code) && Date.now() - s.at < RESUME ? s : null; } catch { return null; } };

  /* ---------- checking what arrives ---------- */
  const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const num = (v, min, max) => typeof v === 'number' && v >= min && v <= max;
  const text = v => (typeof v === 'string' ? v.replace(/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u206f]/gu, '').slice(0, 60) : '') || 'Someone';
  const goodState = m => int(m.v, 1, 1e9) && int(m.ep, 1, 20000) && typeof m.playing === 'boolean' && num(m.pos, 0, 1e5) && num(m.at, 1, 1e14) && num(m.now, 1, 1e14);
  const goodPeople = m => Array.isArray(m.people) && m.people.length <= 40 && m.people.every(p => p && int(p.n, 1, 1e9));

  function read(data) {
    if (typeof data !== 'string' || data.length > 20000) return null;
    let m;
    try { m = JSON.parse(data); } catch { return null; }
    if (!m || typeof m !== 'object') return null;
    const ok = { hi: () => goodState(m) && goodPeople(m) && int(m.you, 1, 1e9) && int(m.show, 1, 1e8), state: () => goodState(m), no: () => goodState(m), people: () => goodPeople(m),
      time: () => num(m.c, 0, 1e14) && num(m.now, 1, 1e14), re: () => int(m.n, 1, 1e9) && int(m.r, 0, REACTIONS.length - 1) }[m.t];
    return ok?.() ? m : null;
  }

  /* ---------- connection ---------- */
  function enter(code, key, how = {}) {
    if (R) leave(true);
    R = {
      code, key: key || b64(crypto.getRandomValues(new Uint8Array(16))), how, ws: null, live: false, n: 0, people: [], host: 0, mode: 'all',
      show: 0, state: null, mine: null, q: 0, off: 0, rtt: Infinity, clockAt: 0, tries: 0, lostAt: 0, heard: 0, pinged: 0,
      shift: 0, lead: 0.4, status: 'load', since: 0, sent: '', sentAt: 0, timers: [], tickAt: 0, notes: []
    };
    fresh();
    connect();
    R.timers.push(setInterval(tick, 500));
    draw();
  }

  // What is known about the video in the player. Forgotten when another video loads.
  function fresh() {
    Object.assign(R, { ran: false, held: false, retried: 0, played: 0, sought: 0, settling: false, wait: 3000, busyAt: 0, moved: false, toggled: 0, fineAt: 0, nudging: false, asked: -1, loadAt: tick0(), source: '' });
  }

  function connect() {
    const r = R, name = myName();
    let ws;
    try { ws = new WebSocket(location.origin.replace(/^http/, 'ws') + API, [PROTOCOL, r.code, r.key, ...(name ? [b64(new TextEncoder().encode(name))] : [])]); }
    catch { failed('down'); return; }
    r.ws = ws;
    r.heard = r.pinged = tick0();
    ws.onmessage = e => {
      if (R !== r || r.ws !== ws) return;
      r.heard = tick0();
      const m = e.data === 'pong' ? null : read(e.data);
      if (m) receive(m);
    };
    ws.onclose = e => { if (R === r && r.ws === ws) closed(WHY[e.code] || ''); };
  }

  function closed(why) {
    const r = R, was = r.live;
    r.live = false;
    if (r.ws) { r.ws.onclose = r.ws.onmessage = null; try { r.ws.close(); } catch {} r.ws = null; }
    if (['replaced', 'full', 'none', 'expired'].includes(why) || (!r.n && (why || r.tries >= 3))) { failed(why || 'down'); return; }
    if (was) { r.lostAt = tick0(); r.mine = null; V().rate(1); }
    if (r.lostAt && tick0() - r.lostAt > GIVE_UP) { failed('lost'); return; }
    // Soon at first, then up to 20 s apart, never all at the same moment.
    const wait = (why === 'busy' ? 20000 : Math.min(20000, 500 * 2 ** r.tries)) * (0.75 + Math.random() / 2);
    r.tries++;
    clearTimeout(r.retry);
    r.retry = setTimeout(() => { if (R === r && !r.ws) connect(); }, wait);
    draw();
  }

  function hurry() {
    if (!R || R.ws || !R.retry) return;
    clearTimeout(R.retry);
    connect();
  }

  function failed(why) {
    const joined = R.n;
    stop();
    ui.error = ERRORS[why] || ERRORS.down;
    if (joined || Player.isOpen() || router.path !== '/room') toast(ui.error);
    ui.page = 'error';
    if (router.path === '/room' && !joined) router.resolve();
    if (Player.isOpen()) draw();
  }

  function stop() {
    const r = R;
    R = null;
    r.timers.forEach(clearInterval);
    clearTimeout(r.retry);
    clearTimeout(r.later);
    if (r.ws) { r.ws.onclose = r.ws.onmessage = null; }
    store(null);
    ui.noFollow = false;
    if (r.hooked) V().join(null);
    draw();
  }

  function leave(quiet) {
    if (!R) return;
    const ws = R.ws;
    if (ws) {
      try { ws.send('{"t":"bye"}'); } catch {}
      try { ws.close(1000, 'bye'); } catch {}
    }
    stop();
    if (!quiet) toast('You left the room. The video keeps playing');
  }

  function send(msg) {
    if (!R?.live || R.ws?.readyState !== 1) return false;
    R.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    return true;
  }

  /* ---------- the shared clock ---------- */
  const now = () => tick0() + R.off;
  function askTime(n = 1) {
    for (let i = 0; i < n; i++) setTimeout(() => R && send({ t: 'time', c: tick0() }), i * 200);
    R.clockAt = tick0();
  }

  /* ---------- what the room says ---------- */
  function receive(m) {
    const r = R;
    if (m.t === 'time') {
      const rtt = tick0() - m.c;
      // The quickest round trip has the least room for error.
      if (rtt >= 0 && rtt <= r.rtt * 1.1 + 2) { r.rtt = rtt; r.off = m.now + rtt / 2 - tick0(); }
      return;
    }
    if (m.t === 're') { react(m.n, m.r); return; }
    if (m.t === 'people') { people(m); draw(); return; }
    if (m.t === 'hi') { welcome(m); return; }
    if (m.v < r.state.v) return;
    const old = r.state;
    r.state = { v: m.v, ep: m.ep, playing: m.playing, pos: m.pos, at: m.at, hold: !!m.hold };
    if (r.mine && int(m.q, 0, 1e9) && (m.by === r.n || m.t === 'no') && m.q >= r.mine.q) r.mine = null;
    if (m.t === 'no') { if (m.why === 'host') onlyHost(); }
    else if (int(m.by, 1, 1e9) && m.by !== r.n && m.v > old.v) {
      const who = text(m.name);
      if (m.a === 'play') note(`${who} pressed play`, 'play_arrow');
      if (m.a === 'pause') note(`${who} paused`, 'pause');
      if (m.a === 'seek') note(`${who} jumped to ${clockText(m.pos)}`, 'timeline', 'seek');
      if (m.a === 'ep') note(m.auto ? `Episode ${m.ep}` : `${who} started episode ${m.ep}`, 'skip_next');
    }
    if (m.a === 'seek' && m.by !== r.n && m.v > old.v) r.moveNow = true;
    tick();
  }

  function clockText(t) {
    t = Math.floor(t);
    const h = Math.floor(t / 3600), p = n => String(n).padStart(2, '0');
    return (h ? h + ':' + p(Math.floor(t % 3600 / 60)) : Math.floor(t / 60)) + ':' + p(t % 60);
  }

  function people(m) {
    const r = R;
    r.people = m.people.map(p => ({ n: p.n, name: text(p.name), s: STATUS[p.s] ? p.s : 'load', d: num(p.d, 0, 1e5) ? p.d : 0, i: num(p.i, 0, 1e5) ? p.i : -1 }));
    r.host = int(m.host, 0, 1e9) ? m.host : 0;
    r.mode = m.mode === 'host' ? 'host' : 'all';
    const ev = m.ev;
    if (!ev || typeof ev !== 'object') return;
    const who = text(ev.name), me = ev.n === r.n;
    if (ev.k === 'join' && !me) note(`${who} joined`, 'person_add');
    if (ev.k === 'left' && !me) note(`${who} left`, 'person_remove');
    if (ev.k === 'gone' && !me) note(`${who} lost connection`, 'wifi_off');
    if (ev.k === 'back' && !me) note(`${who} is back`, 'person_add');
    if (ev.k === 'host') note(me ? 'You are the host now' : `${who} is the host now`, 'star');
    if (ev.k === 'mode' && !me) note(r.mode === 'host' ? 'Only the host controls playback now' : 'Everyone can control playback now', 'tune');
  }

  function welcome(m) {
    const r = R, first = !r.n;
    Object.assign(r, { live: true, n: m.you, show: m.show, tries: 0, sent: '', rtt: Infinity });
    // Close enough to begin with; the replies to askTime make it exact.
    r.off = m.now - tick0();
    r.state = { v: m.v, ep: m.ep, playing: m.playing, pos: m.pos, at: m.at, hold: !!m.hold };
    people(m);
    askTime(3);
    keep();
    ui.error = '';
    if (first) {
      const p = V().look();
      if (!p.open || p.id !== r.show) {
        // Leave the show's own page under the player, for when it is closed.
        if (location.hash !== '#/anime/' + r.show) { history.replaceState(null, '', '#/anime/' + r.show); router.resolve(); }
      }
      r.hooked = true;
      V().join(hooks);
      if (!p.open || p.id !== r.show) V().launch(r.show, r.state.ep);
      ui.page = '';
    } else {
      note('Back in the room', 'wifi');
      const p = V().look(), g = goal();
      // Nobody else was here meanwhile, so the room takes up where this video is.
      if (r.people.length === 1 && may() && p.started && p.ep === g.ep && p.mode !== 'embed' && Math.abs(p.time - g.pos) > 1) act({ a: 'seek', p: Math.max(0, p.time - r.shift), ...(!p.paused && { go: 1 }) });
    }
    draw();
    tick();
  }

  const keep = () => store({ code: R.code, key: R.key, at: Date.now() });

  /* ---------- where the video should be ---------- */
  // In this video's own time, which `shift` moves for someone on another version. A jump starts a moment in the
  // future, so that everyone has time to load; until then this is a little before the target.
  function goal() {
    const s = R.mine || R.state, run = s.playing && !s.hold;
    return { ep: R.state.ep, run, hold: s.hold, playing: s.playing, pos: Math.max(0, s.pos + (run ? (now() - s.at) / 1000 : 0) + R.shift) };
  }

  const may = () => R.mode === 'all' || R.host === R.n;
  const onlyHost = () => toast('Only the host controls playback in this room');

  // The user did something. Do it here at once, and let the room's answer replace it when it arrives.
  function act(m, later) {
    const r = R, g = goal(), q = ++r.q, base = r.mine || r.state;
    const pos = g.run ? Math.max(0, g.pos - r.shift) : base.pos;
    const next = { q, until: tick0() + 4000, playing: base.playing, hold: base.hold, pos, at: now() };
    if (m.a === 'play') Object.assign(next, { playing: true, hold: false });
    if (m.a === 'pause') Object.assign(next, { playing: false, hold: false, pos: m.p ?? pos });
    if (m.a === 'seek') Object.assign(next, { pos: m.p, at: now() + 700, ...(m.go && { playing: true, hold: false }) });
    r.mine = next;
    if (m.a === 'seek') r.moveNow = true;
    // Holding an arrow key is one jump, not twenty.
    clearTimeout(r.later);
    const go = () => { r.waiting = null; if (R === r) send({ t: 'act', q, v: r.state.v, s: Math.round(now()), ...m }); };
    if (later) { r.waiting = go; r.later = setTimeout(go, 220); }
    else { r.waiting?.(); go(); }
    // A browser that refused to start by itself allows it now, during the press.
    if (next.playing && !next.hold && V().look().blocked) catchUp(); else tick();
  }

  // Called by the player. See `room` in player.js.
  const hooks = {
    launch(id, ep) {
      if (id !== R.show) { leave(true); return false; }
      if (ep === R.state.ep) { fresh(); return false; }
      if (!R.live) toast('Not connected to the room right now');
      else if (!may()) onlyHost();
      else send({ t: 'act', a: 'ep', q: ++R.q, ep, from: R.state.ep });
      return true;
    },
    autoNext(ep) {
      if (may()) send({ t: 'act', a: 'ep', q: ++R.q, ep, from: R.state.ep, auto: 1 });
      return true;
    },
    startAt(own) {
      fresh();
      if (!R.live && !R.lostAt) return own;
      const g = goal(), end = Math.max(0, ...R.people.filter(p => p.n !== R.n).map(p => p.d));
      return (R.asked = end && g.pos > end - 2 ? 0 : g.pos + (g.run ? 0.8 : 0));
    },
    waiting: () => R.live && !goal().run,
    toggle() {
      if (!R.live) return false;
      const g = goal(), p = V().look();
      // Stopped only here: join in again without touching the others.
      if (g.run && p.paused && !p.ended) { catchUp(); return true; }
      if (!may()) { onlyHost(); return true; }
      if (p.ended) act({ a: 'seek', p: 0, go: 1 });
      else if (g.run) act({ a: 'pause', p: Math.max(0, p.time - R.shift) });
      else act({ a: 'play' });
      V().flash(g.run && !p.ended ? 'pause' : 'play_arrow');
      V().showUI();
      return true;
    },
    seek(t) {
      if (!R.live) return false;
      if (!may()) { onlyHost(); return true; }
      const p = V().look();
      act({ a: 'seek', p: Math.max(0, Math.min(p.dur ? p.dur - 0.5 : 1e5, t) - R.shift) }, true);
      return true;
    },
    seekBy(dt) {
      if (!R.live) return false;
      if (V().look().started) {
        hooks.seek(goal().pos + dt);
        if (may()) V().flash(dt < 0 ? 'fast_rewind' : 'fast_forward', `${dt > 0 ? '+' : ''}${dt}s`);
        V().showUI();
      }
      return true;
    }
  };

  function catchUp() {
    const g = goal();
    Object.assign(R, { held: false, ran: false, retried: 0, played: tick0() });
    jump(g.pos, true);
    V().play();
    tick();
  }

  /* ---------- steering ---------- */
  function jump(pos, run) {
    V().rate(1);
    V().seek(R.asked = pos + (run ? R.lead : 0));
    R.sought = tick0();
    R.settling = run;
    R.nudging = false;
  }

  // Runs twice a second, and at once when something changed. Only looks and steers; it never tells the room to do anything.
  function tick() {
    const r = R, t = tick0();
    if (!r) return;
    const gap = t - r.tickAt;
    r.tickAt = t;
    if (r.live) {
      // After sleep the two clocks may no longer agree.
      if (gap > 5000 && r.n && !document.hidden) { r.rtt = Infinity; askTime(2); }
      else if (t - r.clockAt > CLOCK) { r.rtt = Math.max(r.rtt * 2, 40); askTime(1); keep(); }
      if (r.pinged && r.heard < r.pinged && t - r.pinged > 12000) { closed(''); return; }
      if (t - r.pinged > PING) { r.pinged = t; send('ping'); }
    }
    if (!r.state) return;
    if (r.mine && t > r.mine.until) r.mine = null;
    let p = V().look();
    if (!p.open) return;
    const g = goal();
    if (r.live && (p.id !== r.show || p.ep !== g.ep)) {
      ui.noFollow = false;
      r.sent = '';
      V().launch(r.show, g.ep);
      p = V().look();
    }
    if (p.source !== r.source) { if (r.source && p.source) r.shift = 0; if (p.source) r.source = p.source; }
    const s = !r.live ? r.status : p.failed ? 'none' : !p.started ? loading(p, g) : p.mode === 'embed' ? 'cant' : steer(p, g, p.mode === 'linked');
    if (s !== r.status) { r.status = s; r.since = t; }
    report(p);
    draw(p, g);
  }

  function loading(p, g) {
    // Some browsers load nothing until told to play. It is paused again as soon as it has something to show.
    if (p.mode === 'native' && !g.run && tick0() - R.loadAt > 6000) { R.loadAt = tick0(); V().play(); }
    return p.blocked ? 'tap' : 'load';
  }

  function steer(p, g, linked) {
    const r = R, t = tick0(), limit = linked ? LINKED : NATIVE, fine = linked ? 'about' : 'ok';
    const past = p.dur > 0 && g.pos >= p.dur - 1;
    // Someone jumped: go there now, whatever this video was in the middle of.
    if (r.moveNow) {
      Object.assign(r, { moveNow: false, wait: 3000, ran: false });
      if (!past) { jump(g.pos, g.run); p = { ...p, busy: true, time: g.pos }; }
    }
    r.over = past && !r.ran && !p.ended;

    if (!g.run) {
      r.ran = r.held = false;
      if (!p.paused) { if (p.settled) V().pause(); }
      else if (!past && t - r.sought > 700 && Math.abs((p.dur ? p.time : R.asked) - g.pos) > (linked ? 1 : 0.1)) jump(g.pos, false);
      V().rate(1);
      return !g.hold ? fine : !linked && p.busy ? 'load' : 'ready';
    }
    // The room is past the end of this version. Let it finish, but don't jump to its last second, which would
    // mark the episode as watched for someone who only just came in.
    if (past) { if (r.over && !p.paused && p.settled) V().pause(); V().rate(1); return fine; }

    if (p.paused) {
      if (r.held) return 'away';
      if (p.blocked) return 'tap';
      if (r.ran && !p.ended) {
        // The device stopped it: a call, headphones, another app. Try once, then leave it to the user.
        if (document.hidden || (r.retried && t - r.retried < 10000)) { r.held = true; return 'away'; }
        r.retried = t;
      }
      r.ran = false;
      if (t - r.played > 1500) {
        r.played = t;
        if (Math.abs(p.time - g.pos) > limit.inTime) jump(g.pos, true);
        V().play();
      }
      return 'late';
    }

    if (p.busy) {
      r.busyAt = r.busyAt || t;
      const stuck = t - r.busyAt;
      if (linked && !r.moved && stuck > 4000) { V().letTap(); return 'tap'; }
      // MegaPlay only has a toggle. If it stays still, it may have taken a play for a pause.
      if (linked && r.moved && stuck > 8000 && t - r.toggled > 8000) { r.toggled = t; V().play(); }
      return stuck > 1200 || r.status === 'load' ? 'buf' : r.status;
    }
    r.busyAt = 0;
    r.moved = r.ran = true;
    if (t - r.sought < 900) return r.status === 'load' ? 'late' : r.status;

    const off = p.time - g.pos, far = Math.abs(off);
    // Learn how long a jump takes here, so the next one lands in time.
    if (r.settling) { r.settling = false; r.lead = Math.max(0, Math.min(6, r.lead - off * 0.7)); }
    if (far <= limit.inTime) { r.fineAt = r.fineAt || t; if (t - r.fineAt > 30000) r.wait = 3000; } else r.fineAt = 0;

    if (far > limit.jump) {
      V().rate(1);
      // A connection that can't keep up would only stutter more if it jumped all the time.
      if (t - r.sought > r.wait) { r.wait = Math.min(60000, r.wait * 2); jump(g.pos, true); }
    } else if (!linked) {
      r.nudging = far > (r.nudging ? NUDGE_TO : NUDGE_FROM);
      V().rate(r.nudging ? Math.round((1 - Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, off * 0.4))) * 1000) / 1000 : 1);
    }
    return far <= limit.inTime ? fine : 'late';
  }

  // Tell the others how it goes, only when that changed and lasted.
  function report(p) {
    const r = R, t = tick0(), s = r.status;
    if (!r.live) return;
    const msg = { t: 'st', e: r.state.ep, s, d: p.started ? Math.round(p.dur * 10) / 10 : 0, i: p.started ? Math.round(p.intro * 10) / 10 : -1 };
    const key = JSON.stringify(msg);
    if (key === r.sent || (s === 'load' && !r.sent)) return;
    const urgent = r.state.hold || !r.sent;
    if (!urgent && (t - r.sentAt < 2500 || (['late', 'buf', 'load'].includes(s) && t - r.since < 1500))) return;
    if (send(msg)) { r.sent = key; r.sentAt = t; }
  }

  /* ---------- notices, reactions ---------- */
  function note(msg, ic, kind = '') {
    const box = $('roomStage')?.querySelector('.kp-room-notes');
    if (!box) return;
    if (kind) box.querySelectorAll(`[data-kind="${kind}"]`).forEach(x => x.remove());
    while (box.children.length > 2) box.firstChild.remove();
    const el = document.createElement('div');
    if (kind) el.dataset.kind = kind;
    el.innerHTML = icon(ic) + '<span dir="auto"></span>';
    el.lastChild.textContent = msg;
    box.append(el);
    setTimeout(() => el.remove(), 4000);
  }

  function react(n, r) {
    const box = $('roomStage')?.querySelector('.kp-room-reacts');
    if (!box || box.children.length > 12) return;
    const el = document.createElement('div');
    el.style.right = 4 + Math.random() * 12 + '%';
    el.innerHTML = icon(REACTIONS[r][0]) + '<span dir="auto"></span>';
    el.lastChild.textContent = n === R.n ? 'You' : R.people.find(p => p.n === n)?.name || '';
    box.append(el);
    setTimeout(() => el.remove(), 2600);
  }

  /* ---------- what is on screen ---------- */
  const set = (el, html) => {
    if (!el || el._html === html) return;
    // Redrawing must not take the keyboard's place away.
    const had = el.contains(document.activeElement) && document.activeElement.dataset.room;
    el._html = html;
    el.innerHTML = html;
    if (had) el.querySelector(`[data-room="${had}"]`)?.focus({ preventScroll: true });
  };

  function otherVersion(p) {
    const r = R;
    if (!p?.started || !p.dur || p.mode === 'embed') return '';
    const others = r.people.filter(x => x.n !== r.n && x.d > 0), ref = others.find(x => x.n === r.host) || others[0];
    if (!ref) return '';
    const len = Math.round(p.dur - ref.d), intro = p.intro >= 0 && ref.i >= 0 ? Math.round(p.intro - ref.i) : 0;
    if (Math.abs(len) < 4 && Math.abs(intro) < 3) return '';
    const whose = `<bdi>${esc(ref.name)}</bdi>'s`;
    return Math.abs(len) >= 4 ? `Your version is ${Math.abs(len)} s ${len > 0 ? 'longer' : 'shorter'} than ${whose}.` : `Your version's intro starts ${Math.abs(intro)} s ${intro > 0 ? 'later' : 'earlier'} than ${whose}.`;
  }

  function draw(p = V()?.look(), g = R?.state ? goal() : null) {
    const bar = $('roomBar');
    if (!bar) return;
    const inRoom = !!R?.n, btn = document.querySelector('.kp-room-btn');
    btn.classList.toggle('on', inRoom);
    btn.setAttribute('aria-expanded', ui.panel);
    bar.hidden = !inRoom;
    drawPanel();
    const stage = $('roomStage');
    if (!inRoom) { set(bar, ''); set(stage, ''); return; }
    if (!stage.firstChild) set(stage, '<div class="kp-room-notes" role="status"></div><div class="kp-room-reacts" aria-hidden="true"></div><div class="kp-room-wait"></div>');

    const me = R.status, person = x => {
      const mine = x.n === R.n, [label, tone] = !R.live && mine ? STATUS.gone : STATUS[mine && me ? me : x.s];
      return `<li class="is-${tone}"><i aria-hidden="true"></i><bdi>${esc(x.name)}</bdi>${mine ? '<em>you</em>' : ''}${x.n === R.host ? '<em>host</em>' : ''}<small>${mine && me === 'away' ? 'Paused here' : label}</small></li>`;
    };
    if (!bar.firstChild) {
      set(bar, `<div class="kp-room-row"><ul class="kp-room-people" aria-label="People in this room"></ul>
        <div class="kp-room-acts"><div class="kp-room-emo" role="group" aria-label="Reactions">${REACTIONS.map(([ic, label], i) => `<button data-room="re" data-r="${i}" title="${label}" aria-label="${label}">${icon(ic)}</button>`).join('')}</div>
        <button class="kp-btn" data-room="copy">${icon('link')}Invite</button><button class="kp-btn" data-room="leave">${icon('logout')}Leave</button></div></div><div class="kp-room-info" aria-live="polite"></div>`);
    }
    set(bar.querySelector('.kp-room-people'), R.people.map(person).join(''));

    const info = [];
    const line = (ic, words, more = '') => info.push(`<div>${icon(ic)}<p>${words}</p>${more}</div>`);
    if (!R.live) line('wifi_off', 'Connection to the room lost. Reconnecting. Until then, play and pause only change your own video.');
    else if (me === 'cant') {
      line('sync_disabled', `<b>${esc(p.source)} can't follow the room.</b> It runs on its own controls and doesn't say where it is, so play, pause and jumps won't reach it. ${ui.noFollow ? 'This episode has no other source that can.' : ''}`,
        (ui.noFollow ? '' : `<button class="kp-btn kp-btn-accent" data-room="follow">Try a source that can</button>`)
        + (may() ? `<button class="kp-btn" data-room="toggle">${icon(g.playing ? 'pause' : 'play_arrow')}${g.playing ? 'Pause' : 'Play'} for the others</button>` : ''));
    } else {
      if (R.over) line('flag', 'The room has reached the end of this episode.');
      const other = otherVersion(p);
      if (other || R.shift) line('compare_arrows', `${other} The room goes by time from the start, so scenes may not line up exactly. If they don't, shift your video.`,
        `<span class="kp-room-shift"><button class="kp-btn" data-room="shift-" aria-label="Shift 1 second earlier">−1 s</button><output>${R.shift > 0 ? '+' : R.shift < 0 ? '−' : ''}${Math.abs(R.shift)} s</output><button class="kp-btn" data-room="shift+" aria-label="Shift 1 second later">+1 s</button></span>`);
    }
    set(bar.querySelector('.kp-room-info'), info.join(''));

    const tapInside = p.mode === 'linked';
    set(stage.querySelector('.kp-room-wait'), R.live && me === 'tap' && tapInside ? `<span>${icon('touch_app')}Tap the video to start it</span>`
      : R.live && (me === 'tap' || me === 'away') ? `<button class="kp-btn kp-btn-accent" data-room="catch">${icon('play_arrow')}${me === 'tap' ? 'Tap to join in' : 'Paused here. Tap to catch up'}</button>`
      : R.live && g.hold && p.started ? `<span>${icon('hourglass_top')}Waiting for everyone to load</span>` : '');
    stage.classList.toggle('is-asking', me === 'tap' || me === 'away');
  }

  function drawPanel() {
    const box = $('roomPanel');
    if (box.hidden === ui.panel) box.hidden = !ui.panel;
    if (!ui.panel) { set(box, ''); return; }
    const err = ui.error ? `<p class="kp-room-err" role="alert">${icon('error')}<span>${esc(ui.error)}</span></p>` : '';
    const name = `<label class="kp-room-field"><span>Your name (optional)</span><input type="text" data-room="name" maxlength="24" autocomplete="off" spellcheck="false" placeholder="Guest" value="${esc(myName())}"></label>`;
    const head = `<header><h3>Watch together</h3><button class="kp-icon" data-room="panel" aria-label="Close">${icon('close')}</button></header>`;
    if (!R?.n) {
      const busy = ui.work || R;
      set(box, `${head}<p>Start a room at this episode and send the link. Everyone who opens it watches in time with you.</p>${name}
        <button class="kp-btn kp-btn-accent" data-room="start" ${busy ? 'disabled' : ''}>${icon('group_add')}${busy ? 'Connecting…' : 'Start a room'}</button>${err}
        <form data-room="join"><label class="kp-room-field"><span>Or join with a code</span><input type="text" data-room="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCDE-12345"></label><button class="kp-btn" ${busy ? 'disabled' : ''}>Join</button></form>`);
      return;
    }
    const host = R.host === R.n, opt = (v, label) => `<button data-room="mode" data-mode="${v}" aria-pressed="${R.mode === v}" class="${R.mode === v ? 'on' : ''}" ${host ? '' : 'disabled'}>${label}</button>`;
    set(box, `${head}<label class="kp-room-field"><span>Link to this room</span><input type="text" data-room="link" readonly value="${esc(link(R.code))}"></label>
      <button class="kp-btn kp-btn-accent" data-room="copy">${icon('link')}Copy link</button>
      <p>Or give them the code <b class="kp-room-code">${pretty(R.code)}</b></p>${name}
      <div class="kp-room-field"><span>Who controls playback</span><div class="kp-seg" role="group" aria-label="Who controls playback">${opt('all', 'Everyone')}${opt('host', 'Only the host')}</div>
      <small>${host ? 'You are the host. If you leave, the person here longest takes over.' : 'The host can change this.'}</small></div>
      <p><small>Anyone with the link can join, up to 8 people. The room sees names, the episode and how each video is doing, not which sites you use.</small></p>${err}
      <button class="kp-btn" data-room="leave">${icon('logout')}Leave the room</button>`);
  }

  function panel(open) {
    ui.panel = open;
    if (!open) ui.error = '';
    draw();
    if (open) $('roomPanel').querySelector('input, button.kp-btn')?.focus({ preventScroll: true });
    else if ($('roomPanel').contains(document.activeElement) || document.activeElement === document.body) document.querySelector('.kp-room-btn').focus({ preventScroll: true });
  }

  /* ---------- buttons ---------- */
  async function start() {
    const p = V().look();
    if (!p.open || ui.work || R) return;
    const known = p.started && p.mode !== 'embed', was = Store.epProgress(p.id, p.ep);
    ui.work = 'start';
    ui.error = '';
    draw();
    let code = null, why = 'down';
    try {
      const res = await fetch(API, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        show: p.id, ep: p.ep, playing: known && !p.paused && !p.ended, pos: Math.min(43200, Math.round((known ? p.time : was && was.t < was.d * FINISHED_AT ? was.t : 0) * 1000) / 1000) }) });
      if (res.status === 429) why = 'busy';
      if (res.status === 201) code = readCode((await res.json()).code);
    } catch {}
    ui.work = '';
    if (!code) { ui.error = ERRORS[why]; draw(); return; }
    if (Player.isOpen()) enter(code);
  }

  async function invite() {
    const url = link(R.code);
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'Watch together on Kuroverse', url }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); toast('Link copied. Send it to a friend'); }
    catch { if (!ui.panel) panel(true); const box = document.querySelector('[data-room="link"]'); box.focus(); box.select(); toast('Copy the link from the box'); }
  }

  function saveName(value) {
    value = value.trim().slice(0, 24);
    if (value === myName()) return;
    try { value ? localStorage.setItem(NAME, value) : localStorage.removeItem(NAME); } catch {}
    send({ t: 'name', name: value });
  }

  function join(value) {
    const code = readCode(value);
    if (!code) { ui.error = ERRORS.code; ui.page = 'error'; return false; }
    ui.error = '';
    ui.page = 'joining';
    const s = saved();
    enter(code, s?.code === code ? s.key : null);
    return true;
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('button[data-room]');
    if (!b) {
      if (ui.panel && !e.target.closest('#roomPanel') && document.contains(e.target)) panel(false);
      return;
    }
    const d = b.dataset;
    if (d.room === 'panel') panel(!ui.panel);
    else if (d.room === 'start') { saveName(document.querySelector('[data-room="name"]').value); start(); }
    else if (!R) return;
    else if (d.room === 'copy') invite();
    else if (d.room === 'leave') { leave(); if (ui.panel) panel(false); }
    else if (d.room === 'mode') send({ t: 'mode', mode: d.mode });
    else if (d.room === 're') { if (tick0() - (R.reacted || 0) > 400) { R.reacted = tick0(); send({ t: 're', r: +d.r }); } }
    else if (d.room === 'follow') { ui.noFollow = !V().follow(); draw(); }
    else if (d.room === 'toggle') act({ a: goal().playing ? 'pause' : 'play' });
    else if (d.room === 'catch') catchUp();
    else if (d.room === 'shift-' || d.room === 'shift+') { R.shift = Math.max(-300, Math.min(300, R.shift + (d.room === 'shift+' ? 1 : -1))); R.wait = 3000; R.sought = 0; const g = goal(), p = V().look(); if (p.started) jump(g.pos, g.run); draw(); }
  });
  document.addEventListener('change', e => { if (e.target.dataset?.room === 'name') saveName(e.target.value); });
  document.addEventListener('focusin', e => { if (e.target.dataset?.room === 'link') e.target.select(); });
  document.addEventListener('submit', e => {
    if (e.target.dataset?.room !== 'join') return;
    e.preventDefault();
    const page = !e.target.closest('#roomPanel');
    const name = (page ? document : $('roomPanel')).querySelector('[data-room="name"]');
    if (name) saveName(name.value);
    join(e.target.querySelector('[data-room="code"]').value);
    if (page) router.resolve(); else draw();
  });
  // Before the player's own shortcuts: Escape closes the panel first, and Space presses the button it is on.
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && ui.panel && Player.isOpen()) { e.preventDefault(); e.stopImmediatePropagation(); panel(false); }
    else if ((e.key === ' ' || e.key === 'Enter') && e.target.closest?.('button[data-room], #roomPanel, #roomBar')) e.stopImmediatePropagation();
  }, true);

  document.addEventListener('player:close', () => {
    ui.panel = false;
    ui.error = '';
    if (R) { leave(true); toast('You left the room'); }
    draw();
  });
  document.addEventListener('visibilitychange', () => {
    if (!R || document.hidden) return;
    hurry();
    if (R.held) { R.held = false; R.ran = false; R.retried = 0; }
    tick();
  });
  addEventListener('online', hurry);
  addEventListener('offline', () => { if (R?.live) closed(''); });
  addEventListener('pagehide', () => { if (R?.n) keep(); });

  /* ---------- links and the page behind them ---------- */
  // The code sits after the #, which browsers don't send to servers. Take it out of the address bar too.
  let linked = null;
  function takeLink() {
    if (!location.hash.startsWith('#/room/')) return false;
    linked = location.hash.slice(7);
    history.replaceState(null, '', location.pathname + location.search + '#/room');
    return true;
  }
  takeLink();
  addEventListener('hashchange', () => { if (takeLink()) setTimeout(begin); });

  // Called once the site is ready, and again for a link opened while it is.
  function begin() {
    const code = linked, s = saved();
    linked = null;
    if (code !== null) { join(code); router.resolve(); }
    else if (s && !R) enter(s.code, s.key);
  }

  function page() {
    const wait = R && !R.n;
    if (wait || linked !== null) { beginPage(`<div class="wrap" style="padding-top:140px">${emptyHTML('group', 'Joining the room…', 'The episode opens by itself.')}</div>`); return; }
    const bad = ui.page === 'error' && ui.error;
    beginPage(`<div class="wrap" style="padding-top:140px">${emptyHTML('group', bad ? 'Couldn\'t join the room' : 'Join a room', bad ? esc(ui.error) : 'Watch an episode in time with friends. Enter the code they sent you, or open their link. To start a room, play an episode and press the people button at the top.',
      `<form class="room-form" data-room="join"><input type="text" data-room="code" aria-label="Room code" placeholder="ABCDE-12345" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="btn btn-accent">Join</button></form>`)}</div>`);
    ui.page = ui.error = '';
  }

  return { begin, page, inRoom: () => !!R?.n };
})();
