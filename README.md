# Kuroverse

Anime browsing and streaming site. Catalog data comes from the public AniList API; streams come from a self-hosted [Anivexa API](https://github.com/walterwhite-69/Anivexa-API).

## Deploy to Cloudflare Pages

1. Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git → pick this repo.
2. Build command: none. Build output directory: `/`.
3. Settings → Environment variables: add `ANIVEXA_URL` = your Anivexa base URL (e.g. `https://my-anivexa.onrender.com`).
4. Deploy. The site calls Anivexa through `/api/*` (see `functions/api/[[path]].js`).

Anivexa itself needs a Node host (Render, Railway, a VPS). Its providers often block datacenter IPs, so set its `PROXY_URL` if streams fail.

## Local preview

```
npx wrangler pages dev . --binding ANIVEXA_URL=http://localhost:4000
```

You can also point the player at any Anivexa URL from the gear icon in the player; that setting is saved in your browser and overrides `/api`.
