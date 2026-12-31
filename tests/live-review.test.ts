import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { subscriptionPlan, type ProEnv } from "../functions/_lib/pro";
import { onRequestPost as activate } from "../functions/api/pro/activate";
import { onRequest as apiHostMiddleware } from "../functions/api/_middleware";
import { onRequest as rootMiddleware } from "../functions/_middleware";

const root = join(__dirname, "..");
const SECRET = "test-secret-".padEnd(48, "x");
const ENV: ProEnv = {
  STRIPE_SECRET_KEY: "sk_test_dummy",
  STRIPE_PRICE_MONTHLY: "price_monthly",
  STRIPE_PRICE_ANNUAL: "price_annual",
  PRO_SESSION_SECRET: SECRET,
};
const NOW = Math.floor(Date.now() / 1000);

afterEach(() => vi.unstubAllGlobals());

function stripeJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function activateRequest(): Request {
  return new Request("https://yardworkbuddy.com/api/pro/activate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
    body: JSON.stringify({ sessionId: "cs_test_abc123" }),
  });
}

const customer = () => ({ id: "cus_ABC123", object: "customer", metadata: {} });
const checkoutSession = (over: Record<string, unknown> = {}) => ({
  id: "cs_test_abc123",
  object: "checkout.session",
  created: NOW - 60,
  mode: "subscription",
  status: "complete",
  payment_status: "paid",
  customer: customer(),
  subscription: {
    id: "sub_123",
    status: "active",
    customer: "cus_ABC123",
    current_period_end: NOW + 86400 * 20,
    items: { data: [{ price: { id: "price_annual" } }] },
  },
  ...over,
});

describe("subscriptionPlan: price IDs only", () => {
  it("returns the plan for the configured Pro prices", () => {
    expect(subscriptionPlan({ items: { data: [{ price: { id: "price_monthly" } }] } }, ENV)).toBe("monthly");
    expect(subscriptionPlan({ items: { data: [{ price: "price_annual" }] } }, ENV)).toBe("annual");
  });

  it("does not grant Pro from metadata.plan alone", () => {
    const other = { items: { data: [{ price: { id: "price_other_product" } }] }, metadata: { plan: "annual" } };
    expect(subscriptionPlan(other, ENV)).toBeNull();
    expect(subscriptionPlan({ metadata: { plan: "monthly" } }, ENV)).toBeNull();
    expect(subscriptionPlan({ items: { data: [] }, metadata: { plan: "annual" } }, ENV)).toBeNull();
  });

  it("does not grant Pro from metadata when Pro prices are not configured", () => {
    const sub = { items: { data: [{ price: { id: "price_monthly" } }] }, metadata: { plan: "monthly" } };
    expect(subscriptionPlan(sub, { STRIPE_SECRET_KEY: "sk_test_dummy" })).toBeNull();
  });

  it("activate rejects a non-Pro price even when subscription metadata says annual", async () => {
    const s = checkoutSession();
    (s.subscription as Record<string, unknown>).items = { data: [{ price: { id: "price_other_product" } }] };
    (s.subscription as Record<string, unknown>).metadata = { plan: "annual" };
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(s)));
    const res = await activate({ request: activateRequest(), env: ENV });
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: string }).error).toBe("not_pro_subscription");
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });
});

describe("activate: Checkout Session age", () => {
  it("accepts a session created within the last 24 hours", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(checkoutSession({ created: NOW - 23 * 3600 }))));
    const res = await activate({ request: activateRequest(), env: ENV });
    expect(res.status).toBe(200);
    expect(res.headers.get("Set-Cookie")).toContain("ywb_pro=");
  });

  it("rejects a session created more than 24 hours ago with a generic error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(checkoutSession({ created: NOW - 24 * 3600 - 120 }))));
    const res = await activate({ request: activateRequest(), env: ENV });
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ active: false, error: "session_expired" });
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("rejects a session with a missing or invalid created value", async () => {
    for (const created of [undefined, "1700000000", null]) {
      vi.stubGlobal("fetch", vi.fn(async () => stripeJson(checkoutSession({ created }))));
      const res = await activate({ request: activateRequest(), env: ENV });
      expect(res.status).toBe(402);
      expect(res.headers.get("Set-Cookie")).toBeNull();
    }
  });
});

type Mw = (ctx: { request: Request; env: Record<string, unknown>; next: () => Promise<Response> }) => Promise<Response>;

async function runApi(url: string, env: Record<string, unknown> = {}, method = "POST") {
  const next = vi.fn(async () => new Response("handler", { status: 200 }));
  const res = await (apiHostMiddleware as unknown as Mw)({ request: new Request(url, { method }), env, next });
  return { res, called: next.mock.calls.length > 0 };
}

describe("/api host allowlist", () => {
  it("allows the canonical host", async () => {
    for (const host of ["yardworkbuddy.com", "YardWorkBuddy.com"]) {
      const { res, called } = await runApi("https://" + host + "/api/pro/checkout");
      expect(res.status, host).toBe(200);
      expect(called, host).toBe(true);
    }
  });

  it("rejects the www host with 403 before the handler (www is redirected to the apex first)", async () => {
    for (const host of ["www.yardworkbuddy.com", "WWW.YardWorkBuddy.com"]) {
      const { res, called } = await runApi("https://" + host + "/api/pro/checkout");
      expect(res.status, host).toBe(403);
      expect(called, host).toBe(false);
    }
  });

  it("rejects pages.dev production and preview hosts with a generic 403 before the handler", async () => {
    for (const host of [
      "yardworkbuddy.pages.dev",
      "a1b2c3d4.yardworkbuddy.pages.dev",
      "preview.yardworkbuddy.pages.dev",
      "yardworkbuddy.com.evil.example",
      "evil.example",
    ]) {
      const { res, called } = await runApi("https://" + host + "/api/pro/checkout");
      expect(res.status, host).toBe(403);
      expect(await res.json(), host).toEqual({ error: "forbidden" });
      expect(called, host).toBe(false);
    }
  });

  it("rejects localhost by default and allows it only with ALLOW_DEV_HOSTS=1", async () => {
    for (const host of ["localhost:8788", "127.0.0.1:8788"]) {
      const denied = await runApi("http://" + host + "/api/geocode");
      expect(denied.res.status, host).toBe(403);
      const wrong = await runApi("http://" + host + "/api/geocode", { ALLOW_DEV_HOSTS: "true" });
      expect(wrong.res.status, host).toBe(403);
      const allowed = await runApi("http://" + host + "/api/geocode", { ALLOW_DEV_HOSTS: "1" });
      expect(allowed.res.status, host).toBe(200);
    }
    const pagesDev = await runApi("https://yardworkbuddy.pages.dev/api/geocode", { ALLOW_DEV_HOSTS: "1" });
    expect(pagesDev.res.status).toBe(403);
  });

  it("rejects disallowed hosts for every method, including GET", async () => {
    const { res } = await runApi("https://yardworkbuddy.pages.dev/api/suggest", {}, "GET");
    expect(res.status).toBe(403);
  });
});

async function runRoot(url: string, nextResponse: Response, method = "GET") {
  const next = vi.fn(async () => nextResponse);
  const res = await (rootMiddleware as unknown as Mw)({ request: new Request(url, { method }), env: {}, next });
  return { res, called: next.mock.calls.length > 0 };
}

describe("pages.dev page handling", () => {
  const page = () =>
    new Response("<html></html>", {
      status: 200,
      headers: { "Content-Type": "text/html", "Content-Security-Policy": "default-src 'self'" },
    });

  it("301s page requests on yardworkbuddy.pages.dev to the canonical host, keeping path and query", async () => {
    const { res, called } = await runRoot("https://yardworkbuddy.pages.dev/pro/?canceled=1", page());
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe("https://yardworkbuddy.com/pro/?canceled=1");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(called).toBe(false);
  });

  it("serves preview aliases with noindex and keeps their headers", async () => {
    const { res } = await runRoot("https://a1b2c3d4.yardworkbuddy.pages.dev/terms", page());
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'self'");
    expect(await res.text()).toBe("<html></html>");
  });

  it("does not redirect API requests on pages.dev (the API middleware rejects them)", async () => {
    const { res } = await runRoot("https://yardworkbuddy.pages.dev/api/pro/status", new Response("{}", { status: 403 }), "POST");
    expect(res.status).toBe(403);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it("leaves custom-domain responses unchanged", async () => {
    const { res } = await runRoot("https://yardworkbuddy.com/about", page());
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Robots-Tag")).toBeNull();
  });
});

describe("404 page and routes", () => {
  const routes = [
    "index.html",
    "mulch-calculator/index.html",
    "gravel-calculator/index.html",
    "topsoil-calculator/index.html",
    "sod-calculator/index.html",
    "raised-bed-soil-calculator/index.html",
    "about/index.html",
    "privacy/index.html",
    "pro/index.html",
    "terms/index.html",
  ];

  it("ships a styled 404.html with generic branding and the site footer", () => {
    const html = readFileSync(join(root, "404.html"), "utf8");
    expect(html).toContain("Page not found");
    expect(html).toContain('content="noindex"');
    expect(html).toContain('src="/src/privacy.ts"');
    expect(html).toContain('class="footer-links"');
    expect(html).not.toMatch(/<style|style="/);
  });

  it("emits dist/404.html and keeps all 10 routes as directory index files", () => {
    const dist = join(root, "dist");
    if (!existsSync(dist)) return;
    expect(existsSync(join(dist, "404.html"))).toBe(true);
    for (const r of routes) expect(existsSync(join(dist, r)), r).toBe(true);
    expect(existsSync(join(dist, "_redirects"))).toBe(false);
    const headers = readFileSync(join(dist, "_headers"), "utf8");
    expect(headers).toContain("script-src 'self'");
  });
});
