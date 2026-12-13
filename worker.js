// Serves /api/* by proxying to the Anivexa instance in ANIVEXA_URL; everything else is static assets from public/
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });

    const base = (env.ANIVEXA_URL || '').replace(/\/+$/, '');
    if (!base) return Response.json({ error: 'ANIVEXA_URL is not set' }, { status: 503, headers: cors });

    const path = url.pathname.slice('/api/'.length);
    const upstream = await fetch(`${base}/${path}${url.search}`, {
      headers: { Accept: 'application/json' },
      cf: { cacheTtl: 300, cacheEverything: true },
    });

    const headers = new Headers(upstream.headers);
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};
