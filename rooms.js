// Watch together. One Durable Object per room holds who is there and one line of shared state:
// which episode, playing or not, and the position at a moment on this server's clock. Browsers work
// out the current position from that themselves, so nothing is sent while everyone just watches.
//
// Uses WebSocket hibernation: the object sleeps between messages and must be able to start again from
// storage (`room`) and what is attached to each socket. No timers here, only alarms.

const PROTOCOL = 'kvroom1';
const CODE = /^[0-9A-HJKMNP-TV-Z]{10}$/;     // 50 random bits, without letters that look alike
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const KEY = /^[A-Za-z0-9_-]{22}$/;           // a member's own secret, so only they can take their seat back

const MAX_MEMBERS = 8;
const MAX_MESSAGE = 512;                     // characters
const MAX_NAME = 24;
const MAX_POSITION = 12 * 3600;
const LIFETIME = 12 * 3600 * 1000;
const EMPTY = 10 * 60 * 1000;                // an empty room is deleted after this
const SEAT = 30 * 1000;                      // someone whose connection dropped keeps their place this long
const SILENT = 135 * 1000;                   // no ping for this long: the connection is dead
const LOAD_WAIT = 15 * 1000;                 // a new episode waits at most this long for everyone to load

// ok: in time   about: in time as far as its player can tell   late: catching up   load, buf   ready: loaded, waiting
// tap: the browser wants a tap first   away: paused by the device   cant: a player that can't follow   none: no source works
const STATES = ['ok', 'about', 'late', 'load', 'buf', 'ready', 'tap', 'away', 'cant', 'none'];

// Close codes the browser understands. A failed upgrade tells it nothing, so refusals are sent this way too.
export const CLOSE = { replaced: 4001, full: 4403, none: 4404, expired: 4410, busy: 4429, down: 4503 };

const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const seconds = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_POSITION;
const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

// Names are other people's text. Browsers still have to treat them as such.
function cleanName(v) {
  if (typeof v !== 'string') return '';
  const s = v.slice(0, 200).normalize('NFC')
    .replace(/[\p{Cc}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0]/gu, '')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, MAX_NAME).join('').trim();
}

function fromBase64url(s) {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  } catch { return ''; }
}

/* ---------- in the Worker ---------- */

// Accept the connection only to say why it is refused.
function refuse(why) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.close(CLOSE[why], why);
  return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': PROTOCOL } });
}

// POST /api/room makes a room and answers with its code. GET /api/room is the WebSocket.
// The code travels in the handshake's protocol list, not in the address, which logs keep.
export async function handleRoom(request, env, url, allow) {
  const upgrade = (request.headers.get('Upgrade') || '').toLowerCase() === 'websocket';
  const origin = request.headers.get('Origin'), site = request.headers.get('Sec-Fetch-Site');
  // Browsers send Origin with both of these, so nothing is accepted without it.
  if (origin !== url.origin || (site && site !== 'same-origin')) return reply({ error: 'forbidden' }, 403);
  const ip = request.headers.get('CF-Connecting-IP') || '';

  if (upgrade && request.method === 'GET') {
    const [protocol, code = '', key = '', name = ''] = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(s => s.trim());
    if (protocol !== PROTOCOL) return reply({ error: 'bad request' }, 400);
    if (!env.ROOMS) return refuse('down');
    if (!allow('j' + ip, 40, 60000)) return refuse('busy');
    if (!CODE.test(code) || !KEY.test(key) || name.length > 300) return refuse('none');
    try {
      const res = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room/join', {
        headers: { Upgrade: 'websocket', 'x-key': key, 'x-name': name },
      });
      if (res.status === 101) return new Response(null, { status: 101, webSocket: res.webSocket, headers: { 'Sec-WebSocket-Protocol': PROTOCOL } });
      const why = (await res.json()).error;
      // Guessing codes: ten wrong ones and this address has to wait.
      if (why === 'none' && !allow('g' + ip, 10, 600000)) return refuse('busy');
      return refuse(CLOSE[why] ? why : 'down');
    } catch { return refuse('down'); }           // over the daily allowance, or the class is missing
  }

  if (request.method !== 'POST') return reply({ error: 'method not allowed' }, 405);
  if (!env.ROOMS) return reply({ error: 'unavailable' }, 503);
  if (!allow('m' + ip, 20, 3600000)) return reply({ error: 'busy' }, 429);
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('Content-Type') || '') || Number(request.headers.get('Content-Length')) > MAX_MESSAGE) return reply({ error: 'bad request' }, 400);
  let body = null;
  try { const text = await request.text(); if (text.length <= MAX_MESSAGE) body = JSON.parse(text); } catch {}
  if (!body || !int(body.show, 1, 1e8) || !int(body.ep, 1, 20000) || !seconds(body.pos) || typeof body.playing !== 'boolean') return reply({ error: 'bad request' }, 400);
  const code = [...crypto.getRandomValues(new Uint8Array(10))].map(b => LETTERS[b & 31]).join('');
  try {
    const res = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room/new', {
      method: 'POST', body: JSON.stringify({ show: body.show, ep: body.ep, pos: body.pos, playing: body.playing }),
    });
    return res.ok ? reply({ code }, 201) : reply({ error: 'unavailable' }, 503);
  } catch { return reply({ error: 'unavailable' }, 503); }
}

/* ---------- the room ---------- */

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    this.room = null;
    this.rates = new WeakMap();
    this.joins = { n: 0, until: 0 };
    // Answered without waking the object. Browsers use it to notice a dead connection, and so does live().
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // room: { show, ep, v, playing, pos, at, hold, still, host, mode, next, made, empty, gone: [{ n, key, name, until }] }
  //   While playing, the position is pos + (now - at). hold: a new episode is waiting for people to load until then.
  //   still: everyone went, so the position stands still until someone is back.
  async load() {
    if (!this.room) this.room = await this.ctx.storage.get('room') || null;
    if (this.room && Date.now() > this.room.made + LIFETIME) await this.end('expired');
    return this.room;
  }

  async save() {
    await this.ctx.storage.put('room', this.room);
    const r = this.room;
    const at = Math.min(r.made + LIFETIME, r.empty ? r.empty + EMPTY : Infinity, r.hold || Infinity, ...r.gone.map(g => g.until));
    if (at === this.alarmAt) return;
    this.alarmAt = at;
    await this.ctx.storage.setAlarm(at);
  }

  async end(why) {
    for (const ws of this.ctx.getWebSockets()) try { ws.close(CLOSE[why], why); } catch {}
    this.room = null;
    this.alarmAt = 0;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // Open connections with what is known about each, longest here first.
  members(except) {
    return this.ctx.getWebSockets().filter(ws => ws !== except && ws.readyState === 1)
      .map(ws => ({ ws, me: ws.deserializeAttachment() })).filter(x => x.me && !x.me.out).sort((a, b) => a.me.n - b.me.n);
  }

  // Drop connections that stopped pinging, such as a phone that lost its network without saying so.
  prune(except) {
    const now = Date.now();
    let changed = false;
    for (const { ws, me } of this.members(except)) {
      const last = Math.max(me.at, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() || 0);
      if (now - last < SILENT) continue;
      this.dropped(ws, me, true);
      try { ws.close(1001, 'silent'); } catch {}
      changed = true;
    }
    return changed;
  }

  position(now = Date.now()) {
    const r = this.room;
    return Math.min(MAX_POSITION, r.playing && !r.hold && !r.still ? r.pos + Math.max(0, now - r.at) / 1000 : r.pos);
  }

  state(extra) {
    const { v, ep, playing, pos, at, hold } = this.room;
    return { t: 'state', now: Date.now(), v, ep, playing, pos, at, hold: hold ? 1 : 0, ...extra };
  }

  people(ev) {
    const row = ({ n, name, s, d, i }) => ({ n, name, s, d, i });
    return {
      t: 'people', host: this.room.host, mode: this.room.mode, ...(ev && { ev }),
      people: [...this.members().map(x => row(x.me)), ...this.room.gone.map(g => row({ ...g, s: 'gone' }))].sort((a, b) => a.n - b.n),
    };
  }

  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch {} }
  tell(msg, except) {
    const text = JSON.stringify(msg);
    for (const { ws } of this.members(except)) try { ws.send(text); } catch {}
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/new') {
      if (await this.load()) return reply({ error: 'taken' }, 409);
      const b = await request.json(), now = Date.now();
      this.room = { show: b.show, ep: b.ep, v: 1, playing: b.playing, pos: b.pos, at: now, hold: 0, still: 0, host: 0, mode: 'all', next: 1, made: now, empty: now, gone: [] };
      await this.save();
      return reply({ ok: true });
    }
    if (path !== '/join') return reply({ error: 'none' }, 404);

    const now = Date.now();
    if (now > this.joins.until) this.joins = { n: 0, until: now + 60000 };
    if (++this.joins.n > 60) return reply({ error: 'busy' }, 429);
    if (!await this.load()) return reply({ error: 'none' }, 404);
    const r = this.room;
    this.prune();

    const key = request.headers.get('x-key'), given = cleanName(fromBase64url(request.headers.get('x-name') || ''));
    const seat = this.members().find(x => x.me.key === key), left = r.gone.find(g => g.key === key);
    if (!seat && !left && this.members().length + r.gone.length >= MAX_MEMBERS) return reply({ error: 'full' }, 403);

    const back = seat?.me || left, n = back?.n || r.next++;
    if (seat) {
      seat.ws.serializeAttachment({ ...seat.me, out: 1 });
      try { seat.ws.close(CLOSE.replaced, 'replaced'); } catch {}
    }
    r.gone = r.gone.filter(g => g.key !== key);
    if (!r.host) r.host = n;
    r.empty = 0;
    if (r.still) Object.assign(r, { still: 0, at: now, v: r.v + 1 });

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const me = { n, key, name: given || back?.name || `Guest ${n}`, s: 'load', d: 0, i: -1, at: now };
    server.serializeAttachment(me);
    this.send(server, { ...this.people(), ...this.state(), t: 'hi', you: n, show: r.show });
    this.tell(this.people({ k: back ? 'back' : 'join', n, name: me.name }), server);
    await this.save();
    return new Response(null, { status: 101, webSocket: client });
  }

  // Messages: about two a second for a while, then ignored, then the connection is closed.
  allowed(ws, reaction) {
    const now = Date.now();
    const b = this.rates.get(ws) || { left: 25, reacts: 6, at: now, over: 0 };
    const gone = (now - b.at) / 1000;
    b.left = Math.min(25, b.left + gone * 2);
    b.reacts = Math.min(6, b.reacts + gone);
    b.over = Math.max(0, b.over - gone);
    b.at = now;
    this.rates.set(ws, b);
    if (b.left < 1) { if (++b.over > 40) this.kick(ws); return false; }
    b.left--;
    if (reaction && b.reacts < 1) return false;
    if (reaction) b.reacts--;
    return true;
  }

  kick(ws) { try { ws.close(CLOSE.busy, 'busy'); } catch {} }

  async webSocketMessage(ws, data) {
    const me = ws.deserializeAttachment();
    if (!me || me.out) return;
    if (typeof data !== 'string' || data.length > MAX_MESSAGE) { this.allowed(ws); this.kick(ws); return; }
    let m = null;
    try { m = JSON.parse(data); } catch {}
    if (!this.allowed(ws, m?.t === 're') || !m || typeof m !== 'object') return;
    const now = Date.now();

    if (m.t === 'time') { if (typeof m.c === 'number') this.send(ws, { t: 'time', c: m.c, now }); return; }
    const r = await this.load();
    if (!r) return;
    let changed = this.prune(ws);

    if (m.t === 're') { if (int(m.r, 0, 4)) this.tell({ t: 're', n: me.n, r: m.r }); }
    else if (m.t === 'act') changed = this.act(ws, me, m, now) || changed;
    else if (m.t === 'st') {
      if (!STATES.includes(m.s) || m.e !== r.ep) return;
      const d = seconds(m.d) ? Math.round(m.d * 10) / 10 : 0, i = seconds(m.i) ? Math.round(m.i * 10) / 10 : -1;
      if (m.s === me.s && d === me.d && i === me.i) return;
      ws.serializeAttachment({ ...me, s: m.s, d, i, at: now });
      this.tell(this.people());
      changed = this.release(now) || changed;
    } else if (m.t === 'name') {
      const name = cleanName(m.name) || `Guest ${me.n}`;
      if (name === me.name) return;
      ws.serializeAttachment({ ...me, name });
      this.tell(this.people());
    } else if (m.t === 'mode') {
      if (me.n !== r.host || !['all', 'host'].includes(m.mode) || m.mode === r.mode) return;
      r.mode = m.mode;
      this.tell(this.people({ k: 'mode', n: me.n, name: me.name }));
      changed = true;
    } else if (m.t === 'bye') {
      this.dropped(ws, me, false);
      try { ws.close(1000, 'bye'); } catch {}
      changed = true;
    }
    if (changed && this.room) await this.save();
  }

  // Play, pause, seek or change episode. True when the state changed. The order in which messages arrive here
  // decides between people who act at the same time, and everyone gets the same answer.
  act(ws, me, m, now) {
    const r = this.room;
    const q = int(m.q, 0, 1e9) ? m.q : 0;
    const no = why => { this.send(ws, this.state({ t: 'no', q, why })); return false; };
    if (r.mode === 'host' && me.n !== r.host) return no('host');
    // When it was pressed, on this clock. Believed only if it fits a normal delay.
    const s = typeof m.s === 'number' && m.s > now - 3000 && m.s <= now + 250 ? Math.min(m.s, now) : now;
    const done = extra => { r.v++; this.tell(this.state({ q, by: me.n, name: me.name, a: m.a, ...extra })); return true; };

    if (m.a === 'play') {
      if (r.playing && !r.hold) { this.send(ws, this.state({ q, by: me.n })); return false; }
      Object.assign(r, { playing: true, hold: 0, at: s });
      return done();
    }
    if (m.a === 'pause') {
      if (!r.playing) { this.send(ws, this.state({ q, by: me.n })); return false; }
      const here = this.position(s);
      // Stop where the person who paused was, unless they were behind or hadn't seen the latest change.
      const pos = m.v === r.v && seconds(m.p) && Math.abs(m.p - here) < 3 ? m.p : here;
      Object.assign(r, { playing: false, hold: 0, pos, at: now });
      return done();
    }
    if (m.a === 'seek') {
      if (!seconds(m.p)) return no('bad');
      // A moment for everyone to load the new spot before the clock moves on.
      Object.assign(r, { pos: m.p, at: now + 700, ...(m.go === 1 && { playing: true, hold: 0 }) });
      return done();
    }
    if (m.a === 'ep') {
      if (!int(m.ep, 1, 20000) || m.from !== r.ep) return no('old');
      if (m.ep === r.ep) return no('old');
      const members = this.members();
      // Auto next follows the host's episode ending, unless their player can't tell when that is.
      const host = members.find(x => x.me.n === r.host)?.me;
      if (m.auto === 1 && me.n !== r.host && host && !['cant', 'none'].includes(host.s)) return no('auto');
      Object.assign(r, { ep: m.ep, playing: true, pos: 0, at: now, hold: now + LOAD_WAIT });
      for (const x of members) x.ws.serializeAttachment({ ...x.me, s: 'load', d: 0, i: -1 });
      done({ auto: m.auto === 1 ? 1 : 0 });
      this.tell(this.people());
      return true;
    }
    return no('bad');
  }

  // Start a waiting episode once nobody is still loading, or the wait is over.
  release(now, late) {
    const r = this.room;
    if (!r.hold || (!late && this.members().some(x => x.me.s === 'load' || x.me.s === 'buf'))) return false;
    Object.assign(r, { hold: 0, at: now + 300, v: r.v + 1 });
    this.tell(this.state({ a: 'go' }));
    return true;
  }

  // A connection is gone. Someone who didn't leave on purpose keeps their place for a moment.
  dropped(ws, me, keep) {
    const r = this.room, now = Date.now();
    ws.serializeAttachment({ ...me, out: 1 });
    if (keep) r.gone.push({ n: me.n, key: me.key, name: me.name, until: now + SEAT });
    if (!this.members(ws).length) Object.assign(r, { pos: this.position(now), at: now, still: 1, empty: now });
    this.tell(this.people(keep ? { k: 'gone', n: me.n, name: me.name } : { k: 'left', n: me.n, name: me.name }), ws);
    if (!keep) this.passHost();
    if (!keep || r.hold) this.release(now);
  }

  passHost() {
    const r = this.room, here = this.members();
    if (here.some(x => x.me.n === r.host) || r.gone.some(g => g.n === r.host)) return;
    const next = here[0]?.me || r.gone[0];
    r.host = next?.n || 0;
    if (next) this.tell(this.people({ k: 'host', n: next.n, name: next.name }));
  }

  async webSocketClose(ws, code) {
    try { ws.close(code >= 3000 || code === 1000 ? code : 1000); } catch {}
    const me = ws.deserializeAttachment();
    if (!me || me.out || !await this.load()) return;
    this.dropped(ws, me, code !== 1000);
    await this.save();
  }

  async webSocketError(ws) { await this.webSocketClose(ws, 1006); }

  async alarm() {
    this.alarmAt = 0;
    const r = await this.load(), now = Date.now();
    if (!r) return;
    this.prune();
    if (r.empty && now >= r.empty + EMPTY) { await this.end('expired'); return; }
    if (r.hold && now >= r.hold) this.release(now, true);
    const left = r.gone.filter(g => now >= g.until);
    r.gone = r.gone.filter(g => now < g.until);
    for (const g of left) this.tell(this.people({ k: 'left', n: g.n, name: g.name }));
    if (left.length) this.passHost();
    await this.save();
  }
}
