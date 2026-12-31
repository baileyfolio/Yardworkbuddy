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

## YardWork Buddy Pro (`/pro`)

`/pro` adds a contractor quote builder on top of the same satellite calculator. Visitors can build and preview quotes with a preview watermark. An active Pro subscription removes the watermark and unlocks clean Print / Save PDF quotes. The printed quote is text and tables only (company header, optional raster logo, job details, itemized pricing, notes, legal footer). Satellite map images are never included in printed quotes.

- Company profile, logo, and default rates can be saved as presets in the browser's `localStorage` only. Customer and job details (including the typed job address) are never saved to presets, and address lookup results or coordinates are never copied into quotes.
- Logos must be PNG, JPEG, or WebP. The file type and magic bytes are checked, SVG is rejected, and the image is re-encoded through a canvas (max about 400×160 px, 200 KB).
- `/terms` is the Terms of Service page.

### Pro billing secrets (server-side only)

Billing uses Cloudflare Pages Functions in `functions/api/pro/` with shared helpers in `functions/_lib/pro.ts` (not routable). There is no database: Pro access is an HMAC-SHA256 signed `HttpOnly; Secure; SameSite=Lax` cookie (`ywb_pro`), checked against live Stripe subscription status.

Set these as encrypted secrets in the Cloudflare Pages project (Settings → Environment variables). Never prefix them with `VITE_` and never commit them:

- `STRIPE_SECRET_KEY` — Stripe secret API key.
- `STRIPE_PRICE_MONTHLY` — Price ID for the $15/month plan.
- `STRIPE_PRICE_ANNUAL` — Price ID for the $129/year plan.
- `PRO_SESSION_SECRET` — random signing secret, at least 32 characters.

Stripe dashboard setup: create the two recurring prices, add a Terms of Service URL (`https://yardworkbuddy.com/terms`) in the public business details (required for `consent_collection[terms_of_service]`), and enable the Customer Portal with cancellation turned on.

Endpoints (all POST, JSON, same-origin): `/api/pro/checkout`, `/api/pro/activate`, `/api/pro/status`, `/api/pro/restore`, `/api/pro/portal`.

Restore Access Code and session revocation: Restore Access Codes and the signed `ywb_pro` session cookie are both bound to the Stripe customer's `metadata.ywb_restore_epoch` (default `0` when the metadata key is absent). Use integer values `1`, `2`, `3`, and so on. A metadata value that is present but invalid never matches, so that customer's codes and sessions are denied until the value is fixed.

To revoke one customer's Restore Access Codes **and** end that customer's active Pro sessions on every device:

1. In the Stripe Dashboard, open **Customers** and select the customer.
2. In the **Metadata** section, choose **Edit metadata** (or **Add metadata**).
3. Set the key `ywb_restore_epoch` to the next integer (for example `1` if it was unset, or `2` if it was `1`) and save.

On the next status check, sessions issued under the old epoch are rejected and the cookie is cleared. Old Restore Access Codes return `403 access_code_revoked`, and the billing portal refuses old sessions. Do **not** tell a revoked customer to subscribe again: that would create a second, separately billed subscription. Instead, ask them to contact support at privacy@yardworkbuddy.com so the subscription can be checked and, if appropriate, access restored (for example by support issuing a current Restore Access Code, or by using Restore Pro access with a code issued after the change). Other customers are unaffected, and `PRO_SESSION_SECRET` does not need to change.

Billing is enabled only when `STRIPE_SECRET_KEY`, `PRO_SESSION_SECRET`, `STRIPE_PRICE_MONTHLY`, and `STRIPE_PRICE_ANNUAL` are all set. Pro is granted only for an active subscription on one of those two Pro prices.

### Host allowlist for /api and pages.dev

`functions/api/_middleware.ts` accepts `/api/*` requests (geocode, suggest, and all Pro billing endpoints) only when the request hostname is exactly `yardworkbuddy.com`. `www.yardworkbuddy.com` is not on the API allowlist: the root middleware redirects www to the apex first, and if that redirect did not run, www `/api/*` requests get the same `403`. Any other host, including `yardworkbuddy.pages.dev` and preview aliases such as `<hash>.yardworkbuddy.pages.dev`, gets a generic `403 {"error":"forbidden"}`. Those hosts serve the same deployment but sit outside the zone's WAF and rate limits.

Check order: the host check runs in middleware before any `/api` handler, so it runs before body parsing, before the `503 billing_not_configured` check, and before any Stripe call. A disallowed host can never reach live billing. Preview hosts therefore get `403` instead of `503` on billing endpoints.

For local development with `wrangler pages dev`, set `ALLOW_DEV_HOSTS=1` (for example in `.dev.vars`) to allow `localhost`, `127.0.0.1`, and `[::1]`. It is off by default and must never be set in production.

`functions/_middleware.ts` handles pages on `*.pages.dev`: `GET`/`HEAD` page requests on the production alias `yardworkbuddy.pages.dev` get a `301` to `https://yardworkbuddy.com` with the path and query preserved, and every `*.pages.dev` response gets `X-Robots-Tag: noindex`. Preview and branch aliases still render pages for testing. Custom-domain responses are unchanged.

`404.html` is built to `dist/404.html`, so unknown paths return a real 404 instead of the homepage.

### Recommended Cloudflare rate limiting

Add Cloudflare rate-limiting rules (WAF, then Rate limiting rules) of about **10 requests per minute per IP** for each of these endpoints before going live:

- `/api/pro/checkout`
- `/api/pro/activate`
- `/api/pro/restore`
- `/api/pro/portal`
- `/api/pro/status`
- `/api/geocode`
- `/api/suggest`

## SEO: canonical URLs, sitemap, www redirect and IndexNow

- **Canonical form:** every page URL ends with a trailing slash (`https://yardworkbuddy.com/mulch-calculator/`, home `https://yardworkbuddy.com/`). Canonicals, `og:url`, the sitemap, nav, footer, internal links and JSON-LD URLs all use this form.
- **Sitemap:** `public/sitemap.xml` lists every indexable route, including `/guides/` and the five guides, each with `<lastmod>`. Update `lastmod` when a page's content changes. The 404 page is not listed.
- **www redirect:** `functions/_middleware.ts` sends `www.yardworkbuddy.com/*` to `https://yardworkbuddy.com/*` with the path and query kept (301 for GET/HEAD, 308 for other methods so POST bodies survive). This includes `/api/*` on www. It only runs if `www.yardworkbuddy.com` is attached to the Pages project as a custom domain. A Cloudflare Redirect Rule (Rules > Redirect Rules, wildcard `https://www.yardworkbuddy.com/*` to `https://yardworkbuddy.com/${1}`, 301, preserve query string) would do the same at the edge without invoking a Function.

### IndexNow

IndexNow lets participating search engines (Bing, Yandex, Seznam, Naver and others; not Google) know that pages changed. The key is `f3a96c47544c8146c09c298957819446`, published at `public/f3a96c47544c8146c09c298957819446.txt` (served as `text/plain` with the strict CSP).

To notify IndexNow after a deploy:

1. Deploy the site and confirm `https://yardworkbuddy.com/f3a96c47544c8146c09c298957819446.txt` shows the key.
2. Optional check without sending anything: `node scripts/indexnow.mjs --dry-run`.
3. Run `node scripts/indexnow.mjs`. It POSTs every URL in `public/sitemap.xml` to `https://api.indexnow.org/indexnow` with `host`, `key` and `keyLocation`. A 200 or 202 response means the submission was received.

Run it only when pages are added or meaningfully changed; there is no need to ping on a schedule.

**Alternative: Cloudflare Crawler Hints.** If the domain is proxied through Cloudflare, turning on Crawler Hints (dashboard: Caching > Configuration > Crawler Hints) lets Cloudflare send IndexNow notifications when content changes, with no script to run.
