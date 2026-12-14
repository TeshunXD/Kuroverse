import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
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
