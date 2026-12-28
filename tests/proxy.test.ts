
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_RESPONSE_BYTES, onRequest, onRequestPost, readBodyCapped } from "../functions/api/geocode";
import { buildProxyRequestInit } from "../src/lib/geocode";

const censusOk = {
  result: {
    addressMatches: [
      { coordinates: { x: -77.035189, y: 38.898703 }, matchedAddress: "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500", extra: "drop me" },
    ],
  },
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://yardworkbuddy.com/api/geocode", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("client proxy request format", () => {
  it("uses POST with a JSON body and no address in a URL", () => {
    const init = buildProxyRequestInit("1600 Pennsylvania Ave NW, Washington, DC 20500");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ address: "1600 Pennsylvania Ave NW, Washington, DC 20500" });
  });
});

describe("/api/geocode POST proxy", () => {
  it("forwards the address and returns a slimmed match with security headers", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request) => new Response(JSON.stringify(censusOk), { headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await onRequestPost({ request: post({ address: "1600 Pennsylvania Ave NW, Washington, DC 20500" }), env: {} });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual({
      result: { addressMatches: [{ coordinates: { x: -77.035189, y: 38.898703 }, matchedAddress: "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500" }] },
    });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    const calledUrl = String(fetchMock.mock.calls[0]![0]);
    expect(calledUrl.startsWith("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?")).toBe(true);
  });

  it("rejects cross-site requests via Sec-Fetch-Site with 403", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const site of ["cross-site", "same-site", "none"]) {
      const res = await onRequestPost({ request: post({ address: "1600 Pennsylvania Ave NW" }, { "Sec-Fetch-Site": site }), env: {} });
      expect(res.status).toBe(403);
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows requests without Sec-Fetch-Site (older clients)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(censusOk))));
    const req = new Request("https://yardworkbuddy.com/api/geocode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: "1600 Pennsylvania Ave NW, Washington, DC 20500" }),
    });
    const res = await onRequestPost({ request: req, env: {} });
    expect(res.status).toBe(200);
  });

  it("rejects GET (and other methods) with 405 so addresses cannot be passed in a query string", async () => {
    const res = await onRequest({
      request: new Request("https://yardworkbuddy.com/api/geocode?address=1600+Pennsylvania", { method: "GET" }),
      env: {},
    });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });

  it("rejects non-JSON content types, bad JSON, and invalid addresses", async () => {
    const r1 = await onRequestPost({ request: post("address=x", { "Content-Type": "text/plain" }), env: {} });
    expect(r1.status).toBe(415);
    const r2 = await onRequestPost({ request: post("{nope"), env: {} });
    expect(r2.status).toBe(400);
    const r3 = await onRequestPost({ request: post({ address: "ab" }), env: {} });
    expect(r3.status).toBe(400);
    const r4 = await onRequestPost({ request: post({ address: 42 }), env: {} });
    expect(r4.status).toBe(400);
  });

  it("rejects oversized request bodies", async () => {
    const res = await onRequestPost({ request: post({ address: "1 " + "a".repeat(5000) }), env: {} });
    expect(res.status).toBe(413);
  });
});

describe("upstream 200 KB stream cap", () => {
  it("caps at 200 KB", () => {
    expect(MAX_RESPONSE_BYTES).toBe(200_000);
  });

  it("rejects when Content-Length declares more than the cap", async () => {
    const res = new Response("{}", { headers: { "Content-Length": "300000" } });
    expect(await readBodyCapped(res, MAX_RESPONSE_BYTES)).toBeNull();
  });

  it("stops streaming and cancels when the body exceeds the cap without Content-Length", async () => {
    let cancelled = false;
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(50_000));
        if (pulls > 20) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = new Response(stream);
    expect(res.headers.get("content-length")).toBeNull();
    expect(await readBodyCapped(res, MAX_RESPONSE_BYTES)).toBeNull();
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(10);
  });

  it("returns bodies within the cap", async () => {
    const res = new Response("hello world");
    const bytes = await readBodyCapped(res, MAX_RESPONSE_BYTES);
    expect(bytes && new TextDecoder().decode(bytes)).toBe("hello world");
  });

  it("returns 502 when the upstream body is too large", async () => {
    const big = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 5; i++) controller.enqueue(new Uint8Array(60_000));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(big)));
    const res = await onRequestPost({ request: post({ address: "1600 Pennsylvania Ave NW, Washington, DC 20500" }), env: {} });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "upstream_too_large" });
  });
});
