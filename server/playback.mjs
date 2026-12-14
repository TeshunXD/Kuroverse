// Kuroverse-owned catalog of media cleared for direct distribution.
// Add entries only after verifying the rights for the actual media file.
const catalog = [
  {
    id: 'namakura-gatana-1917',
    title: 'Namakura Gatana (The Dull Sword)',
    year: 1917,
    creator: "Jun'ichi Kōuchi",
    episodes: [
      {
        number: 1, title: 'Restored short film', durationSeconds: 259,
        sources: [{
          id: 'commons-original',
          provider: 'Wikimedia Commons',
          format: 'webm',
          mimeType: 'video/webm',
          url: 'https://upload.wikimedia.org/wikipedia/commons/b/bf/Kouichi_Jun%27ichi_-_Namakura_Gatana_%281917%29_-_4-minute_restored_version.webm',
          audio: 'und',
          subtitles: [],
          rights: 'public-domain',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:Kouichi_Jun%27ichi_-_Namakura_Gatana_(1917)_-_4-minute_restored_version.webm'
        }]
      }
    ]
  }
];
function response(body,status=200) {
  return Response.json({version:1,...body},{status,headers:{'Cache-Control':status===200?'public, max-age=300':'no-store','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}});
}
function handlePlayback(path) {
  if (path === '/api/v1/catalog') {
    return response({titles:catalog.map(({episodes,...title})=>({...title,episodeCount:episodes.length}))});
  }
  const match = /^\/api\/v1\/(episodes|playback)\/([a-z0-9-]{1,80})(?:\/(\d{1,5}))?\/?$/.exec(path);
  if (!match) return response({error:'not_found'},404);
  const [,action,id,number] = match;
  const title = catalog.find(x=>x.id===id);
  if (!title) return response({error:'title_not_found'},404);
  if (action==='episodes' && number===undefined) return response({id,episodes:title.episodes.map(({sources,...episode})=>episode)});
  if (action!=='playback' || number===undefined) return response({error:'not_found'},404);
  const episode = title.episodes.find(x=>x.number===Number(number));
  if (!episode) return response({error:'episode_not_found'},404);
  return response({id,title:title.title,episode:episode.number,durationSeconds:episode.durationSeconds,sources:episode.sources});
}
export { handlePlayback };
