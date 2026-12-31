import { json } from "../_lib/pro";
import { isAllowedApiHost, requestHostname, type HostEnv } from "../_lib/hosts";

/**
 * Host allowlist for every /api/* Function (geocode, suggest, and all Pro billing endpoints).
 *
 * Production *.pages.dev hosts (yardworkbuddy.pages.dev and <hash>.yardworkbuddy.pages.dev)
 * reach the same deployment but bypass the zone's WAF and rate limits, so API requests are
 * accepted only when the request hostname is exactly yardworkbuddy.com.
 * www.yardworkbuddy.com is redirected to the apex by functions/_middleware.ts and is
 * not allowed here, so www API requests get 403 if that redirect did not run.
 * localhost / 127.0.0.1 / [::1] are accepted only when the
 * ALLOW_DEV_HOSTS environment variable is exactly "1" (local development only).
 *
 * Check order: this middleware runs before any /api handler, so the host check happens
 * before body parsing, configuration checks (including 503 billing_not_configured), and any
 * Stripe call. A disallowed host can therefore never reach live billing, whatever the
 * environment configuration is. The trade-off is that preview hosts now get 403 instead of
 * 503 on billing endpoints; that is intentional.
 */
export const onRequest = async (context: {
  request: Request;
  env: HostEnv;
  next: () => Promise<Response>;
}): Promise<Response> => {
  const hostname = requestHostname(context.request);
  if (!isAllowedApiHost(hostname, context.env)) {
    return json({ error: "forbidden" }, 403);
  }
  return context.next();
};
