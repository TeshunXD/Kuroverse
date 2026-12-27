// Notifications for new episodes. The server (push.js in the project's root) sends them; sw.js shows them.
// This turns them on and off, and keeps what the server has for this browser up to date: the list of shows,
// and when their coming episodes air. The server can't ask AniList for those.
const Push = (() => {
  const KEY = 'kv_push';        // { on, planned, sub, key, ids, times, at, lost, drop, asked }, see README.md
  const AIR = 'kv_airtimes';    // a cache: { t, asked: [ids], list: [[id, episode, air time]] }
  const API = '/api/push';
  const MAX_IDS = 500;          // also in the root push.js
  const MAX_TIMES = 600;        // the same
  const MAX_ASK = 200;          // shows to ask AniList about, the ones airing first
  const REFRESH = 3 * 3600000;  // ask again on visits after this long
  const GAP = 20000;            // between two requests to AniList, however fast shows are added
  const LONG = 28 * 86400000;   // away for so long that episodes may have gone unannounced
  const AGAIN = 7 * 86400000;   // report in at least this often, so the server knows this browser is still there
  const SETTLE = 5000;          // wait this long after a change for more of them

  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

  const state = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  function set(change) {
    try { localStorage.setItem(KEY, JSON.stringify({ ...state(), ...change })); } catch {}
    document.dispatchEvent(new CustomEvent('push'));
  }

  // 'on', 'off', 'denied', 'install' (add to the Home Screen first), 'old' (iOS before 16.4) or 'unsupported'.
  function status() {
    if (!supported) return ios ? (installed ? 'old' : 'install') : 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return state().on ? 'on' : 'off';
  }

  const problem = kind => Object.assign(new Error(kind), { kind });

  let info = null;   // { key } from the server
  async function api(method, body, path = '', keepalive = false) {
    if (navigator.onLine === false) throw problem('offline');
    let res, out = null;
    try {
      res = await fetch(API + path, {
        method, keepalive, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(20000),
        ...(body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
      });
      out = await res.json();
    } catch { if (!res) throw problem(navigator.onLine === false ? 'offline' : 'down'); }
    if (res.ok && (out?.key || out?.ok)) { if (out.key) info = out; return out; }
    throw problem(['full', 'busy', 'gone', 'refused'].includes(out?.error) ? out.error : 'down');
  }

  // Whether the server can do this at the moment. Asked before offering it, and kept, because the browser's
  // question has to come straight after a click.
  const available = async () => { if (!info) try { await api('GET'); } catch {} return !!info; };

  /* ---------- this browser's subscription ---------- */
  const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const sameKey = (sub, key) => {
    const has = sub.options?.applicationServerKey, want = bytes(key);
    return !has || (has.byteLength === want.length && new Uint8Array(has).every((b, i) => b === want[i]));
  };

  // The service worker, once the version that can show notifications is running.
  async function registration() {
    const late = new Promise((_, no) => setTimeout(no, 15000, problem('down')));
    const reg = await Promise.race([navigator.serviceWorker.ready, late]);
    await reg.update().catch(() => {});
    const next = reg.installing || reg.waiting;
    if (next) await Promise.race([late, new Promise(done => { const look = () => { if (next.state === 'activated' || next.state === 'redundant') done(); }; next.addEventListener('statechange', look); look(); })]);
    return reg;
  }

  async function subscribe(key) {
    const reg = await registration();
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, key)) { await sub.unsubscribe(); sub = null; }
    try { return sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }); }
    catch (err) { throw problem(err.name === 'NotAllowedError' ? 'denied' : 'service'); }
  }

  const current = async () => (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) || null;

  const shows = () => Track.announceable(!!state().planned).slice(0, MAX_IDS);
  const ids = () => shows().sort((a, b) => a - b);

  /* ---------- air times ---------- */
  let kept = null;              // for when it can't be stored
  const air = () => { try { return JSON.parse(localStorage.getItem(AIR)) || kept || {}; } catch { return kept || {}; } };
  const toAsk = () => shows().filter(id => Track.known(id)?.status !== 'FINISHED').slice(0, MAX_ASK);
  const missing = () => { const { asked = [] } = air(); return toAsk().some(id => !asked.includes(id)); };
  const outdated = () => { const age = Date.now() - air().t; return !(age >= 0 && age < REFRESH) || missing(); };
  let waitUntil = 0, trouble = false;

  // Ask AniList, if there is a need. Without an answer the times from before stay.
  async function refresh() {
    if (!outdated() || Date.now() < waitUntil) return;
    waitUntil = Date.now() + GAP;
    try {
      const asked = toAsk(), list = await AL.airTimes(asked, { signal: AbortSignal.timeout(12000) });
      const now = Date.now() / 1000, has = new Set(list.map(([id, ep]) => `${id} ${ep}`));
      // Just aired, so not among what is to come. The server knows most of these, but not one that was moved forward.
      for (const id of shows()) {
        const m = Track.known(id);
        for (const a of m && !m.isAdult ? [m.lastAired, m.nextAiringEpisode] : []) {
          if (a && a.airingAt <= now && a.airingAt > now - 2 * 86400 && !has.has(`${id} ${a.episode}`)) { has.add(`${id} ${a.episode}`); list.push([id, a.episode, a.airingAt]); }
        }
      }
      kept = { t: Date.now(), asked, list: list.sort((a, b) => a[2] - b[2]).slice(0, MAX_TIMES) };
      trouble = false;
      try { localStorage.setItem(AIR, JSON.stringify(kept)); } catch { try { localStorage.removeItem(AIR); } catch {} }
    } catch {
      waitUntil = Date.now() + 5 * 60000;
      trouble = true;
      document.dispatchEvent(new CustomEvent('push'));
    }
  }

  // Whether the server lacks something. Leaving the page is no time to ask AniList.
  let away = 0;                 // weeks since the visit before this one, when that is long ago
  let refused = 0;              // when the server last didn't keep the times
  function behind(leaving) {
    const st = state();
    return st.ids !== ids().join() || !(Date.now() - st.at < AGAIN)
      || (st.times !== air().t && Date.now() - refused > 10 * 60000)
      || (!leaving && outdated() && Date.now() >= waitUntil);
  }

  // The times the server has are more than a day old, or there are none, and getting new ones failed.
  const stale = () => (trouble || !!refused) && !(Date.now() - state().times < 86400000);

  // One at a time, across every tab of this browser.
  let line = Promise.resolve();
  function alone(fn) {
    const p = line.then(() => (navigator.locks ? navigator.locks.request(KEY, fn) : fn()));
    line = p.catch(() => {});
    return p;
  }

  /* ---------- what the service worker needs ---------- */
  function saved(run) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('kuroverse', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const t = open.result.transaction('kv', 'readwrite');
        run(t.objectStore('kv'));
        t.oncomplete = () => { open.result.close(); resolve(); };
        t.onerror = t.onabort = () => { open.result.close(); reject(t.error); };
      };
    });
  }

  let left = '';
  async function leave() {
    const { on, sub, key } = state();
    if (!on || !sub) return;
    const list = ids();
    const value = { sub, key, ids: list, info: Object.fromEntries(list.map(id => { const m = Track.known(id); return [id, [Store.highestSeen(id), m ? getTitle(m).slice(0, 90) : '']]; })) };
    const text = JSON.stringify(value);
    if (text === left) return;
    try { await saved(s => s.put(value, 'push')); left = text; } catch {}
  }

  /* ---------- keeping the server up to date ---------- */
  async function upload(sub, leaving) {
    if (!leaving) await refresh();
    const before = state(), json = sub.toJSON(), list = ids(), { t, list: times } = air();
    const old = before.sub && before.sub.endpoint !== json.endpoint ? before.sub : undefined;
    const got = await api('PUT', { sub: json, ids: list, old, times }, '', leaving);
    refused = times && !got.times ? Date.now() : 0;
    if (before.at && Date.now() - before.at > LONG) away = Math.round((Date.now() - before.at) / 604800000);
    set({ on: true, sub: json, key: got.key, ids: list.join(), times: got.times ? t : before.times, at: Date.now(), lost: undefined, drop: before.drop?.endpoint === json.endpoint ? undefined : before.drop });
    return got;
  }

  // Delete the server's copy after notifications ended here. Kept for later if it can't be reached.
  async function flush() {
    const { drop } = state();
    if (!drop) return true;
    try { await api('DELETE', { sub: drop }); } catch { return false; }
    set({ drop: undefined });
    return true;
  }

  async function end(change = {}) {
    const old = await current().catch(() => null);
    set({ on: undefined, sub: undefined, key: undefined, ids: undefined, times: undefined, at: undefined, drop: old?.toJSON() || state().sub || state().drop, ...change });
    left = '';
    refused = away = 0;
    try { localStorage.removeItem(AIR); } catch {}
    kept = null;
    await old?.unsubscribe().catch(() => {});
    await saved(s => { s.delete('push'); s.delete('shown'); }).catch(() => {});
    return flush();
  }

  // Compare what the server has with how things are, and put it right. Never throws.
  let failed = 0, again = 0;
  function tend(leaving) {
    if (!supported) return;
    const st = state();
    if (!st.on) { if (st.drop) alone(flush); return; }
    if (!leaving && missing()) { clearTimeout(again); again = setTimeout(() => tend(document.hidden), Math.max(GAP, waitUntil - Date.now()) + 1000); }
    if (Notification.permission === 'granted' && checked && !behind(leaving)) { leave(); return; }
    alone(async () => {
      if (!state().on) return;
      // Taken away in the browser's settings, or by the browser itself.
      if (Notification.permission !== 'granted') { await end({ lost: 'permission' }); return; }
      try {
        let sub = await current();
        const now = state();
        if (sub && sub.endpoint === now.sub?.endpoint && !behind(leaving)) { checked = true; await leave(); return; }
        if (!sub) { if (!info) await api('GET'); sub = await subscribe(info.key); }
        const { key } = await upload(sub, leaving);
        // The server's key pair was replaced, so it can no longer send to this subscription.
        if (!sameKey(sub, key)) await upload(await subscribe(key));
        checked = true;
        failed = 0;
        await leave();
      } catch (err) {
        if (!err.kind) console.error(err);
        failed = Date.now();
      }
    });
  }
  let checked = false;  // the browser's subscription was compared since this page loaded

  let timer = 0;
  function changed() {
    if (!state().on) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = 0; if (Date.now() - failed > 60000) tend(); }, SETTLE);
  }
  document.addEventListener('shows', changed);
  document.addEventListener('saved', () => { if (!timer) changed(); });
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    timer = 0;
    tend(document.hidden);
  });
  addEventListener('online', () => { waitUntil = Math.min(waitUntil, Date.now() + GAP); tend(); });
  addEventListener('load', () => setTimeout(() => tend(), 3000));
  addEventListener('storage', e => { if (e.key === KEY || e.key === null) document.dispatchEvent(new CustomEvent('push')); });

  /* ---------- messages from the service worker ---------- */
  navigator.serviceWorker?.addEventListener('message', e => {
    const m = e.data;
    if (m?.kv !== 'push') return;
    if (m.do === 'free') e.ports[0]?.postMessage(Player.isOpen() ? 'busy' : 'free');
    if (m.do === 'open' && /^#\//.test(m.hash)) { closeSheets(); router.go(m.hash.slice(1)); }
    if (m.do === 'news') { e.ports[0]?.postMessage(true); if (m.text) toast(m.text); }
  });

  /* ---------- turning it on and off ---------- */
  // Call straight from a click, or the browser won't ask.
  async function start() {
    const answer = await Notification.requestPermission();
    document.dispatchEvent(new CustomEvent('push'));
    if (answer !== 'granted') throw problem(answer === 'denied' ? 'denied' : 'unanswered');
    return alone(async () => {
      const { key } = info || await api('GET');
      const sub = await subscribe(key);
      try { await upload(sub); }
      catch (err) { if (!state().on) await sub.unsubscribe().catch(() => {}); throw err; }
      checked = true;
      await leave();
    });
  }

  // True when the server has forgotten this browser, false when that has to wait for a connection.
  const stop = () => alone(() => end({ lost: undefined }));

  async function test() {
    if (Notification.permission !== 'granted') throw problem('denied');
    try { await api('POST', { sub: state().sub }, '/test'); }
    catch (err) {
      if (err.kind !== 'gone') throw err;
      // The server no longer has it, or the push service ended it. Set it up again, then try once more.
      await alone(async () => { await (await current())?.unsubscribe(); await upload(await subscribe((await api('GET')).key)); await leave(); });
      await api('POST', { sub: state().sub }, '/test');
    }
  }

  function setPlanned(on) { set({ planned: on || undefined }); tend(); }

  /* ---------- the question on Home ---------- */
  // Once ever, to someone who is watching a show that is still airing and can turn this on right here.
  let asking = false;
  async function mayAsk() {
    if (asking) return !state().on && Notification.permission === 'default';
    if (!supported || state().asked || state().on || Notification.permission !== 'default') return false;
    if (!Track.announceable().some(id => Track.known(id)?.nextAiringEpisode) || !await available()) return false;
    if (state().asked) return false;
    set({ asked: 1 });
    return asking = true;
  }

  return { status, start, stop, test, setPlanned, available, mayAsk, dismiss: () => { asking = false; }, count: () => ids().length, stale, away: () => away, state };
})();
