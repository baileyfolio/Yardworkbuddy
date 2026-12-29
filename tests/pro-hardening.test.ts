import { afterEach, describe, expect, it, vi } from "vitest";
import { customerRestoreEpoch, makeRestoreCode, normalizeRestoreEpoch, verifyRestoreCode, type ProEnv } from "../functions/_lib/pro";
import { onRequestPost as activate } from "../functions/api/pro/activate";
import { onRequestPost as restore } from "../functions/api/pro/restore";
import { onRequestPost as status } from "../functions/api/pro/status";
import { signSession } from "../functions/_lib/pro";
import { isLogoDimensionSafe } from "../src/lib/quote";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SECRET = "test-secret-".padEnd(48, "x");
const ENV: ProEnv = {
  STRIPE_SECRET_KEY: "sk_test_dummy",
  STRIPE_PRICE_MONTHLY: "price_monthly",
  STRIPE_PRICE_ANNUAL: "price_annual",
  PRO_SESSION_SECRET: SECRET,
};
const NOW = Math.floor(Date.now() / 1000);
const PERIOD_END = NOW + 20 * 86400;

function post(path: string, body: unknown, cookie?: string): Request {
  const h: Record<string, string> = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" };
  if (cookie) h.Cookie = cookie;
  return new Request("https://yardworkbuddy.com/api/pro/" + path, { method: "POST", headers: h, body: JSON.stringify(body) });
}
const stripeJson = (data: unknown, s = 200) => new Response(JSON.stringify(data), { status: s, headers: { "Content-Type": "application/json" } });

const customer = (epoch?: string, id = "cus_ABC123") => ({ id, object: "customer", metadata: epoch === undefined ? {} : { ywb_restore_epoch: epoch } });
const subscription = (over: Record<string, unknown> = {}) => ({
  id: "sub_123",
  status: "active",
  customer: "cus_ABC123",
  current_period_end: PERIOD_END,
  items: { data: [{ price: { id: "price_annual" } }] },
  ...over,
});
const session = (over: Record<string, unknown> = {}) => ({
  id: "cs_test_abc123",
  created: Math.floor(Date.now() / 1000) - 60,
  mode: "subscription",
  status: "complete",
  payment_status: "paid",
  customer: customer(),
  subscription: subscription(),
  metadata: { plan: "annual" },
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe("activate: subscription presence, ownership, and Pro price", () => {
  it("expands both subscription and customer", async () => {
    const f = vi.fn(async () => stripeJson(session()));
    vi.stubGlobal("fetch", f);
    await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    const url = String((f.mock.calls[0] as unknown as [string])[0]);
    expect(url).toContain("expand[]=subscription");
    expect(url).toContain("expand[]=customer");
  });

  it("rejects a checkout session whose subscription is not expanded (402)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(session({ subscription: "sub_123" }))));
    const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    expect(res.status).toBe(402);
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("rejects when the subscription belongs to a different customer (402), string or expanded", async () => {
    for (const subCustomer of ["cus_OTHER", { id: "cus_OTHER" }, null]) {
      vi.stubGlobal("fetch", vi.fn(async () => stripeJson(session({ subscription: subscription({ customer: subCustomer }) }))));
      const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
      expect(res.status).toBe(402);
      expect(((await res.json()) as { error: string }).error).toBe("subscription_mismatch");
    }
  });

  it("accepts an expanded subscription customer matching the session customer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(session({ subscription: subscription({ customer: { id: "cus_ABC123" } }) }))));
    const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    expect(res.status).toBe(200);
  });

  it("rejects a subscription on a non-Pro price when Pro prices are configured (402)", async () => {
    const other = subscription({ items: { data: [{ price: { id: "price_other_product" } }] } });
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(session({ subscription: other }))));
    const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: string }).error).toBe("not_pro_subscription");
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("returns 503 billing_not_configured when Pro prices are not configured", async () => {
    const other = subscription({ items: { data: [{ price: { id: "price_other_product" } }] } });
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(session({ subscription: other }))));
    const f = vi.fn(async () => stripeJson(session({ subscription: other })));
    vi.stubGlobal("fetch", f);
    for (const env of [
      { STRIPE_SECRET_KEY: "sk_test_dummy", PRO_SESSION_SECRET: SECRET },
      { STRIPE_SECRET_KEY: "sk_test_dummy", PRO_SESSION_SECRET: SECRET, STRIPE_PRICE_MONTHLY: "price_monthly" },
      { STRIPE_SECRET_KEY: "sk_test_dummy", PRO_SESSION_SECRET: SECRET, STRIPE_PRICE_ANNUAL: "price_annual" },
    ]) {
      const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "billing_not_configured" });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("mints the restore code with the customer's live epoch", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stripeJson(session({ customer: customer("3") }))));
    const res = await activate({ request: post("activate", { sessionId: "cs_test_abc123" }), env: ENV });
    const data = (await res.json()) as { accessCode: string };
    expect(await verifyRestoreCode(data.accessCode, SECRET)).toEqual({ cid: "cus_ABC123", epoch: "3" });
  });
});

describe("per-customer restore code revocation", () => {
  it("normalizes epochs and reads customer metadata", () => {
    expect(normalizeRestoreEpoch(undefined)).toBe("0");
    expect(normalizeRestoreEpoch("bad epoch!")).toBeNull();
    expect(normalizeRestoreEpoch(2)).toBe("2");
    expect(customerRestoreEpoch(customer())).toBe("0");
    expect(customerRestoreEpoch(customer("1"))).toBe("1");
    expect(customerRestoreEpoch("cus_ABC123")).toBeNull();
  });

  it("binds the epoch into the signature", async () => {
    const c0 = await makeRestoreCode("cus_ABC123", SECRET, "0");
    const c1 = await makeRestoreCode("cus_ABC123", SECRET, "1");
    expect(c0.split(".")).toHaveLength(4);
    expect(await verifyRestoreCode(c0, SECRET)).toEqual({ cid: "cus_ABC123", epoch: "0" });
    // Swapping the epoch segment invalidates the signature.
    const p1 = c1.split(".");
    const p0 = c0.split(".");
    expect(await verifyRestoreCode([p1[0], p1[1], p1[2], p0[3]].join("."), SECRET)).toBeNull();
  });

  function stripeWith(epoch: string | undefined) {
    return vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("/v1/customers/")) return stripeJson(customer(epoch));
      return stripeJson({ data: [subscription({ customer: customer(epoch) })] });
    });
  }

  it("accepts an epoch-0 code, rejects it with 403 after the epoch is bumped to 1, and accepts a re-minted epoch-1 code", async () => {
    const code0 = await makeRestoreCode("cus_ABC123", SECRET, "0");

    vi.stubGlobal("fetch", stripeWith(undefined));
    const ok0 = await restore({ request: post("restore", { accessCode: code0 }), env: ENV });
    expect(ok0.status).toBe(200);
    expect(ok0.headers.get("Set-Cookie")).toContain("ywb_pro=");

    vi.stubGlobal("fetch", stripeWith("1"));
    const revoked = await restore({ request: post("restore", { accessCode: code0 }), env: ENV });
    expect(revoked.status).toBe(403);
    expect(await revoked.json()).toEqual({ active: false, error: "access_code_revoked" });
    expect(revoked.headers.get("Set-Cookie")).toBeNull();

    const code1 = await makeRestoreCode("cus_ABC123", SECRET, "1");
    vi.stubGlobal("fetch", stripeWith("1"));
    const ok1 = await restore({ request: post("restore", { accessCode: code1 }), env: ENV });
    expect(ok1.status).toBe(200);
  });

  it("fetches the customer directly when subscriptions do not expand it", async () => {
    const code0 = await makeRestoreCode("cus_ABC123", SECRET, "0");
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("/v1/customers/") ? stripeJson(customer("1")) : stripeJson({ data: [subscription()] }),
    );
    vi.stubGlobal("fetch", f);
    const res = await restore({ request: post("restore", { accessCode: code0 }), env: ENV });
    expect(res.status).toBe(403);
    expect(f.mock.calls.some((c) => String(c[0]).includes("/v1/customers/cus_ABC123"))).toBe(true);
  });

  it("rejects forged codes before calling Stripe", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const code = await makeRestoreCode("cus_ABC123", SECRET, "0");
    const parts = code.split(".");
    const forged = [parts[0], parts[1], parts[2], "A".repeat(43)].join(".");
    for (const accessCode of [forged, "someone@example.com", code + ".x"]) {
      const res = await restore({ request: post("restore", { accessCode }), env: ENV });
      expect(res.status).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("status returns a restore code carrying the live epoch from the expanded customer", async () => {
    const token = await signSession({ cid: "cus_ABC123", sid: "sub_123", plan: "annual", exp: NOW + 86400 , ep: "2" }, SECRET);
    const f = vi.fn(async () => stripeJson(subscription({ customer: customer("2") })));
    vi.stubGlobal("fetch", f);
    const res = await status({ request: post("status", {}, "ywb_pro=" + token), env: ENV });
    const data = (await res.json()) as { active: boolean; accessCode: string };
    expect(data.active).toBe(true);
    expect(await verifyRestoreCode(data.accessCode, SECRET)).toEqual({ cid: "cus_ABC123", epoch: "2" });
    expect(String((f.mock.calls[0] as unknown as [string])[0])).toContain("expand[]=customer");
  });
});

describe("logo dimension guard", () => {
  it("rejects oversized or invalid source dimensions", () => {
    expect(isLogoDimensionSafe(8000, 8000)).toBe(true);
    expect(isLogoDimensionSafe(400, 160)).toBe(true);
    expect(isLogoDimensionSafe(8001, 100)).toBe(false);
    expect(isLogoDimensionSafe(100, 8001)).toBe(false);
    expect(isLogoDimensionSafe(0, 100)).toBe(false);
    expect(isLogoDimensionSafe(100, 0)).toBe(false);
    expect(isLogoDimensionSafe(Number.NaN, 100)).toBe(false);
  });

  it("checks dimensions before drawing to canvas", () => {
    const src = readFileSync(join(__dirname, "../src/pro.ts"), "utf8");
    const guard = src.indexOf("isLogoDimensionSafe(img.naturalWidth, img.naturalHeight)");
    const encode = src.indexOf("encodeLogo(img, kind)");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(encode);
  });
});
