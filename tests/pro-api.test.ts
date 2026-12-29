import { afterEach, describe, expect, it, vi } from "vitest";
import {
  b64urlDecode,
  b64urlEncode,
  makeRestoreCode,
  signSession,
  verifyRestoreCode,
  verifySession,
  type ProEnv,
} from "../functions/_lib/pro";
import { onRequest as checkoutRoute, onRequestPost as checkout } from "../functions/api/pro/checkout";
import { onRequest as activateRoute, onRequestPost as activate } from "../functions/api/pro/activate";
import { onRequest as statusRoute, onRequestPost as status } from "../functions/api/pro/status";
import { onRequest as restoreRoute, onRequestPost as restore } from "../functions/api/pro/restore";
import { onRequest as portalRoute, onRequestPost as portal } from "../functions/api/pro/portal";

const SECRET = "test-secret-".padEnd(48, "x");
const ENV: ProEnv = {
  STRIPE_SECRET_KEY: "sk_test_dummy",
  STRIPE_PRICE_MONTHLY: "price_monthly",
  STRIPE_PRICE_ANNUAL: "price_annual",
  PRO_SESSION_SECRET: SECRET,
};
const NOW = Math.floor(Date.now() / 1000);
const PERIOD_END = NOW + 20 * 86400;

type Handler = (ctx: { request: Request; env: ProEnv }) => Promise<Response>;

function post(path: string, body: unknown, headers: Record<string, string> = {}, cookie?: string): Request {
  const h: Record<string, string> = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers };
  if (cookie) h.Cookie = cookie;
  return new Request(`https://yardworkbuddy.com/api/pro/${path}`, {
    method: "POST",
    headers: h,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function stripeJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function expectSecurityHeaders(res: Response): void {
  expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; frame-ancestors 'none'");
  expect(res.headers.get("X-Frame-Options")).toBe("DENY");
}

function cookieFrom(res: Response): string {
  const sc = res.headers.get("Set-Cookie") ?? "";
  return sc.split(";")[0] ?? "";
}

const subscription = (over: Record<string, unknown> = {}) => ({
  id: "sub_123",
  object: "subscription",
  status: "active",
  customer: "cus_ABC123",
  current_period_end: PERIOD_END,
  items: { data: [{ price: { id: "price_annual" } }] },
  ...over,
});

const checkoutSession = (over: Record<string, unknown> = {}) => ({
  id: "cs_test_abc123",
  created: Math.floor(Date.now() / 1000) - 60,
  object: "checkout.session",
  mode: "subscription",
  status: "complete",
  payment_status: "paid",
  customer: { id: "cus_ABC123", object: "customer", metadata: {} },
  subscription: subscription(),
  metadata: { plan: "annual" },
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("functions/_lib/pro signing", () => {
  it("round-trips base64url", () => {
    const bytes = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
    expect(Array.from(b64urlDecode(b64urlEncode(bytes))!)).toEqual(Array.from(bytes));
    expect(b64urlDecode("!!!")).toBeNull();
  });

  it("signs and verifies a session cookie payload", async () => {
    const token = await signSession({ cid: "cus_ABC123", sid: "sub_123", plan: "annual", exp: NOW + 1000 , ep: "0" }, SECRET);
    expect(token.startsWith("v1.")).toBe(true);
    expect(await verifySession(token, SECRET)).toEqual({ cid: "cus_ABC123", sid: "sub_123", plan: "annual", exp: NOW + 1000 , ep: "0" });
  });

  it("rejects a tampered signature or payload", async () => {
    const token = await signSession({ cid: "cus_ABC123", sid: "sub_123", plan: "monthly", exp: NOW + 1000 , ep: "0" }, SECRET);
    const [v, body, sig] = token.split(".") as [string, string, string];
    const flipped = sig.slice(0, -2) + (sig.endsWith("AA") ? "BB" : "AA");
    expect(await verifySession(`${v}.${body}.${flipped}`, SECRET)).toBeNull();
    const forgedBody = b64urlEncode(new TextEncoder().encode(JSON.stringify({ cid: "cus_OTHER", sid: "sub_123", plan: "monthly", exp: NOW + 1000 , ep: "0" })));
    expect(await verifySession(`${v}.${forgedBody}.${sig}`, SECRET)).toBeNull();
    expect(await verifySession(token, SECRET + "different")).toBeNull();
    expect(await verifySession(token, "")).toBeNull();
  });

  it("rejects expired tokens", async () => {
    const token = await signSession({ cid: "cus_ABC123", sid: "sub_123", plan: "monthly", exp: NOW - 1 , ep: "0" }, SECRET);
    expect(await verifySession(token, SECRET)).toBeNull();
  });

  it("keeps session cookies and restore codes domain-separated", async () => {
    const code = await makeRestoreCode("cus_ABC123", SECRET, "0");
    expect(code.startsWith("ywb1.")).toBe(true);
    expect(await verifyRestoreCode(code, SECRET)).toEqual({ cid: "cus_ABC123", epoch: "0" });
    expect(await verifyRestoreCode(code, SECRET + "x")).toBeNull();

    // A restore code cannot be used as a session cookie.
    expect(await verifySession(code, SECRET)).toBeNull();
    expect(await verifySession("v1." + code.split(".").slice(1).join("."), SECRET)).toBeNull();

    // A session cookie cannot be used as a restore code.
    const token = await signSession({ cid: "cus_ABC123", sid: "sub_123", plan: "monthly", exp: NOW + 1000 , ep: "0" }, SECRET);
    expect(await verifyRestoreCode(token, SECRET)).toBeNull();
    expect(await verifyRestoreCode("ywb1." + token.split(".").slice(1).join("."), SECRET)).toBeNull();
  });

  it("rejects tampered restore codes and bare emails", async () => {
    const code = await makeRestoreCode("cus_ABC123", SECRET, "0");
    const other = b64urlEncode(new TextEncoder().encode("cus_VICTIM"));
    const cp = code.split(".");
    expect(await verifyRestoreCode("ywb1." + other + "." + cp[2] + "." + cp[3], SECRET)).toBeNull();
    // Legacy three-part codes (no epoch) are no longer accepted.
    expect(await verifyRestoreCode("ywb1." + cp[1] + "." + cp[3], SECRET)).toBeNull();
    expect(await verifyRestoreCode("someone@example.com", SECRET)).toBeNull();
    expect(await verifyRestoreCode("", SECRET)).toBeNull();
  });
});

const routes: [string, Handler, Handler][] = [
  ["checkout", checkoutRoute, checkout],
  ["activate", activateRoute, activate],
  ["status", statusRoute, status],
  ["restore", restoreRoute, restore],
  ["portal", portalRoute, portal],
];

describe("/api/pro/* security guards", () => {
  for (const [name, route] of routes) {
    it(`${name}: rejects non-POST with 405`, async () => {
      const res = await route({ request: new Request(`https://yardworkbuddy.com/api/pro/${name}`, { method: "GET" }), env: ENV });
      expect(res.status).toBe(405);
      expect(res.headers.get("Allow")).toBe("POST");
      expectSecurityHeaders(res);
    });

    it(`${name}: rejects non-JSON with 415`, async () => {
      const res = await route({ request: post(name, "plan=monthly", { "Content-Type": "text/plain" }), env: ENV });
      expect(res.status).toBe(415);
      expectSecurityHeaders(res);
    });

    it(`${name}: rejects cross-site requests with 403`, async () => {
      for (const site of ["cross-site", "same-site", "none"]) {
        const res = await route({ request: post(name, {}, { "Sec-Fetch-Site": site }), env: ENV });
        expect(res.status).toBe(403);
      }
    });

    it(`${name}: rejects bodies over 2 KB with 413`, async () => {
      const res = await route({ request: post(name, { pad: "x".repeat(3000) }), env: ENV });
      expect(res.status).toBe(413);
      expectSecurityHeaders(res);
    });

    it(`${name}: rejects invalid JSON with 400`, async () => {
      const res = await route({ request: post(name, "{bad"), env: ENV });
      expect(res.status).toBe(400);
    });
  }
});

describe("POST /api/pro/checkout", () => {
  it("returns 503 billing_not_configured when secrets are unset", async () => {
    const res = await checkout({ request: post("checkout", { plan: "monthly" }), env: {} });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "billing_not_configured" });
    const noPrice = await checkout({ request: post("checkout", { plan: "annual" }), env: { STRIPE_SECRET_KEY: "sk_test_dummy" } });
    expect(noPrice.status).toBe(503);
  });

  it("rejects an invalid plan with 400", async () => {
    const res = await checkout({ request: post("checkout", { plan: "weekly" }), env: ENV });
    expect(res.status).toBe(400);
  });

  it("creates a subscription Checkout Session with required terms consent", async () => {
    const fetchMock = vi.fn(async () => stripeJson({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await checkout({ request: post("checkout", { plan: "annual" }), env: ENV });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    expectSecurityHeaders(res);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk_test_dummy");
    const form = new URLSearchParams(String(init.body));
    expect(form.get("mode")).toBe("subscription");
    expect(form.get("line_items[0][price]")).toBe("price_annual");
    expect(form.get("line_items[0][quantity]")).toBe("1");
    expect(form.get("consent_collection[terms_of_service]")).toBe("required");
    expect(form.get("allow_promotion_codes")).toBe("true");
    expect(form.get("success_url")).toBe("https://yardworkbuddy.com/pro/?session_id={CHECKOUT_SESSION_ID}");
    expect(form.get("cancel_url")).toBe("https://yardworkbuddy.com/pro/?canceled=1");
  });

  it.each([
    [
      "monthly",
      "Auto-renews at $15/month until canceled. Cancel anytime in Manage Subscription. See [Terms](https://yardworkbuddy.com/terms).",
    ],
    [
      "annual",
      "Auto-renews at $129/year until canceled. Cancel anytime in Manage Subscription. See [Terms](https://yardworkbuddy.com/terms).",
    ],
  ])("sends the exact plan-specific renewal disclosure for the %s plan", async (plan, expected) => {
    const fetchMock = vi.fn(async () => stripeJson({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await checkout({ request: post("checkout", { plan }), env: ENV });
    expect(res.status).toBe(200);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const form = new URLSearchParams(String(init.body));
    expect(form.get("consent_collection[terms_of_service]")).toBe("required");
    expect(form.get("custom_text[terms_of_service_acceptance][message]")).toBe(expected);
    expect(form.get("custom_text[submit][message]")).toBe(expected);
    expect(expected.length).toBeLessThanOrEqual(1200);
    expect(expected).toContain("[Terms](https://yardworkbuddy.com/terms)");
    const customKeys = [...form.keys()].filter((k) => k.startsWith("custom_text")).sort();
    expect(customKeys).toEqual(["custom_text[submit][message]", "custom_text[terms_of_service_acceptance][message]"]);
  });

  it("rejects a checkout URL that is not on checkout.stripe.com and never leaks secrets", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson({ url: "https://evil.example/checkout" })));
    const res = await checkout({ request: post("checkout", { plan: "monthly" }), env: ENV });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("sk_test_dummy");

    vi.stubGlobal("fetch", vi.fn(async () => stripeJson({ error: { message: "secret stack sk_test_dummy" } }, 401)));
    const err = await checkout({ request: post("checkout", { plan: "monthly" }), env: ENV });
    expect(err.status).toBe(502);
    expect(await err.text()).not.toContain("sk_test_dummy");
  });
});

describe("POST /api/pro/activate", () => {
  it("returns 503 when billing secrets are unset or the signing secret is too short", async () => {
    expect((await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: {} })).status).toBe(503);
    const short = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: { ...ENV, PRO_SESSION_SECRET: "short" } });
    expect(short.status).toBe(503);
  });

  it("rejects malformed session ids", async () => {
    for (const sessionId of ["", "cs_abc", "cs_test_../x", "someone@example.com", 42]) {
      const res = await activate({ request: post("activate", { sessionId }), env: ENV });
      expect(res.status).toBe(400);
    }
  });

  it("activates a paid completed session, sets a signed HttpOnly cookie, and returns a restore code", async () => {
    const fetchMock = vi.fn(async () => stripeJson(checkoutSession()));
    vi.stubGlobal("fetch", fetchMock);
    const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.active).toBe(true);
    expect(data.plan).toBe("annual");
    expect(data.currentPeriodEnd).toBe(PERIOD_END);
    expect(await verifyRestoreCode(data.accessCode, SECRET)).toEqual({ cid: "cus_ABC123", epoch: "0" });
    const sc = res.headers.get("Set-Cookie") ?? "";
    expect(sc).toMatch(/^ywb_pro=v1\./);
    for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(sc).toContain(attr);
    expect(sc).toMatch(/Max-Age=\d+/);
    const token = cookieFrom(res).slice("ywb_pro=".length);
    expect(await verifySession(token, SECRET)).toMatchObject({ cid: "cus_ABC123", sid: "sub_123", plan: "annual" });
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain("/v1/checkout/sessions/cs_test_abc123?expand[]=subscription");
  });

  it("supports current_period_end on subscription items", async () => {
    const sub = subscription({ current_period_end: undefined, items: { data: [{ price: { id: "price_monthly" }, current_period_end: PERIOD_END }] } });
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(checkoutSession({ subscription: sub }))));
    const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.currentPeriodEnd).toBe(PERIOD_END);
    expect(data.plan).toBe("monthly");
  });

  it("refuses incomplete or unpaid sessions", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(checkoutSession({ status: "open", payment_status: "unpaid", subscription: subscription({ status: "incomplete" }) }))));
    const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    expect(res.status).toBe(402);
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("accepts a trialing subscription that has not been paid yet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(checkoutSession({ payment_status: "no_payment_required", subscription: subscription({ status: "trialing" }) }))));
    const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    expect(res.status).toBe(200);
  });
});

async function validCookie(): Promise<string> {
  const token = await signSession({ cid: "cus_ABC123", sid: "sub_123", plan: "annual", exp: NOW + 86400 , ep: "0" }, SECRET);
  return `ywb_pro=${token}`;
}

describe("POST /api/pro/status", () => {
  it("returns inactive without a cookie or with a tampered/expired cookie", async () => {
    expect(await (await status({ request: post("status", {}), env: ENV })).json()).toEqual({ active: false });
    const tampered = await status({ request: post("status", {}, {}, "ywb_pro=v1.abc.def"), env: ENV });
    expect(await tampered.json()).toEqual({ active: false });
    const expired = await signSession({ cid: "cus_ABC123", sid: "sub_123", plan: "annual", exp: NOW - 5 , ep: "0" }, SECRET);
    expect(await (await status({ request: post("status", {}, {}, `ywb_pro=${expired}`), env: ENV })).json()).toEqual({ active: false });
  });

  it("returns active for a live active subscription", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(subscription())));
    const res = await status({ request: post("status", {}, {}, await validCookie()), env: ENV });
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.active).toBe(true);
    expect(data.plan).toBe("annual");
    expect(await verifyRestoreCode(data.accessCode, SECRET)).toEqual({ cid: "cus_ABC123", epoch: "0" });
    expectSecurityHeaders(res);
  });

  it("clears the cookie when the subscription is canceled", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(subscription({ status: "canceled" }))));
    const res = await status({ request: post("status", {}, {}, await validCookie()), env: ENV });
    expect(await res.json()).toEqual({ active: false });
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("does not clear the cookie on a temporary Stripe error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson({ error: {} }, 500)));
    const res = await status({ request: post("status", {}, {}, await validCookie()), env: ENV });
    expect(((await res.json()) as { active: boolean }).active).toBe(false);
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });
});

describe("POST /api/pro/restore", () => {
  it("returns 503 when billing is not configured", async () => {
    const res = await restore({ request: post("restore", { accessCode: "x" }), env: {} });
    expect(res.status).toBe(503);
  });

  it("rejects bare emails and invalid codes", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const accessCode of ["someone@example.com", "cus_ABC123", "", 5]) {
      const res = await restore({ request: post("restore", { accessCode }), env: ENV });
      expect(res.status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("restores Pro for a valid code with an active subscription", async () => {
    const code = await makeRestoreCode("cus_ABC123", SECRET, "0");
    const fetchMock = vi.fn(async () => stripeJson({ data: [subscription({ status: "canceled" }), subscription({ id: "sub_456" })] }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await restore({ request: post("restore", { accessCode: code }), env: ENV });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ active: true, plan: "annual", currentPeriodEnd: PERIOD_END });
    expect(res.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain("customer=cus_ABC123");
  });

  it("returns 403 when there is no active Pro subscription", async () => {
    const code = await makeRestoreCode("cus_ABC123", SECRET, "0");
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson({ data: [subscription({ status: "past_due" })] })));
    const res = await restore({ request: post("restore", { accessCode: code }), env: ENV });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ active: false, error: "no_active_subscription" });

    vi.stubGlobal("fetch", vi.fn(async () => stripeJson({ data: [subscription({ items: { data: [{ price: { id: "price_other" } }] } })] })));
    const other = await restore({ request: post("restore", { accessCode: code }), env: ENV });
    expect(other.status).toBe(403);
  });
});

describe("POST /api/pro/portal", () => {
  it("requires a valid cookie", async () => {
    expect((await portal({ request: post("portal", {}), env: ENV })).status).toBe(401);
    expect((await portal({ request: post("portal", {}, {}, "ywb_pro=v1.a.b"), env: ENV })).status).toBe(401);
  });

  it("creates a billing portal session and validates the URL", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("/v1/customers/")) return stripeJson({ id: "cus_ABC123", object: "customer", metadata: {} });
      if (u.includes("/v1/subscriptions/")) return stripeJson(subscription());
      return stripeJson({ url: "https://billing.stripe.com/p/session/abc" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await portal({ request: post("portal", {}, {}, await validCookie()), env: ENV });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://billing.stripe.com/p/session/abc" });
    const portalCall = fetchMock.mock.calls.find((c) => String((c as unknown as [string])[0]).includes("/v1/billing_portal/sessions")) as unknown as [string, RequestInit];
    const form = new URLSearchParams(String(portalCall[1].body));
    expect(form.get("customer")).toBe("cus_ABC123");
    expect(form.get("return_url")).toBe("https://yardworkbuddy.com/pro/");

    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("/v1/customers/")) return stripeJson({ id: "cus_ABC123", object: "customer", metadata: {} });
      if (u.includes("/v1/subscriptions/")) return stripeJson(subscription());
      return stripeJson({ url: "https://evil.example/" });
    }));
    expect((await portal({ request: post("portal", {}, {}, await validCookie()), env: ENV })).status).toBe(502);
  });
});
