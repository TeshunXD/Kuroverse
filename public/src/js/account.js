// Accounts: a username and password that carry a sync code (sync.js) from one browser to the next.
//
// The password never leaves the browser. It is turned into two values: one the server checks, and a key that
// opens the sync code, which the server only has encrypted. The recovery code works the same way. Once logged
// in, the server keeps the browser logged in with a cookie that scripts can't read, and has a copy of the code
// that opens with a key made from that cookie. So a browser that loses its localStorage gets everything back
// on the next visit, without asking (begin).
const Account = (() => {
  const KEY = 'kv_account';       // { id, name, at, stale } while logged in, { ended }, { out }, and { no }: see README.md
  const LIST = 'kv_anilist';      // { name, unsent }
  const API = '/api/account';
  const ROUNDS = 600000;          // PBKDF2. Changing this or the salt locks everyone out
  const CHECK = 20 * 3600000;     // ask the server this often, which also renews the cookie

  const problem = kind => Object.assign(new Error(kind), { kind });
  const read = key => { try { const v = JSON.parse(localStorage.getItem(key)); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const write = (key, v) => { try { if (v) localStorage.setItem(key, JSON.stringify(v)); else localStorage.removeItem(key); } catch {} };
  const tell = () => document.dispatchEvent(new CustomEvent('account'));
  const state = () => read(KEY);
  // `no` outlives logging in and out.
  const set = v => { const { no } = state(); write(KEY, { ...(no && { no }), ...v }); tell(); };
  const isOn = () => !!state().id;
  // The server sets this next to the real cookie. It only says that there is one.
  const marked = () => /(?:^|;\s*)kv_in=1/.test(document.cookie);

  const userOk = v => /^[A-Za-z0-9_-]{3,20}$/.test(v);
  const MIN = 8;

  /* ---------- keys ---------- */
  const bytes = s => new TextEncoder().encode(s);
  const b64url = u8 => Sync.toB64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const secret = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
  const aes = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);

  async function expand(raw, info) {
    const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: bytes(info) }, base, 256));
  }
  const pair = async (raw, name) => ({ proof: b64url(await expand(raw, `kuroverse ${name} proof`)), key: await expand(raw, `kuroverse ${name} key`) });

  // Salted with the username, so nothing has to be asked first and the server never has to say whether a name exists.
  async function fromPassword(user, password) {
    const base = await crypto.subtle.importKey('raw', bytes(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
    const salt = bytes(`kuroverse account ${user.toLowerCase()}`);
    return pair(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, 256)), 'password');
  }
  const fromRecovery = code => pair(bytes(code), 'recovery');          // 130 random bits, so it needs no slowing down
  const fromToken = token => expand(bytes(token), 'kuroverse session key'); // also in the root account.js
  const fromCode = code => expand(bytes(code), 'kuroverse account details');

  async function seal(raw, text, what) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(what) }, await aes(raw, 'encrypt'), bytes(text)));
    return Sync.toB64(new Uint8Array([...iv, ...out]));
  }
  async function open(raw, text, what) {
    try {
      const all = Sync.fromB64(text);
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: bytes(what) }, await aes(raw, 'decrypt'), all.subarray(12)));
    } catch { throw problem('damaged'); }
  }
  async function openCode(raw, text, what) {
    const code = Sync.readCode(await open(raw, text, what));
    if (!code) throw problem('damaged');
    return code;
  }

  /* ---------- server ---------- */
  // One request at a time across tabs. Otherwise an answer to the old cookie ("nobody is logged in", which removes
  // it) could arrive just after another tab was given a new one.
  const api = (act, body) => (navigator.locks ? navigator.locks.request(KEY, () => send(act, body)) : send(act, body));
  async function send(act, body) {
    if (navigator.onLine === false) throw problem('offline');
    let res, out = null;
    try {
      res = await fetch(API + (act && '/' + act), {
        method: act ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(20000),
        ...(act && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      });
      out = await res.json();
    } catch { if (!res) throw problem(navigator.onLine === false ? 'offline' : 'down'); }
    if (res.ok && out && !out.error) return out;
    const known = ['wrong', 'taken', 'slow', 'full', 'busy', 'changed', 'no_session', 'unavailable'].includes(out?.error);
    // `answered`: the request was refused, so it certainly changed nothing. A 503 can come after a write.
    throw Object.assign(problem(known ? out.error : 'down'), { answered: known && res.status < 500 });
  }

  function need() { if (!Sync.supported()) throw problem('unsupported'); }

  /* ---------- the linked AniList name ---------- */
  const anilist = () => { const { name } = read(LIST); return /^[A-Za-z0-9_-]{2,40}$/.test(name) ? name : ''; };
  const sealList = async code => (anilist() ? seal(await fromCode(code), JSON.stringify({ anilist: anilist() }), 'details') : null);

  async function setAnilist(name) {
    write(LIST, name || isOn() ? { name, unsent: 1 } : null);
    tell();
    await sendList();
  }
  async function sendList() {
    const code = Sync.code(), { name, unsent } = read(LIST);
    if (!unsent || !isOn() || !code) return;
    try {
      await api('extra', { extra: await sealList(code) });
      if (read(LIST).name === name) write(LIST, name ? { name } : null);
    } catch {}                                                // the next visit tries again
  }
  async function takeList(extra, code) {
    if (read(LIST).unsent || !extra) { if (anilist()) write(LIST, { name: anilist(), unsent: 1 }); return sendList(); }
    try {
      const { anilist: name } = JSON.parse(await open(await fromCode(code), extra, 'details'));
      write(LIST, { name });
      tell();
    } catch {}
  }

  /* ---------- signing up, logging in ---------- */
  // The account exists or is open from here on. If its data can't be reached now, begin() goes on with that.
  async function settle(got, code) {
    set({ id: got.id, name: got.user, at: Date.now() });
    try { await Sync.adopt(code, got.id); setWork(''); }
    catch (err) {
      if (!err.kind) console.error(err);
      setWork('failed', err.kind);
      again();
    }
  }

  async function signup(user, password) {
    need();
    const code = Sync.code() || Sync.newCode(), recovery = Sync.newCode(), token = secret();
    const [pw, rec, session] = [await fromPassword(user, password), await fromRecovery(recovery), await fromToken(token)];
    const got = await api('signup', {
      user, token, login: pw.proof, pw_wrap: await seal(pw.key, code, 'password'), rec: rec.proof, rec_wrap: await seal(rec.key, code, 'recovery'),
      wrap: await seal(session, code, 'session'), extra: await sealList(code)
    });
    if (anilist()) write(LIST, { name: anilist() });
    await settle(got, code);
    return recovery;
  }

  async function login(user, password) {
    need();
    const pw = await fromPassword(user, password), token = secret();
    const got = await api('login', { user, token, login: pw.proof });
    let code;
    try {
      code = await openCode(pw.key, got.pw_wrap, 'password');
      await api('keep', { wrap: await seal(await fromToken(token), code, 'session') });
    } catch (err) { api('logout', {}).catch(() => {}); throw err; }
    await settle(got, code);
    await takeList(got.extra, code);
  }

  // A new password by way of the current one or the recovery code. Every other browser is logged out, which
  // takes a new sync code too, so a new recovery code comes with it.
  async function replace(act, proof, user, password, code) {
    const pw = await fromPassword(user, password), recovery = Sync.newCode(), rec = await fromRecovery(recovery);
    const got = await Sync.move(code, async (next, old, version) => {
      const token = secret();
      return api(act, {
        ...proof, token, old, version, login: pw.proof, pw_wrap: await seal(pw.key, next, 'password'), rec: rec.proof, rec_wrap: await seal(rec.key, next, 'recovery'),
        wrap: await seal(await fromToken(token), next, 'session'), extra: await sealList(next)
      });
    });
    await settle(got, got.code);
    return recovery;
  }

  async function change(now, password) {
    need();
    const { name } = state(), proof = (await fromPassword(name, now)).proof;
    await Sync.run();
    if (!Sync.code()) throw problem('no_session');
    return replace('change', { now: proof }, name, password || now, Sync.code());
  }

  async function recover(user, text, password) {
    need();
    const typed = Sync.readCode(text);
    if (!typed) throw problem('code');
    const rec = await fromRecovery(typed), got = await api('recover', { user, code: rec.proof });
    const code = await openCode(rec.key, got.rec_wrap, 'recovery');
    await takeList(got.extra, code);
    return replace('reset', { user, code: rec.proof }, user, password, code);
  }

  /* ---------- logging out ---------- */
  async function logout(remove) {
    if (remove) {
      await Sync.wipe();
      ['kv_trackcache', 'kv_reccache', 'kv_offline'].forEach(k => write(k, null));
    } else if (Sync.isOn()) await Sync.stop();
    write(LIST, null);
    clearTimeout(timer);
    setWork('');
    // Without a connection the cookie can't be removed yet. `out` keeps it from logging this browser in again.
    set({ out: Date.now() });
    await finishLogout();
  }
  async function finishLogout() {
    document.cookie = 'kv_in=; Path=/; Max-Age=0; Secure; SameSite=Lax';
    try { await api('logout', {}); if (state().out) set({}); } catch {}
  }

  async function erase(password) {
    const { name } = state(), code = Sync.code();
    if (!code) throw problem('no_session');
    await api('delete', { now: (await fromPassword(name, password)).proof, old: await Sync.credential(code) });
    set({});
    write(LIST, null);
    Sync.forget();
  }

  // Logged out from elsewhere, or the account is gone. Shows and history stay.
  function ended() { write(LIST, null); set({ ended: Date.now() }); }

  /* ---------- on a visit ---------- */
  // Being restored: 'busy', or 'failed' while it keeps trying. '' otherwise.
  let work = '', why = '', timer = 0, tries = 0;
  function setWork(v, kind = '') { if (!v) tries = 0; if (work !== v || why !== kind) { work = v; why = kind; tell(); } }

  // Ask who is logged in here. Null when nobody is.
  async function whoami() {
    const got = await api('');
    if (!got.user || !got.wrap) return null;
    const code = await openCode(Sync.fromB64(got.key), got.wrap, 'session');
    return { ...got, code };
  }

  async function visit() {
    const got = await whoami();
    if (!got) {
      // Either logged out from elsewhere, and then the sync code has stopped working too, or only the cookie is gone.
      if (Sync.isOn()) await Sync.run();
      if (isOn() && Sync.isOn()) set({ ...state(), at: Date.now(), stale: 1 });
      else if (isOn()) ended();
      return;
    }
    set({ id: got.id, name: got.user, at: Date.now() });
    await Sync.adopt(got.code, got.id);
    await takeList(got.extra, got.code);
  }

  function again() {
    clearTimeout(timer);
    timer = setTimeout(retry, Math.min(5 * 60000, 5000 * 2 ** tries++));
  }

  let running = null;
  function retry() {
    clearTimeout(timer);
    return running || (running = (async () => {
      setWork('busy', why);
      try { await visit(); setWork(''); }
      catch (err) {
        if (!err.kind) console.error(err);
        setWork('failed', err.kind || 'down');
        again();
      }
      running = null;
    })());
  }

  // On opening the site. Returns a promise when this browser is logged in but its data isn't here.
  function begin() {
    const s = state();
    if (s.out) { finishLogout(); return null; }
    if (!isOn() && !marked()) return null;
    if (!Sync.supported()) return null;
    if (!Sync.isOn()) return retry();
    if (!isOn() || !(Date.now() - s.at < CHECK) || read(LIST).unsent) setTimeout(() => visit().catch(err => { if (!err.kind) console.error(err); }), 3000);
    return null;
  }

  // For sync.js, when the server has no data for the code: null without an account, 'out' when this browser was
  // logged out, or where the data is now. Throws when that can't be found out.
  async function moved() {
    if (!isOn() && !marked()) return null;
    const got = await whoami();
    if (got) return got;
    if (!isOn()) return null;
    ended();
    return 'out';
  }

  let available = null;
  // Whether the server has accounts at all.
  async function check() {
    try { await api(''); available = true; }
    catch (err) { if (err.kind === 'unavailable') available = false; }
    return available;
  }

  addEventListener('online', () => { if (work === 'failed') retry(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && work === 'failed') retry(); });
  addEventListener('storage', e => { if (e.key === KEY || e.key === LIST || e.key === null) tell(); });

  return {
    signup, login, change, recover, logout, erase, begin, retry, moved, check, isOn, userOk, MIN, anilist, setAnilist, pretty: c => Sync.pretty(c),
    name: () => state().name || '',
    status: () => ({ on: isOn(), stale: !!state().stale, ended: !!state().ended, work, why, available }),
    // Asking people with shows and no account to make one.
    asked: () => !!state().no,
    setAsked: v => { const { no, ...rest } = state(); write(KEY, v ? { ...rest, no: 1 } : rest); tell(); }
  };
})();
