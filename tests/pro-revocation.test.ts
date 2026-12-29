import { afterEach, describe, expect, it, vi } from "vitest";
import {
  b64urlEncode,
  customerRestoreEpoch,
  makeRestoreCode,
  normalizeRestoreEpoch,
  signSession,
  verifySession,
  type ProEnv,
} from "../functions/_lib/pro";
import { onRequestPost as status } from "../functions/api/pro/status";
import { onRequestPost as portal } from "../functions/api/pro/portal";
import { onRequestPost as restore } from "../functions/api/pro/restore";
import { onRequestPost as checkout } from "../functions/api/pro/checkout";

const SECRET = "test-secret-".padEnd(48, "x");
const ENV: ProEnv = {
  STRIPE_SECRET_KEY: "sk_test_dummy",
  STRIPE_PRICE_MONTHLY: "price_monthly",
  STRIPE_PRICE_ANNUAL: "price_annual",
  PRO_SESSION_SECRET: SECRET,
};
const NOW = Math.floor(Date.now() / 1000);

function post(path: string, body: unknown, cookie?: string): Request {
  const h: Record<string, string> = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" };
  if (cookie) h.Cookie = cookie;
  return new Request("https://yardworkbuddy.com/api/pro/" + path, { method: "POST", headers: h, body: JSON.stringify(body) });
}
const stripeJson = (data: unknown, s = 200) => new Response(JSON.stringify(data), { status: s, headers: { "Content-Type": "application/json" } });
const customer = (epoch?: unknown) => ({ id: "cus_ABC123", object: "customer", metadata: epoch === undefined ? {} : { ywb_restore_epoch: epoch } });
const subscription = (over: Record<string, unknown> = {}) => ({
  id: "sub_123",
  status: "active",
  customer: customer(),
  current_period_end: NOW + 86400 * 10,
  items: { data: [{ price: { id: "price_monthly" } }] },
  ...over,
});

async function cookie(ep?: string): Promise<string> {
  const payload = { cid: "cus_ABC123", sid: "sub_123", plan: "monthly" as const, exp: NOW + 86400, ep: ep ?? "0" };
  return "ywb_pro=" + (await signSession(payload, SECRET));
}

/** Sign an arbitrary payload object (to craft sessions missing ep). */
async function rawCookie(payload: Record<string, unknown>): Promise<string> {
  const enc = new TextEncoder();
  const body = b64urlEncode(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("ywb-session-v1:" + body)));
  return "ywb_pro=v1." + body + "." + b64urlEncode(sig);
}

function stripeRoutes(epoch?: unknown, sub: Record<string, unknown> = subscription()) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes("/v1/customers/")) return stripeJson(customer(epoch));
    if (u.includes("/v1/subscriptions?")) return stripeJson({ data: [subscription({ customer: customer(epoch) })] });
    if (u.includes("/v1/subscriptions/")) return stripeJson({ ...sub, customer: typeof sub.customer === "string" ? sub.customer : epoch === undefined ? sub.customer : customer(epoch) });
    if (u.includes("/v1/billing_portal/sessions")) return stripeJson({ url: "https://billing.stripe.com/p/session/abc" });
    return stripeJson({}, 404);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("session epoch", () => {
  it("round-trips ep and rejects sessions with missing or invalid ep", async () => {
    const token = (await cookie("4")).slice("ywb_pro=".length);
    expect(await verifySession(token, SECRET)).toMatchObject({ ep: "4" });
    const missing = (await rawCookie({ cid: "cus_ABC123", sid: "sub_123", plan: "monthly", exp: NOW + 86400 })).slice("ywb_pro=".length);
    expect(await verifySession(missing, SECRET)).toBeNull();
    const invalid = (await rawCookie({ cid: "cus_ABC123", sid: "sub_123", plan: "monthly", exp: NOW + 86400, ep: "bad epoch!" })).slice("ywb_pro=".length);
    expect(await verifySession(invalid, SECRET)).toBeNull();
  });

  it("status treats a cookie without ep as inactive", async () => {
    const f = stripeRoutes();
    vi.stubGlobal("fetch", f);
    const c = await rawCookie({ cid: "cus_ABC123", sid: "sub_123", plan: "monthly", exp: NOW + 86400 });
    const res = await status({ request: post("status", {}, c), env: ENV });
    expect(await res.json()).toEqual({ active: false });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("revocation ends sessions", () => {
  it("status returns active while the epoch matches", async () => {
    vi.stubGlobal("fetch", stripeRoutes("1"));
    const res = await status({ request: post("status", {}, await cookie("1")), env: ENV });
    expect(((await res.json()) as { active: boolean }).active).toBe(true);
  });

  it("status returns active:false, clears the cookie, and returns no code after the epoch is bumped", async () => {
    vi.stubGlobal("fetch", stripeRoutes("1"));
    const res = await status({ request: post("status", {}, await cookie("0")), env: ENV });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ active: false });
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("status fetches the customer when the subscription does not expand it", async () => {
    const f = stripeRoutes("1", subscription({ customer: "cus_ABC123" }));
    vi.stubGlobal("fetch", f);
    const res = await status({ request: post("status", {}, await cookie("0")), env: ENV });
    expect(await res.json()).toEqual({ active: false });
    expect(f.mock.calls.some((c) => String(c[0]).includes("/v1/customers/cus_ABC123"))).toBe(true);
  });

  it("status ends the session when the subscription is not on a Pro price", async () => {
    vi.stubGlobal("fetch", stripeRoutes(undefined, subscription({ items: { data: [{ price: { id: "price_other" } }] } })));
    const res = await status({ request: post("status", {}, await cookie("0")), env: ENV });
    expect(await res.json()).toEqual({ active: false });
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("portal allows a matching epoch and rejects a mismatched epoch with 401 and clears the cookie", async () => {
    vi.stubGlobal("fetch", stripeRoutes("2"));
    const ok = await portal({ request: post("portal", {}, await cookie("2")), env: ENV });
    expect(ok.status).toBe(200);

    const f = stripeRoutes("2");
    vi.stubGlobal("fetch", f);
    const res = await portal({ request: post("portal", {}, await cookie("1")), env: ENV });
    expect(res.status).toBe(401);
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(f.mock.calls.some((c) => String(c[0]).includes("/v1/billing_portal/sessions"))).toBe(false);
  });
});

describe("price configuration is required", () => {
  it("checkout, restore require both price ids", async () => {
    const partial = { STRIPE_SECRET_KEY: "sk_test_dummy", PRO_SESSION_SECRET: SECRET, STRIPE_PRICE_MONTHLY: "price_monthly" };
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const c = await checkout({ request: post("checkout", { plan: "monthly" }), env: partial });
    expect(c.status).toBe(503);
    const code = await makeRestoreCode("cus_ABC123", SECRET, "0");
    const r = await restore({ request: post("restore", { accessCode: code }), env: partial });
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ active: false, error: "billing_not_configured" });
    expect(f).not.toHaveBeenCalled();
  });

  it("restore rejects an active subscription that is not on a Pro price", async () => {
    const code = await makeRestoreCode("cus_ABC123", SECRET, "0");
    const other = subscription({ customer: customer(), items: { data: [{ price: { id: "price_other" } }] } });
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson({ data: [other] })));
    const res = await restore({ request: post("restore", { accessCode: code }), env: ENV });
    expect(res.status).toBe(403);
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });
});

describe("invalid epoch metadata fails closed", () => {
  it("treats present-but-invalid values as never matching", () => {
    expect(normalizeRestoreEpoch(undefined)).toBe("0");
    expect(normalizeRestoreEpoch(null)).toBe("0");
    expect(normalizeRestoreEpoch("")).toBeNull();
    expect(normalizeRestoreEpoch("bad epoch!")).toBeNull();
    expect(normalizeRestoreEpoch(-1)).toBeNull();
    expect(normalizeRestoreEpoch(true)).toBeNull();
    expect(customerRestoreEpoch(customer("oops!"))).toBeNull();
    expect(customerRestoreEpoch({ id: "cus_ABC123", deleted: true })).toBeNull();
  });

  it("status and restore deny access when the customer epoch metadata is invalid", async () => {
    vi.stubGlobal("fetch", stripeRoutes("oops!"));
    const s = await status({ request: post("status", {}, await cookie("0")), env: ENV });
    expect(await s.json()).toEqual({ active: false });
    expect(s.headers.get("Set-Cookie")).toContain("Max-Age=0");

    const code = await makeRestoreCode("cus_ABC123", SECRET, "0");
    vi.stubGlobal("fetch", stripeRoutes("oops!"));
    const r = await restore({ request: post("restore", { accessCode: code }), env: ENV });
    expect(r.status).toBe(403);
  });
});
