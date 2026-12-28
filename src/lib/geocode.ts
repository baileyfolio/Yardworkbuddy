/**
 * U.S. Census Geocoder client.
 *
 * The Census Geocoder does not send Access-Control-Allow-Origin, so browser
 * fetch() from another origin is blocked by CORS. It does support JSONP
 * (format=jsonp&callback=...), which works from a static site without a server.
 * The default is the same-origin Cloudflare Pages Function (/api/geocode),
 * called with POST and a JSON body so the address is not placed in a URL
 * (siteConfig.geocoder.mode = "proxy"). JSONP remains available as a fallback
 * mode, but the production CSP does not allow scripts from the Census host.
 *
 * Lookups run only when the user submits the search form (Enter or button).
 * Nothing is stored by this site.
 */
import { siteConfig } from "../config/siteConfig";

export interface GeocodeMatch {
  lat: number;
  lng: number;
  matchedAddress: string;
}

export type GeocodeOutcome =
  | { status: "ok"; match: GeocodeMatch }
  | { status: "no-match" }
  | { status: "invalid"; message: string }
  | { status: "error"; message: string };

export function validateAddress(raw: string): { ok: true; address: string } | { ok: false; message: string } {
  const address = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (address.length < 5) return { ok: false, message: "Enter a full street address, including city and state or ZIP." };
  if (address.length > siteConfig.geocoder.maxAddressLength) return { ok: false, message: "That address is too long." };
  if (!/\d/.test(address)) return { ok: false, message: "Include the street number in the address." };
  return { ok: true, address };
}

/** Parse the Census response shape defensively. */
export function parseCensusResponse(data: unknown): GeocodeOutcome {
  if (typeof data !== "object" || data === null) return { status: "error", message: "Unexpected response from the address lookup." };
  const result = (data as { result?: unknown }).result;
  if (typeof result !== "object" || result === null) return { status: "error", message: "Unexpected response from the address lookup." };
  const matches = (result as { addressMatches?: unknown }).addressMatches;
  if (!Array.isArray(matches) || matches.length === 0) return { status: "no-match" };
  const first = matches[0] as { coordinates?: { x?: unknown; y?: unknown }; matchedAddress?: unknown };
  const lng = first?.coordinates?.x;
  const lat = first?.coordinates?.y;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { status: "error", message: "Unexpected response from the address lookup." };
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { status: "error", message: "Unexpected response from the address lookup." };
  }
  const matchedAddress = typeof first.matchedAddress === "string" ? first.matchedAddress.slice(0, 200) : "";
  return { status: "ok", match: { lat, lng, matchedAddress } };
}

let jsonpCounter = 0;

function jsonpRequest(url: string, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    jsonpCounter += 1;
    const cb = `__byGeoCb${Date.now().toString(36)}_${jsonpCounter}`;
    const script = document.createElement("script");
    const w = window as unknown as Record<string, unknown>;
    let done = false;
    const cleanup = () => {
      done = true;
      window.clearTimeout(timer);
      script.remove();
      try {
        delete w[cb];
      } catch {
        w[cb] = undefined;
      }
    };
    const timer = window.setTimeout(() => {
      if (!done) {
        cleanup();
        reject(new Error("timeout"));
      }
    }, timeoutMs);
    w[cb] = (data: unknown) => {
      if (done) return;
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      if (done) return;
      cleanup();
      reject(new Error("network"));
    };
    script.referrerPolicy = "no-referrer";
    script.async = true;
    script.src = `${url}&format=jsonp&callback=${cb}`;
    document.head.appendChild(script);
  });
}

/** Build the POST request init for the same-origin proxy (exported for tests). */
export function buildProxyRequestInit(address: string, signal?: AbortSignal, magicKey?: string): RequestInit {
  const body: { address: string; magicKey?: string } = { address };
  if (magicKey) body.magicKey = magicKey;
  return {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
    referrerPolicy: "no-referrer",
  };
}

export const GEOCODE_RETRY_BACKOFF_MS = [250, 600] as const;
const RETRYABLE_STATUS = new Set([502, 503, 504]);

export interface GeocodeRetryOptions {
  /** Extra attempts after the first try. Default 2 (3 attempts total). */
  retries?: number;
  backoffMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isAbortError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError";
}

function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError;
}

class HttpStatusError extends Error {
  status: number;
  constructor(status: number) {
    super(`proxy ${status}`);
    this.status = status;
  }
}

async function proxyRequest(
  address: string,
  timeoutMs: number,
  magicKey: string | undefined,
  options: GeocodeRetryOptions,
): Promise<unknown> {
  const retries = options.retries ?? 2;
  const backoff = options.backoffMs ?? GEOCODE_RETRY_BACKOFF_MS;
  const sleep = options.sleep ?? defaultSleep;
  const fetchImpl = options.fetchImpl ?? fetch;
  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(siteConfig.geocoder.proxyPath, buildProxyRequestInit(address, controller.signal, magicKey));
      if (!res.ok) throw new HttpStatusError(res.status);
      return await res.json();
    } catch (err) {
      const retryable =
        !isAbortError(err) &&
        (isNetworkError(err) || (err instanceof HttpStatusError && RETRYABLE_STATUS.has(err.status)));
      if (!retryable || attempt >= retries) throw err;
      const wait = backoff[Math.min(attempt, backoff.length - 1)] ?? 250;
      attempt += 1;
      await sleep(wait);
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function geocodeAddress(
  raw: string,
  magicKey?: string,
  options: GeocodeRetryOptions = {},
): Promise<GeocodeOutcome> {
  const v = validateAddress(raw);
  if (!v.ok) return { status: "invalid", message: v.message };
  const g = siteConfig.geocoder;
  const query = `address=${encodeURIComponent(v.address)}&benchmark=${encodeURIComponent(g.benchmark)}`;
  try {
    let data: unknown;
    if (g.mode === "proxy") {
      data = await proxyRequest(v.address, g.timeoutMs, magicKey, options);
    } else {
      data = await jsonpRequest(`${g.endpoint}?${query}`, g.timeoutMs);
    }
    return parseCensusResponse(data);
  } catch {
    return {
      status: "error",
      message: "Address lookup is unavailable right now. You can still pan the map or enter dimensions manually.",
    };
  }
}

export interface AddressSuggestion {
  text: string;
  magicKey: string;
}

export function parseSuggestResponse(data: unknown): AddressSuggestion[] {
  if (typeof data !== "object" || data === null) return [];
  const list = (data as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(list)) return [];
  const out: AddressSuggestion[] = [];
  for (const item of list.slice(0, 5)) {
    if (typeof item !== "object" || item === null) continue;
    const text = (item as { text?: unknown }).text;
    const magicKey = (item as { magicKey?: unknown }).magicKey;
    if (typeof text !== "string" || typeof magicKey !== "string") continue;
    const cleanText = text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    const cleanKey = magicKey.slice(0, 512);
    if (!cleanText) continue;
    out.push({ text: cleanText, magicKey: cleanKey });
  }
  return out;
}

/** Same-origin suggestion lookup. Failures return an empty list and never use JSONP. */
export async function suggestAddresses(
  text: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<AddressSuggestion[]> {
  const q = text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (q.length < 3) return [];
  try {
    const res = await fetchImpl("/api/suggest", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ text: q.slice(0, 200) }),
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
    });
    if (!res.ok) return [];
    return parseSuggestResponse(await res.json());
  } catch (err) {
    if (isAbortError(err)) throw err;
    return [];
  }
}
