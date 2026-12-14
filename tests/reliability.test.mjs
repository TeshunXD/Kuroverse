import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = name => readFileSync(new URL('../public/src/js/' + name, import.meta.url), 'utf8');
function load(name, globals = {}) {
  const context = vm.createContext({ console, setTimeout, clearTimeout, AbortController, URLSearchParams, ...globals });
  vm.runInContext(read(name), context);
  return code => vm.runInContext(code, context);
}
function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,String(v)), removeItem: k => values.delete(k) };
}
test('all browser scripts parse', () => {
  for (const name of ['api.js','store.js','router.js','components.js','subs.js','player.js','pages.js','app.js']) {
    assert.doesNotThrow(() => new vm.Script(read(name), { filename: name }));
  }
});
test('malformed route escapes do not throw', () => {
  const run = load('router.js');
  assert.equal(run("match(['','anime',':id'], ['', 'anime', '%ZZ'])"), null);
  assert.equal(run("match(['','anime',':id'], ['', 'anime', '21']).id"), '21');
});
test('unexpected storage shapes are repaired in memory', () => {
  const run = load('store.js', { localStorage: storage({kv_watchlist:'{}',kv_searches:'[1,"test"]',kv_progress:'{"abc":null,"21":{"ep":1,"eps":{"1":null}}}',kv_player:'{"volume":99,"preferred":{"sub":42}}'}), sessionStorage: storage() });
  assert.equal(run('Store.watchlist.length'), 0);
  assert.equal(run('Store.searches.join(",")'), 'test');
  assert.equal(run('Object.keys(Store.progress).join(",")'), '21');
  assert.equal(run('Object.keys(Store.progress[21].eps).length'), 0);
  assert.equal(run('Store.prefs.volume'), 1);
  assert.equal(run('Store.prefs.preferred.sub'), '');
});
test('cache ignores malformed entries and deduplicates concurrent requests', async () => {
  const run = load('store.js', { localStorage: storage(), sessionStorage: storage({'kvc:x':'{"t":9999999999999}'}) });
  const result = await run("(async () => { let calls = 0; const fn = async () => { calls++; return 7; }; const [a,b] = await Promise.all([Store.cached('x',fn),Store.cached('x',fn)]); return JSON.stringify([a,b,calls]); })()");
  assert.equal(result, '[7,7,1]');
});
test('catalog validates response and handles missing titles', async () => {
  const run = load('api.js', { fetch: async () => ({ok:true,json:async()=>({data:[]})}) });
  await assert.rejects(run("AL.query('query { test }')"), /no catalog data/);
  assert.equal(run('getTitle({})'), 'Unknown');
});
test('catalog returns empty arrays for missing home sections', async () => {
  const run = load('api.js', { fetch: async () => ({ok:true,json:async()=>({data:{}})}) });
  const home = await run('AL.home()');
  assert.equal(home.trending.length, 0);
  assert.equal(home.recent.length, 0);
});
