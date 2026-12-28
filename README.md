# YardWork Buddy — Yard & Landscape Materials Calculator

Static, client-side site built with Vite + TypeScript and Leaflet. Output in `dist/` is ready for Cloudflare Pages.

## Commands

```bash
npm install
npm run dev       # local dev server
npm test          # vitest
npm run build     # typecheck + static build to dist/
npm run preview   # serve dist/ locally
```

## Configuration

Brand name, domain, tile provider, geocoder mode, ad slots, and limits live in `src/config/siteConfig.ts`.

- Satellite tiles are chosen at build time from environment variables (see `.env.example`):
  1. If `VITE_ARCGIS_API_KEY` is non-empty, **ArcGIS Location Platform World Imagery** is used (`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=...`, `maxNativeZoom` 20, `maxZoom` 21).
  2. Else if `VITE_MAPBOX_TOKEN` is non-empty, **Mapbox Satellite** is used (`https://api.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}@2x.jpg90?access_token=...`, `maxNativeZoom` 20, `maxZoom` 21).
  3. Else **USGS Imagery Only** (public domain, no key). Its cache's highest real zoom is **16**; tiles at zoom 17 and above return HTTP 404, so `maxNativeZoom` is 16 and the map scales those tiles up to zoom 20.
  Set `VITE_TILE_PROVIDER` to `arcgis`, `mapbox`, or `usgs` to override that order. An override that names ArcGIS or Mapbox without its key falls back to USGS. Whitespace-only keys are ignored.
- The active provider's required attribution is shown in the map attribution control and in the note under the map, and it wraps instead of being clipped.
- Geocoder defaults to the same-origin **proxy** (functions/api/geocode.ts, a zero-storage Cloudflare Pages Function). The browser sends POST /api/geocode with JSON body {"address": "..."}, so searched addresses are not placed in URL query strings. The Census Geocoder itself does not send CORS headers, which is why the proxy exists. Lookups run only on form submit (Search or Enter).
- The proxy rejects cross-site requests when Sec-Fetch-Site is present and not same-origin, accepts only JSON POST bodies, and caps the upstream response at 200 KB while streaming.
- JSONP mode remains in the code as a fallback, but the production CSP (script-src 'self') does not allow scripts from the Census host.

## Deploy notes (not deployed yet)

- Cloudflare Pages build command: `npm run build`; output directory: `dist`.
- The functions/ directory must be deployed with the site (Pages picks it up from the project root) so /api/geocode exists.
- Add a Cloudflare rate-limiting rule for /api/geocode at deploy time.
- `public/_headers` sets CSP and other security headers. If AdSense is enabled later, update the CSP for Google ad domains and add the publisher line to `public/ads.txt`.
- Fonts are self-hosted (OFL) so no Google Fonts requests are made.

## Privacy

Tracing, manual dimensions, and calculations run in the browser. Share links store state in the URL hash, which is not sent to the server.

## Satellite imagery keys (Cloudflare Pages)

Vite inlines `VITE_*` variables into the built JavaScript, so a tile key in the browser is public. Do not put a secret server key in these variables. Protection is the provider's referrer / URL restriction.

In the Cloudflare Pages project, open **Settings → Environment variables** and add, for Production (and Preview if you want sharp imagery there too):

- `VITE_ARCGIS_API_KEY` — ArcGIS Location Platform API key with the basemap / map tile privilege.
- `VITE_MAPBOX_TOKEN` — optional Mapbox public token, used when the ArcGIS key is empty.
- `VITE_TILE_PROVIDER` — optional `arcgis`, `mapbox`, or `usgs`.

Redeploy after changing these variables so the static build picks them up.

### ArcGIS key referrer restriction

In the ArcGIS Location Platform developer dashboard, restrict the API key to HTTP referrers:

- `https://yardworkbuddy.com/*`
- `https://www.yardworkbuddy.com/*` only if that host serves the site

The site sends `Referrer-Policy: strict-origin-when-cross-origin`, so cross-origin HTTPS tile requests include the origin (`https://yardworkbuddy.com/`) and not the page path or the share-link hash. Do not change that header to `no-referrer`, or a referrer-locked ArcGIS key will be rejected.

For local development you can add `http://localhost:5173/*` to the key, or leave the key unset and use the USGS fallback.

Mapbox tokens should likewise be URL-restricted to `https://yardworkbuddy.com` in the Mapbox account.

## Address suggestions and geocoding secret

`ARCGIS_GEOCODE_API_KEY` is a **server-side** Cloudflare Pages secret used by `functions/api/suggest.ts` and `functions/api/geocode.ts`. Do not prefix it with `VITE_`, do not put it in client code, and do not commit it.

Set it in the Cloudflare Pages project under **Settings → Environment variables** as an encrypted secret. If it is missing, `POST /api/suggest` returns `{ "suggestions": [] }` and `POST /api/geocode` uses the U.S. Census Geocoder. If ArcGIS fails or returns no match, geocoding also falls back to Census.

ArcGIS `findAddressCandidates` is called with `forStorage=false`.
