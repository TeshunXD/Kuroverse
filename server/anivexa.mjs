// Optional Anivexa API client for explicitly approved content providers.
// Never forwards credentials, rewrites media, or acts as an open proxy.
const split = value => [...new Set(String(value || '').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean))];
function configuration(env) {
  if (env?.PLAYBACK_BACKEND !== 'anivexa') return null;
  const providers = split(env.ANIVEXA_PROVIDERS);
  const hosts = split(env.ANIVEXA_MEDIA_HOSTS);
  let base;
  try { base = new URL(env.ANIVEXA_BASE_URL); } catch {}
  if (!base || base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash ||
      !providers.length || providers.length > 8 || providers.some(p=>!/^[a-z0-9-]{1,40}$/.test(p)) ||
      !hosts.length || hosts.some(h=>!/^[a-z0-9.-]+$/.test(h))) throw Error('Invalid Anivexa configuration');
  return {base,providers,hosts};
}
function approvedURL(value, hosts) {
  try {
    const u = new URL(value);
    return u.protocol==='https:' && !u.username && !u.password && !u.port && hosts.includes(u.hostname) ? u.href : null;
  } catch { return null; }
}
async function upstream(config,path,fetcher) {
  const res = await fetcher(new URL(path,config.base).href,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(9000)});
  if (!res.ok) throw Error('Upstream '+res.status);
  return res.json();
}
function episodesFor(data, provider, id) {
  const group = data?.[provider]?.episodes;
  return ['sub','dub'].flatMap(audio=>(Array.isArray(group?.[audio])?group[audio]:[]).flatMap(e=>{
    const number = Number(e?.number);
    const path = String(e?.id || '').replace(/^\//,'');
    const prefix = 'watch/'+provider+'/'+id+'/'+audio+'/'+provider+'-';
    const suffix = path.slice(prefix.length);
    if (!Number.isSafeInteger(number) || number<=0 || number>10000 || !path.startsWith(prefix) || !/^[a-zA-Z0-9_.-]{1,150}$/.test(suffix) || suffix==='.' || suffix==='..') return [];
    return [{number,audio,path,title:typeof e.title==='string'?e.title.slice(0,300):'',filler:!!e.filler,provider}];
  }));
}
function normalizeStreams(data, ep, hosts) {
  if (Number(data?.episode)!==ep.number || data.audio!==ep.audio || !Array.isArray(data.streams)) return [];
  return data.streams.slice(0,30).flatMap((s,i)=>{
    if (!s || s.isActive===false || s.key || s.playlist_key || s.drm || (s.headers && Object.keys(s.headers).length)) return [];
    const format = String(s.type || '').toLowerCase();
    if (!['hls','mp4','webm'].includes(format)) return [];
    const url = approvedURL(s.url,hosts);
    if (!url) return [];
    const subtitles = (Array.isArray(s.subtitles)?s.subtitles:[]).slice(0,20).flatMap(t=>{
      const url=approvedURL(t?.url,hosts);
      return url?[{url,label:String(t.label||t.srclang||'Subtitle').slice(0,80),lang:String(t.srclang||'').slice(0,20),default:!!t.default}]:[];
    });
    return [{id:ep.provider+'-'+ep.audio+'-'+i,provider:ep.provider,label:ep.provider+' · '+String(s.server||format.toUpperCase()).slice(0,80),format,url,audio:ep.audio,subtitles}];
  });
}
const json = (body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}});
async function handleAnivexa(path,env,fetcher=fetch) {
  let config;
  try { config=configuration(env); } catch { return json({error:'backend_configuration_invalid'},503); }
  if (!config) return json({error:'backend_disabled'},503);
  const m=/^\/api\/watch\/([1-9]\d{0,9})(?:\/([1-9]\d{0,4}))?\/?$/.exec(path);
  if (!m) return json({error:'invalid_episode_request'},400);
  const id=Number(m[1]), number=m[2]?Number(m[2]):null;
  if (id>2147483647 || number>10000) return json({error:'invalid_episode_request'},400);
  let data;
  try { data=await upstream(config,'/episodes/'+config.providers.join('/')+'/'+id,fetcher); }
  catch { return json({error:'episode_service_unavailable'},502); }
  const episodes=config.providers.flatMap(p=>episodesFor(data,p,id));
  if (number===null) {
    const unique=new Map();
    for (const e of episodes) if (!unique.has(e.number)) unique.set(e.number,{number:e.number,title:e.title,filler:e.filler});
    return json({version:1,episodes:[...unique.values()].sort((a,b)=>a.number-b.number)});
  }
  const selected=episodes.filter(e=>e.number===number);
  const results=await Promise.allSettled(selected.map(async e=>{
    const data=await upstream(config,'/'+e.path,fetcher);
    if (Number(data?.anilistId)!==id) return [];
    return normalizeStreams(data,e,config.hosts);
  }));
  const seen=new Set();
  const sources=results.flatMap(r=>r.status==='fulfilled'?r.value:[]).filter(s=>{
    const key=s.audio+'|'+s.url;
    if(seen.has(key))return false;
    seen.add(key);return true;
  });
  return json({version:1,sources});
}
export { handleAnivexa };
