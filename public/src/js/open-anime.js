const status = document.getElementById('status');
const video = document.getElementById('video');
const rights = document.getElementById('rights');
const titles = document.getElementById('titles');
async function json(path) {
  const res = await fetch(path);
  if (!res.ok) throw Error('API response '+res.status);
  return res.json();
}
async function select(title) {
  status.textContent='Loading playback information…';
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.hidden=true;
  rights.hidden=true;
  try {
    const data = await json('/api/v1/playback/'+encodeURIComponent(title.id)+'/1');
    const source = data.sources.find(s=>s.rights==='public-domain'&&video.canPlayType(s.mimeType));
    if (!source) throw Error('No compatible media source');
    document.getElementById('title').textContent=data.title;
    rights.href=source.sourcePage;
    rights.hidden=false;
    video.src=source.url;
    video.hidden=false;
    status.textContent='Press play to watch.';
  } catch(err) { status.textContent=err.message; }
}
video.addEventListener('error',()=>{if(!video.hidden)status.textContent='The media host could not load this video. Try again later or open its source page.';});
try {
  const data = await json('/api/v1/catalog');
  for(const title of data.titles) {
    const button=document.createElement('button');
    button.textContent=title.title;
    button.addEventListener('click',()=>select(title));
    titles.append(button);
  }
  status.textContent=data.titles.length?'Select a title to watch.':'No titles available.';
} catch {status.textContent='Catalog unavailable. Try reloading.';}
