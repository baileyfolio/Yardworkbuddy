import { PAGES_DEV_PRODUCTION_HOST, isPagesDevHost, requestHostname } from "./_lib/hosts";

/**
 * Root middleware for page requests (and /api/* before the API host check).
 *
 * - Page requests on the production pages.dev hostname (yardworkbuddy.pages.dev) are
 *   redirected with 301 to https://yardworkbuddy.com, keeping path and query.
 * - Every *.pages.dev response (production alias and preview/branch aliases) gets
 *   X-Robots-Tag: noindex. Preview and branch aliases still render pages for testing.
 * - /api/* is never redirected here; functions/api/_middleware.ts rejects disallowed hosts.
 *
 * Responses from next() already carry the static _headers (CSP etc.); headers are copied
 * onto a new Response so they are preserved. Custom-domain responses pass through unchanged.
 */
export const onRequest = async (context: {
  request: Request;
  next: () => Promise<Response>;
}): Promise<Response> => {
  const hostname = requestHostname(context.request);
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
