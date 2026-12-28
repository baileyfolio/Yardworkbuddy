/**
 * Same-origin proxy for the U.S. Census Geocoder (default geocoder mode).
 *
 * The Census Geocoder does not send CORS headers, so browser fetch() cannot call
 * it directly. The browser sends POST /api/geocode with a JSON body
 * {"address": "..."} so the searched address never appears in a URL query string.
 *
 * Zero storage: the address is forwarded to the Census Bureau and the response is
 * returned with Cache-Control: no-store. Nothing is written to storage by this
 * function.
 */

export interface Env {
  /** Server-side Cloudflare Pages secret. Never expose to the browser. */
  ARCGIS_GEOCODE_API_KEY?: string;
  [key: string]: unknown;
}

const CENSUS_ENDPOINT = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
const ARCGIS_FIND = "https://geocode-api.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates";
const ARCGIS_REFERER = "https://yardworkbuddy.com/";
const MAX_MAGIC_KEY_LENGTH = 512;
const MAX_ADDRESS_LENGTH = 200;
const MAX_REQUEST_BYTES = 2048;
const TIMEOUT_MS = 10000;
export const MAX_RESPONSE_BYTES = 200_000;

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
      ...extra,
    },
  });
}

/** Read a request body with a small byte cap. Returns null if the cap is exceeded. */
async function readRequestBody(request: Request, max: number): Promise<string | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(out);
}

/**
 * Read an upstream response body as a stream, stopping at `max` bytes.
 * Checks Content-Length first, then counts bytes as they arrive and cancels the
 * reader if the cap is exceeded. Returns null when the body is too large.
 */
export async function readBodyCapped(response: Response, max: number): Promise<Uint8Array | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > max) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}


function slimMatch(x: unknown, y: unknown, matchedAddress: unknown) {
  return {
    coordinates: { x, y },
    matchedAddress: typeof matchedAddress === "string" ? matchedAddress.slice(0, 200) : "",
  };
}

/** Returns the Census-shaped body on a usable ArcGIS match, otherwise null so the caller can fall back. */
async function lookupArcGis(address: string, magicKey: string, token: string): Promise<{ result: { addressMatches: unknown[] } } | null> {
  const params = new URLSearchParams({
    SingleLine: address,
    forStorage: "false",
    maxLocations: "1",
    countryCode: "USA",
    f: "json",
    token,
  });
  if (magicKey) params.set("magicKey", magicKey);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(`${ARCGIS_FIND}?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: "application/json", Referer: ARCGIS_REFERER },
      redirect: "manual",
    });
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => undefined);
      return null;
    }
    const bytes = await readBodyCapped(upstream, MAX_RESPONSE_BYTES);
    if (bytes === null) return null;
    let data: unknown;
    try {
      data = JSON.parse(new TextDecoder("utf-8").decode(bytes));
    } catch {
      return null;
    }
    if (typeof data !== "object" || data === null || "error" in data) return null;
    const candidates = (data as { candidates?: unknown }).candidates;
    if (!Array.isArray(candidates) || candidates.length === 0) return null;
    const first = candidates[0] as { address?: unknown; location?: { x?: unknown; y?: unknown } };
    const lng = first?.location?.x;
    const lat = first?.location?.y;
    if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { result: { addressMatches: [slimMatch(lng, lat, first.address)] } };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const onRequestPost = async (context: { request: Request; env: Env }): Promise<Response> => {
  const { request } = context;

  // Browsers send Sec-Fetch-Site; reject cross-site callers when it is present.
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") {
    return json({ error: "forbidden" }, 403);
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return json({ error: "unsupported_media_type" }, 415);
  }

  const rawBody = await readRequestBody(request, MAX_REQUEST_BYTES);
  if (rawBody === null) return json({ error: "request_too_large" }, 413);

  let address = "";
  let magicKey = "";
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (typeof parsed === "object" && parsed !== null && typeof (parsed as { address?: unknown }).address === "string") {
      address = (parsed as { address: string }).address;
    }
    if (typeof parsed === "object" && parsed !== null && "magicKey" in parsed) {
      const mk = (parsed as { magicKey?: unknown }).magicKey;
      if (mk !== undefined && mk !== null) {
        if (typeof mk !== "string" || mk.length > MAX_MAGIC_KEY_LENGTH) {
          return json({ error: "invalid_magic_key" }, 400);
        }
        magicKey = mk;
      }
    }
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  address = address.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (address.length < 5 || address.length > MAX_ADDRESS_LENGTH) {
    return json({ error: "invalid_address" }, 400);
  }

  const arcgisKey = typeof context.env.ARCGIS_GEOCODE_API_KEY === "string" ? context.env.ARCGIS_GEOCODE_API_KEY.trim() : "";
  if (arcgisKey) {
    const arcgis = await lookupArcGis(address, magicKey, arcgisKey);
    if (arcgis) return json(arcgis);
  }

  // Server-to-server call to the Census Bureau (not visible to the browser).
  const target = `${CENSUS_ENDPOINT}?address=${encodeURIComponent(address)}&benchmark=Public_AR_Current&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(target, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      redirect: "manual",
    });
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => undefined);
      return json({ error: "upstream_error" }, 502);
    }
    const bytes = await readBodyCapped(upstream, MAX_RESPONSE_BYTES);
    if (bytes === null) return json({ error: "upstream_too_large" }, 502);
    let data: unknown;
    try {
      data = JSON.parse(new TextDecoder("utf-8").decode(bytes));
    } catch {
      return json({ error: "upstream_error" }, 502);
    }
    // Return only the fields the client needs.
    const matches = (data as { result?: { addressMatches?: unknown[] } })?.result?.addressMatches;
    const slim = Array.isArray(matches)
      ? matches.slice(0, 1).map((m) => {
          const mm = m as { coordinates?: { x?: unknown; y?: unknown }; matchedAddress?: unknown };
          return {
            coordinates: { x: mm.coordinates?.x, y: mm.coordinates?.y },
            matchedAddress: typeof mm.matchedAddress === "string" ? mm.matchedAddress.slice(0, 200) : "",
          };
        })
      : [];
    return json({ result: { addressMatches: slim } });
  } catch {
    return json({ error: "upstream_unavailable" }, 504);
  } finally {
    clearTimeout(timer);
  }
};

/** Any non-POST method (including GET with an address in the query) is rejected. */
export const onRequest = async (context: { request: Request; env: Env }): Promise<Response> => {
  if (context.request.method === "POST") return onRequestPost(context);
  return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
};
