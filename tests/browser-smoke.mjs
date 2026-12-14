// Real browser smoke test. No external streams or catalog services are contacted.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';

const root = resolve('public');
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
const server = createServer(async (req,res) => {
  try {
    const pathname = new URL(req.url,'http://localhost').pathname;
    const filename = resolve(root,'.'+(pathname === '/' ? '/index.html' : pathname));
    if (!filename.startsWith(root+'/')) {res.writeHead(403).end();return;}
    const bytes = await readFile(filename);
    res.writeHead(200,{'Content-Type':types[extname(filename)] || 'application/octet-stream'}).end(bytes);
  } catch {res.writeHead(404).end();}
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
const media = {id:42,title:{english:'Fixture Anime',romaji:'Fixture Anime',native:'Fixture Anime'},description:'A synthetic test entry.',genres:['Adventure'],format:'TV',status:'FINISHED',episodes:2,averageScore:80,seasonYear:2025,season:'WINTER',duration:24,coverImage:{color:'#444'},studios:{nodes:[]},characters:{nodes:[]},relations:{edges:[]},recommendations:{nodes:[]}};
const list = {media:[media],pageInfo:{hasNextPage:false,total:1}};
const browser = await chromium.launch({headless:true});
try {
  for (const viewport of [{width:1280,height:800},{width:390,height:844}]) {
    const context = await browser.newContext({viewport, reducedMotion:'reduce', isMobile:viewport.width<500, hasTouch:viewport.width<500});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if(url.origin === 'https://graphql.anilist.co') {
        const headers = {'access-control-allow-origin':'*','access-control-allow-headers':'content-type','access-control-allow-methods':'POST,OPTIONS'};
        if(route.request().method()==='OPTIONS') return route.fulfill({status:204,headers});
        const query = route.request().postDataJSON()?.query || '';
        let data = {Page:list};
        if(query.includes('trending: Page')) data = {trending:list,season:list,next:list,popular:list,top:list,recent:{airingSchedules:[]}};
        else if(query.includes('Media(id: $id')) data = {Media:media};
        else if(query.includes('list: Page')) data = {list,rec:null};
        return route.fulfill({json:{data},headers});
      }
      if(url.origin === origin && url.pathname.startsWith('/api/watch/')) {
        const isList = url.pathname.split('/').length === 4;
        return route.fulfill({json:isList ? {episodes:[{number:1,title:'First'},{number:2,title:'Second'}]} : {}});
      }
      if(url.origin === origin) return route.continue();
      if(url.hostname==='cdn.jsdelivr.net') return route.fulfill({contentType:'text/javascript',body:''});
      return route.abort();
    });
    await page.goto(origin+'/#/');
    await page.locator('.hero-title').filter({hasText:'Fixture Anime'}).waitFor();
    await page.locator('.top-search').click();
    await page.locator('#palInput').fill('Fixture');
    await page.locator('#palList .pal-media').click();
    await page.locator('.d-title').filter({hasText:'Fixture Anime'}).waitFor();
    const watchlist = page.locator('#dActions [data-wl="42"]');
    await watchlist.click();
    assert.equal(await watchlist.getAttribute('aria-pressed'),'true');
    await page.reload();
    await page.locator('#dActions [data-wl="42"][aria-pressed="true"]').waitFor();
    await page.locator('.tabs a').filter({hasText:'Episodes'}).click();
    await page.locator('#eps [data-ep="1"]').waitFor();
    await page.locator('#eps [data-ep="1"]').click();
    await page.locator('#playerOverlay.open .kp-status.is-error').waitFor();
    assert.match(await page.locator('[data-ref="statusTitle"]').innerText(),/No servers/);
    await page.locator('#playerOverlay [data-act="close"]').click();
    await page.locator('#playerOverlay:not(.open)').waitFor({state:'attached'});
    assert.deepEqual(errors,[], 'browser runtime errors');
    console.log('Browser smoke passed:',viewport.width+'x'+viewport.height);
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
