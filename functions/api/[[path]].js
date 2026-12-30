// Cloudflare Pages Function: proxies /api/* to the Kuroto API
export async function onRequest({ request, params }) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });

  const base = 'https://kuroto-production.up.railway.app/api';
  const path = Array.isArray(params.path) ? params.path.join('/') : (params.path || '');
  const url = new URL(request.url);
  const target = `${base}/${path}${url.search}`;

  const upstream = await fetch(target, {
    headers: { Accept: 'application/json' },
    cf: { cacheTtl: 300, cacheEverything: true },
  });

  const headers = new Headers(upstream.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(upstream.body, { status: upstream.status, headers });
}
