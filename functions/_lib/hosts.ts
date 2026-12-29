/**
 * Host allowlist helpers shared by the Pages Functions middleware.
 *
 * Not routable: files under functions/_lib/ export no onRequest handler.
 */

export const CANONICAL_HOST = "yardworkbuddy.com";
export const WWW_HOST = "www.yardworkbuddy.com";
export const ALLOWED_API_HOSTS: readonly string[] = ["yardworkbuddy.com", "www.yardworkbuddy.com"];
export const PAGES_DEV_PRODUCTION_HOST = "yardworkbuddy.pages.dev";
const DEV_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

export interface HostEnv {
  /** Set to "1" only for local development to allow localhost / 127.0.0.1 / [::1]. Never set in production. */
  ALLOW_DEV_HOSTS?: string;
  [key: string]: unknown;
}

/** Lowercased hostname of the request URL, without a port. Empty string if the URL cannot be parsed. */
export function requestHostname(request: Request): string {
  try {
    return new URL(request.url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function devHostsAllowed(env: HostEnv | undefined): boolean {
  return typeof env?.ALLOW_DEV_HOSTS === "string" && env.ALLOW_DEV_HOSTS.trim() === "1";
}

/** True when /api/* may be served on this host. */
export function isAllowedApiHost(hostname: string, env: HostEnv | undefined): boolean {
  if (ALLOWED_API_HOSTS.includes(hostname)) return true;
  return devHostsAllowed(env) && DEV_HOSTS.includes(hostname);
}

/** True for the production *.pages.dev hostname and every preview/branch alias under it. */
export function isPagesDevHost(hostname: string): boolean {
  return hostname.endsWith(".pages.dev");
}
