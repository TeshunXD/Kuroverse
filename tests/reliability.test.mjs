import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = name => readFileSync(new URL('../public/src/js/' + name, import.meta.url), 'utf8');
function graph(globals = {}) {
  const context = vm.createContext({ console, setTimeout, clearTimeout, AbortController, URLSearchParams, ...globals });
  const modules = new Map();
  function get(name) {
    if (!modules.has(name)) modules.set(name, new vm.SourceTextModule(read(name), {context, identifier:name}));
    return modules.get(name);
  }
  const link = spec => get(spec.split('/').pop());
  async function load(name) {
    const mod = get(name);
    if (mod.status === 'unlinked') await mod.link(link);
    if (mod.status === 'linked') await mod.evaluate();
    Object.assign(context, mod.namespace);
    return code => vm.runInContext(code, context);
  }
  return { get, link, load };
}
async function load(name, globals) {
  const g = graph(globals);
  const run = await g.load(name);
  if (name === 'api.js') await g.load('anime-utils.js');
  return run;
}
function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,String(v)), removeItem: k => values.delete(k) };
}
test('all browser modules parse and dependency graph links', async () => {
  const g = graph();
  for (const name of ['api.js','provider.js','anime-utils.js','store.js','router.js','components.js','subs.js','player.js','pages.js','app.js']) assert.doesNotThrow(() => g.get(name));
  await g.get('app.js').link(g.link);
});
test('malformed route escapes do not throw', async () => {
  const run = await load('router.js');
  assert.equal(run("match(['','anime',':id'], ['', 'anime', '%ZZ'])"), null);
  assert.equal(run("match(['','anime',':id'], ['', 'anime', '21']).id"), '21');
});
test('unexpected storage shapes are repaired in memory', async () => {
  const run = await load('store.js', { localStorage: storage({kv_watchlist:'{}',kv_searches:'[1,"test"]',kv_progress:'{"abc":null,"21":{"ep":1,"eps":{"1":null}}}',kv_player:'{"volume":99,"preferred":{"sub":42}}'}), sessionStorage: storage() });
  assert.equal(run('Store.watchlist.length'), 0);
  assert.equal(run('Store.searches.join(",")'), 'test');
  assert.equal(run('Object.keys(Store.progress).join(",")'), '21');
  assert.equal(run('Object.keys(Store.progress[21].eps).length'), 0);
  assert.equal(run('Store.prefs.volume'), 1);
  assert.equal(run('Store.prefs.preferred.sub'), '');
});
test('cache ignores malformed entries and deduplicates concurrent requests', async () => {
  const run = await load('store.js', { localStorage: storage(), sessionStorage: storage({'kvc:x':'{"t":9999999999999}'}) });
  const result = await run("(async () => { let calls = 0; const fn = async () => { calls++; return 7; }; const [a,b] = await Promise.all([Store.cached('x',fn),Store.cached('x',fn)]); return JSON.stringify([a,b,calls]); })()");
  assert.equal(result, '[7,7,1]');
});
test('catalog validates response and handles missing titles', async () => {
  const run = await load('api.js', { fetch: async () => ({ok:true,json:async()=>({data:[]})}) });
  await assert.rejects(run("AL.query('query { test }')"), /no catalog data/);
  assert.equal(run('getTitle({})'), 'Unknown');
});
test('catalog returns empty arrays for missing home sections', async () => {
  const run = await load('api.js', { fetch: async () => ({ok:true,json:async()=>({data:{}})}) });
  const home = await run('AL.home()');
  assert.equal(home.trending.length, 0);
  assert.equal(home.recent.length, 0);
});

test('page modules expose all route controllers without evaluating the DOM', async () => {
  const g = graph();
  const m = g.get('pages.js');
  await m.link(g.link);
  // Export names are available after linking; evaluation requires a DOM.
  for (const name of ['renderHome','renderDiscover','renderBrowse','renderGenres','renderSchedule','renderLibrary','renderDetail','renderNotFound']) {
    assert.ok(Reflect.ownKeys(m.namespace).includes(name));
  }
});

test('player view and clock formatting work independently of browser playback', async () => {
  const g = graph();
  const view = await g.load('player-view.js');
  assert.ok(view("playerMarkup().includes('data-ref=\"epList\"')"));
  const util = await g.load('player-utils.js');
  assert.equal(util('fmt(3661)'), '1:01:01');
  assert.equal(util('fmt(65)'), '1:05');
  assert.equal(util('fmt(NaN)'), '0:00');
});

test('player resume and seek enforce finite media boundaries', async () => {
  const run = await load('player-utils.js');
  assert.equal(run('resumeTime({t:120,d:1200})'), 120);
  assert.equal(run('resumeTime({t:5,d:1200})'), 0);
  assert.equal(run('resumeTime({t:1190,d:1200})'), 0);
  assert.equal(run('seekTarget(99,20)'), 19.75);
  assert.equal(run('seekTarget(NaN,20)'), null);
  assert.equal(run('seekTarget(1,0)'), null);
  assert.equal(run('clampVolume(2)'), 1);
});
test('episode list tolerates unsorted data and blocks unaired episodes', async () => {
  const run = await load('player-utils.js');
  assert.equal(run('episodeListFor(null,[{number:3},{number:1}],1).length'), 3);
  assert.equal(run('episodeListFor({episodes:999999999},[],1).length'), 1);
  assert.equal(run("episodeListFor({status:'NOT_YET_RELEASED',episodes:3},[],1).every(e=>e.upcoming)"), true);
  assert.equal(run('adjacentEpisode(episodeListFor({episodes:3,nextAiringEpisode:{episode:3}},[],2),2,1)'), null);
});
test('watch progress rejects nonfinite values and clamps overshoot', async () => {
  const run = await load('store.js',{localStorage:storage(),sessionStorage:storage()});
  run('Store.saveProgress(1,1,Infinity,10)');
  assert.equal(run('Store.epProgress(1,1)'), null);
  run('Store.saveProgress(1,1,40,10)');
  assert.equal(run('Store.epProgress(1,1).t'),10);
});

test('cache bounds memory, respects TTL and ignores future entries', async () => {
  const run = await load('cache.js');
  const result = await run(`(async () => {
    let clock = 100, calls = 0;
    const cache = createCache({limit:2, now:()=>clock});
    await cache.get('a',()=>++calls,10);
    await cache.get('a',()=>++calls,10);
    clock = 111;
    await cache.get('a',()=>++calls,10);
    await cache.get('b',()=>++calls,10);
    await cache.get('c',()=>++calls,10);
    return JSON.stringify([cache.size,calls]);
  })()`);
  assert.equal(result,'[2,4]');
});
test('failed cache loads can be retried and null results are not saved', async () => {
  const run = await load('cache.js');
  const result = await run(`(async () => {
    const cache = createCache();
    try { await cache.get('a',()=>{throw Error('offline')},10); } catch {}
    await cache.get('a',()=>null,10);
    return await cache.get('a',()=>42,10);
  })()`);
  assert.equal(result,42);
});
