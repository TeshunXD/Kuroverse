import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';
const req = (path, method = 'GET') => new Request('https://example.test' + path, {method});
test('health endpoint reports worker status without contacting external services', async () => {
  const response = await worker.fetch(req('/api/health'), {ASSETS: {}});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {status:'ok',service:'kuroverse',assets:true});
});
test('unknown API paths and unsupported methods return errors', async () => {
  assert.equal((await worker.fetch(req('/api/unknown'), {})).status, 404);
  assert.equal((await worker.fetch(req('/api/health','POST'), {})).status, 405);
  assert.equal((await worker.fetch(req('/api/health','OPTIONS'), {})).status, 204);
});
test('static requests retain their original URL and use the asset binding', async () => {
  const request = req('/src/js/app.js');
  const response = await worker.fetch(request, {ASSETS:{fetch: r => {assert.equal(r,request);return new Response('script');}}});
  assert.equal(await response.text(), 'script');
  assert.equal((await worker.fetch(req('/'), {})).status, 503);
});

test('independent v1 catalog exposes real public-domain title and episode metadata', async () => {
  const catalog = await (await worker.fetch(req('/api/v1/catalog'), {})).json();
  assert.equal(catalog.version,1);
  assert.equal(catalog.titles[0].id,'namakura-gatana-1917');
  assert.equal(catalog.titles[0].episodeCount,1);
  const episodes = await (await worker.fetch(req('/api/v1/episodes/namakura-gatana-1917'), {})).json();
  assert.equal(episodes.episodes[0].number,1);
  assert.equal('sources' in episodes.episodes[0],false);
});
test('v1 playback returns a direct media URL with explicit rights and format', async () => {
  const res = await worker.fetch(req('/api/v1/playback/namakura-gatana-1917/1'), {});
  assert.equal(res.status,200);
  const data = await res.json();
  assert.equal(data.sources[0].format,'webm');
  assert.equal(data.sources[0].rights,'public-domain');
  assert.equal(new URL(data.sources[0].url).hostname,'upload.wikimedia.org');
  assert.equal((await worker.fetch(req('/api/v1/playback/namakura-gatana-1917/2'), {})).status,404);
  assert.equal((await worker.fetch(req('/api/v1/playback/missing/1'), {})).status,404);
  assert.equal((await worker.fetch(req('/api/v1/episodes/namakura-gatana-1917/1'), {})).status,404);
});
