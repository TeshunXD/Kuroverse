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

test('Anivexa adapter requires explicit configuration and filters playback responses', async () => {
  const { handleAnivexa } = await import('../server/anivexa.mjs');
  const env = {PLAYBACK_BACKEND:'anivexa',ANIVEXA_BASE_URL:'https://backend.example',ANIVEXA_PROVIDERS:'approved',ANIVEXA_MEDIA_HOSTS:'media.example'};
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    if (url.includes('/episodes/')) return Response.json({
      approved:{episodes:{sub:[{id:'watch/approved/42/sub/approved-1',number:1,title:'Fixture'},{id:'watch/unapproved/42/sub/unapproved-1',number:1}]}},
      unapproved:{episodes:{sub:[{id:'watch/unapproved/42/sub/unapproved-1',number:1}]}}
    });
    return Response.json({anilistId:42,episode:1,audio:'sub',streams:[
      {url:'https://media.example/test.mp4',type:'mp4',server:'Fixture'},
      {url:'https://media.example/test.m3u8',type:'hls'},
      {url:'https://unapproved.example/test.mp4',type:'mp4'},
      {url:'https://media.example/protected.m3u8',type:'hls',headers:{Authorization:'test'}},
      {url:'https://media.example/encoded.m3u8',type:'hls',playlist_key:'test'}
    ]});
  };
  assert.equal((await handleAnivexa('/api/watch/42/1',{},fetcher)).status,503);
  assert.equal((await handleAnivexa('/api/watch/42/1',{...env,ANIVEXA_PROVIDERS:''},fetcher)).status,503);
  const eps = await (await handleAnivexa('/api/watch/42',env,fetcher)).json();
  assert.equal(eps.episodes.length,1);
  const res = await handleAnivexa('/api/watch/42/1',env,fetcher);
  assert.equal(res.headers.get('cache-control'),'no-store');
  const data = await res.json();
  assert.deepEqual(data.sources.map(s=>s.format),['mp4','hls']);
  assert.ok(calls.every(url=>url.startsWith('https://backend.example/')));
  assert.ok(calls.every(url=>!url.includes('unapproved')));
});
test('Worker routes explicitly selected Anivexa backend without silent fallback',async()=>{
  const res=await worker.fetch(req('/api/watch/42/1'),{PLAYBACK_BACKEND:'anivexa'});
  assert.equal(res.status,503);
  assert.equal((await res.json()).error,'backend_configuration_invalid');
});
