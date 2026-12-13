// Cloudflare Pages Function: proxies /api/* to the Anivexa instance set in ANIVEXA_URL
export async function onRequest({ request, env, params }) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });

  const base = (env.ANIVEXA_URL || '').replace(/\/+$/, '');
  if (!base) {
    return Response.json({ error: 'ANIVEXA_URL is not set' }, { status: 503, headers: cors });
  }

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
