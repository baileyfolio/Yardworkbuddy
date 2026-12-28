/**
 * Same-origin address suggestion proxy for ArcGIS World Geocoding.
 *
 * Browser sends POST /api/suggest with JSON {"text":"..."}.
 * The ArcGIS key stays in the Cloudflare Pages secret ARCGIS_GEOCODE_API_KEY
 * and is never returned to the browser.
 *
 * If the key is missing, or ArcGIS fails, the response is 200 {"suggestions":[]}.
 */

interface Env {
  ARCGIS_GEOCODE_API_KEY?: string;
  [key: string]: unknown;
}

const ARCGIS_SUGGEST = "https://geocode-api.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest";
const ARCGIS_REFERER = "https://yardworkbuddy.com/";
const MAX_TEXT_LENGTH = 200;
const MAX_REQUEST_BYTES = 2048;
const TIMEOUT_MS = 8000;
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

function emptySuggestions(): Response {
  return json({ suggestions: [] });
}

function sanitizeSuggestions(data: unknown): { text: string; magicKey: string }[] {
  if (typeof data !== "object" || data === null || "error" in data) return [];
  const list = (data as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(list)) return [];
  const out: { text: string; magicKey: string }[] = [];
  for (const item of list) {
    if (out.length >= 5) break;
    if (typeof item !== "object" || item === null) continue;
    const text = (item as { text?: unknown }).text;
    const magicKey = (item as { magicKey?: unknown }).magicKey;
    if (typeof text !== "string") continue;
    const clean = text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!clean) continue;
    out.push({
      text: clean,
      magicKey: typeof magicKey === "string" ? magicKey.slice(0, 512) : "",
    });
  }
  return out;
}

export const onRequestPost = async (context: { request: Request; env: Env }): Promise<Response> => {
  const { request } = context;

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

  let text = "";
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (typeof parsed === "object" && parsed !== null && typeof (parsed as { text?: unknown }).text === "string") {
      text = (parsed as { text: string }).text;
    }
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  text = text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (text.length > MAX_TEXT_LENGTH) return json({ error: "invalid_text" }, 400);

  const key = typeof context.env.ARCGIS_GEOCODE_API_KEY === "string" ? context.env.ARCGIS_GEOCODE_API_KEY.trim() : "";
  if (!key || text.length < 3) return emptySuggestions();

  const params = new URLSearchParams({
    text,
    f: "json",
    countryCode: "USA",
    maxSuggestions: "5",
    token: key,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(`${ARCGIS_SUGGEST}?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: "application/json", Referer: ARCGIS_REFERER },
      redirect: "manual",
    });
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => undefined);
      return emptySuggestions();
    }
    const bytes = await readBodyCapped(upstream, MAX_RESPONSE_BYTES);
    if (bytes === null) return emptySuggestions();
    let data: unknown;
    try {
      data = JSON.parse(new TextDecoder("utf-8").decode(bytes));
    } catch {
      return emptySuggestions();
    }
    return json({ suggestions: sanitizeSuggestions(data) });
  } catch {
    return emptySuggestions();
  } finally {
    clearTimeout(timer);
  }
};

export const onRequest = async (context: { request: Request; env: Env }): Promise<Response> => {
  if (context.request.method === "POST") return onRequestPost(context);
  return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
};
