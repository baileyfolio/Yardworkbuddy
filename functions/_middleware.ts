import { CANONICAL_HOST, PAGES_DEV_PRODUCTION_HOST, WWW_HOST, isPagesDevHost, requestHostname } from "./_lib/hosts";

/**
 * Root middleware for page requests (and /api/* before the API host check).
 *
 * - Page requests on the production pages.dev hostname (yardworkbuddy.pages.dev) are
 *   redirected with 301 to https://yardworkbuddy.com, keeping path and query.
 * - Every *.pages.dev response (production alias and preview/branch aliases) gets
 *   X-Robots-Tag: noindex. Preview and branch aliases still render pages for testing.
 * - www.yardworkbuddy.com requests (pages and /api/*) are redirected to https://yardworkbuddy.com,
 *   keeping path and query. GET/HEAD get 301; other methods get 308 so the method and body survive.
 * - /api/* is never redirected here (except the www redirect above); functions/api/_middleware.ts rejects disallowed hosts.
 *
 * Responses from next() already carry the static _headers (CSP etc.); headers are copied
 * onto a new Response so they are preserved. Custom-domain responses pass through unchanged.
 */
export const onRequest = async (context: {
  request: Request;
  next: () => Promise<Response>;
}): Promise<Response> => {
  const hostname = requestHostname(context.request);

  // www -> apex: 301 for GET/HEAD, 308 for other methods so POST bodies (e.g. /api/*) are preserved.
  // Only runs if www.yardworkbuddy.com is attached to this Pages project as a custom domain.
  if (hostname === WWW_HOST) {
    const url = new URL(context.request.url);
    const isRead = context.request.method === "GET" || context.request.method === "HEAD";
    return new Response(null, {
      status: isRead ? 301 : 308,
      headers: {
        Location: "https://" + CANONICAL_HOST + url.pathname + url.search,
        "Cache-Control": "no-store",
      },
    });
  }

  if (!isPagesDevHost(hostname)) return context.next();

  const url = new URL(context.request.url);
  const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");
  const isRead = context.request.method === "GET" || context.request.method === "HEAD";
  if (hostname === PAGES_DEV_PRODUCTION_HOST && !isApi && isRead) {
    return new Response(null, {
      status: 301,
      headers: {
        Location: "https://yardworkbuddy.com" + url.pathname + url.search,
        "X-Robots-Tag": "noindex",
        "Cache-Control": "no-store",
      },
    });
  }

  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};
