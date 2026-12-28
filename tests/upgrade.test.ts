import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { geocodeAddress } from "../src/lib/geocode";
import { onRequest as suggestRequest, onRequestPost as suggestPost, MAX_RESPONSE_BYTES as SUGGEST_CAP } from "../functions/api/suggest";
import { onRequestPost as geocodePost } from "../functions/api/geocode";

const root = join(__dirname, "..");
const ADDR = "1600 Pennsylvania Ave NW, Washington, DC 20500";

const censusOk = {
  result: {
    addressMatches: [{ coordinates: { x: -77.035189, y: 38.898703 }, matchedAddress: "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500" }],
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("geocode client retries", () => {
  const fast = { backoffMs: [0, 0], sleep: async () => undefined };

  it("retries 502 and succeeds on a later attempt", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: "bad" }, 502))
      .mockResolvedValueOnce(jsonResponse(censusOk));
    const waits: number[] = [];
    const outcome = await geocodeAddress(ADDR, undefined, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      backoffMs: [250, 600],
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(outcome.status).toBe("ok");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([250]);
  });

  it("retries 503 and 504, then stops after 3 attempts", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({}, 504))
      .mockResolvedValueOnce(jsonResponse({}, 502));
    const waits: number[] = [];
    const outcome = await geocodeAddress(ADDR, undefined, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      backoffMs: [250, 600],
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(outcome.status).toBe("error");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([250, 600]);
    for (const call of fetchImpl.mock.calls) expect(String(call[0])).toBe("/api/geocode");
  });

  it("retries a network TypeError", async () => {
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(jsonResponse(censusOk));
    const outcome = await geocodeAddress(ADDR, undefined, { ...fast, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(outcome.status).toBe("ok");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not retry 4xx or AbortError", async () => {
    const four = vi.fn().mockResolvedValue(jsonResponse({}, 400));
    expect((await geocodeAddress(ADDR, undefined, { ...fast, fetchImpl: four as unknown as typeof fetch })).status).toBe("error");
    expect(four).toHaveBeenCalledTimes(1);

    const abort = new Error("aborted");
    abort.name = "AbortError";
    const aborted = vi.fn().mockRejectedValue(abort);
    expect((await geocodeAddress(ADDR, undefined, { ...fast, fetchImpl: aborted as unknown as typeof fetch })).status).toBe("error");
    expect(aborted).toHaveBeenCalledTimes(1);
  });

  it("sends magicKey in the POST body and never calls JSONP", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(censusOk));
    await geocodeAddress(ADDR, "mk-1", { ...fast, fetchImpl: fetchImpl as unknown as typeof fetch });
    const init = fetchImpl.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ address: ADDR, magicKey: "mk-1" });
    expect(String(fetchImpl.mock.calls[0]![0])).not.toContain("jsonp");
  });
});

function suggestPostReq(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://yardworkbuddy.com/api/suggest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/suggest", () => {
  it("returns empty suggestions when the server key is missing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await suggestPost({ request: suggestPostReq({ text: "1600 Penn" }), env: {} });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ suggestions: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls ArcGIS suggest with USA, max 5, token, and Referer, and sanitizes the result", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        suggestions: [
          { text: "1600 Pennsylvania Ave NW, Washington, DC", magicKey: "abc", isCollection: false },
          { text: "<img src=x>", magicKey: "k2" },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await suggestPost({
      request: suggestPostReq({ text: "1600 Penn" }),
      env: { ARCGIS_GEOCODE_API_KEY: "server-secret-token" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      suggestions: [
        { text: "1600 Pennsylvania Ave NW, Washington, DC", magicKey: "abc" },
        { text: "<img src=x>", magicKey: "k2" },
      ],
    });
    expect(JSON.stringify(body)).not.toContain("server-secret-token");
    const url = new URL(String((fetchMock.mock.calls[0] as unknown as [string])[0]));
    expect(url.origin + url.pathname).toBe("https://geocode-api.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest");
    expect(url.searchParams.get("text")).toBe("1600 Penn");
    expect(url.searchParams.get("f")).toBe("json");
    expect(url.searchParams.get("countryCode")).toBe("USA");
    expect(url.searchParams.get("maxSuggestions")).toBe("5");
    expect(url.searchParams.get("token")).toBe("server-secret-token");
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((headers.headers as Record<string, string>).Referer).toBe("https://yardworkbuddy.com/");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("returns empty suggestions on ArcGIS error without leaking the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { message: "bad server-secret-token" } })));
    const res = await suggestPost({
      request: suggestPostReq({ text: "1600 Penn" }),
      env: { ARCGIS_GEOCODE_API_KEY: "server-secret-token" },
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ suggestions: [] });
    expect(text).not.toContain("server-secret-token");
  });

  it("applies the same request guards", async () => {
    const get = await suggestRequest({ request: new Request("https://yardworkbuddy.com/api/suggest", { method: "GET" }), env: {} });
    expect(get.status).toBe(405);
    const cross = await suggestPost({ request: suggestPostReq({ text: "1600" }, { "Sec-Fetch-Site": "cross-site" }), env: {} });
    expect(cross.status).toBe(403);
    const plain = await suggestPost({ request: suggestPostReq("text=x", { "Content-Type": "text/plain" }), env: {} });
    expect(plain.status).toBe(415);
    const big = await suggestPost({ request: suggestPostReq({ text: "1" + "a".repeat(5000) }), env: {} });
    expect(big.status).toBe(413);
  });

  it("caps upstream responses at 200 KB and returns empty suggestions", async () => {
    expect(SUGGEST_CAP).toBe(200_000);
    const big = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 5; i++) controller.enqueue(new Uint8Array(60_000));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(big)));
    const res = await suggestPost({
      request: suggestPostReq({ text: "1600 Penn" }),
      env: { ARCGIS_GEOCODE_API_KEY: "server-secret-token" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ suggestions: [] });
  });
});

function geoPost(body: unknown): Request {
  return new Request("https://yardworkbuddy.com/api/geocode", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/geocode ArcGIS path", () => {
  it("uses Census when the ArcGIS key is unset", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(censusOk));
    vi.stubGlobal("fetch", fetchMock);
    const res = await geocodePost({ request: geoPost({ address: ADDR }), env: {} });
    expect(res.status).toBe(200);
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain("geocoding.geo.census.gov");
  });

  it("calls ArcGIS findAddressCandidates with forStorage=false, magicKey, and Referer", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ candidates: [{ address: "1600 Pennsylvania Ave NW", location: { x: -77.03, y: 38.89 } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await geocodePost({
      request: geoPost({ address: ADDR, magicKey: "magic-1" }),
      env: { ARCGIS_GEOCODE_API_KEY: "server-secret-token" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      result: { addressMatches: [{ coordinates: { x: -77.03, y: 38.89 }, matchedAddress: "1600 Pennsylvania Ave NW" }] },
    });
    const url = new URL(String((fetchMock.mock.calls[0] as unknown as [string])[0]));
    expect(url.pathname).toContain("findAddressCandidates");
    expect(url.searchParams.get("SingleLine")).toBe(ADDR);
    expect(url.searchParams.get("forStorage")).toBe("false");
    expect(url.searchParams.get("maxLocations")).toBe("1");
    expect(url.searchParams.get("countryCode")).toBe("USA");
    expect(url.searchParams.get("magicKey")).toBe("magic-1");
    expect(url.searchParams.get("token")).toBe("server-secret-token");
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Referer).toBe("https://yardworkbuddy.com/");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to Census when ArcGIS fails or returns no candidates", async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).includes("arcgis.com")) return jsonResponse({ candidates: [] });
      return jsonResponse(censusOk);
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await geocodePost({
      request: geoPost({ address: ADDR }),
      env: { ARCGIS_GEOCODE_API_KEY: "server-secret-token" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      result: { addressMatches: [{ coordinates: { x: -77.035189, y: 38.898703 }, matchedAddress: "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500" }] },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String((fetchMock.mock.calls[1] as unknown as [string])[0])).toContain("geocoding.geo.census.gov");
  });

  it("rejects an oversized magicKey", async () => {
    const res = await geocodePost({ request: geoPost({ address: ADDR, magicKey: "k".repeat(513) }), env: {} });
    expect(res.status).toBe(400);
  });
});

describe("welcome banner, typeahead markup, privacy, CSP", () => {
  it("includes a dismissible welcome banner", () => {
    const html = readFileSync(join(root, "index.html"), "utf8");
    expect(html).toContain('id="welcome-banner"');
    expect(html).toContain('aria-label="Dismiss welcome banner"');
    expect(html).toContain("free, no account needed");
    const css = readFileSync(join(root, "src/styles/main.css"), "utf8");
    expect(css).toMatch(/@media print[\s\S]*\.welcome-banner/);
    const main = readFileSync(join(root, "src/main.ts"), "utf8");
    expect(main).toContain("sessionStorage");
    expect(main).toContain("ywb-welcome-dismissed");
  });

  it("marks the address field as an accessible combobox", () => {
    const html = readFileSync(join(root, "index.html"), "utf8");
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="address-suggestions"');
    expect(html).toContain('role="listbox"');
    const main = readFileSync(join(root, "src/main.ts"), "utf8");
    expect(main).toContain("ArrowDown");
    expect(main).toContain("aria-activedescendant");
    expect(main).toContain("textContent = item.text");
  });

  it("updates privacy copy for Esri and forStorage=false", () => {
    const p = readFileSync(join(root, "privacy/index.html"), "utf8");
    expect(p).toContain("Esri (ArcGIS Location Platform)");
    expect(p).toContain("U.S. Census Bureau");
    expect(p).toContain("forStorage=false");
  });

  it("keeps CSP strict and does not expose the geocode secret to the client", () => {
    const h = readFileSync(join(root, "public/_headers"), "utf8");
    expect(h).toContain("script-src 'self'");
    expect(h).toContain("style-src 'self'");
    expect(h).toContain("connect-src 'self'");
    const client = readFileSync(join(root, "src/lib/geocode.ts"), "utf8") + readFileSync(join(root, "src/main.ts"), "utf8");
    expect(client).not.toContain("ARCGIS_GEOCODE_API_KEY");
    expect(readFileSync(join(root, ".env.example"), "utf8")).toContain("ARCGIS_GEOCODE_API_KEY");
    expect(readFileSync(join(root, ".env.example"), "utf8")).not.toContain("VITE_ARCGIS_GEOCODE_API_KEY");
  });
});
