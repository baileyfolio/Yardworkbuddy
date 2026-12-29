import {
  SUBSCRIPTION_ID_RE,
  cookieExpiry,
  customerRestoreEpoch,
  guardPost,
  isActiveStatus,
  json,
  methodNotAllowed,
  nowSec,
  sessionCookie,
  sessionSecret,
  signSession,
  stripeKey,
  stripeRequest,
  subscriptionPeriodEnd,
  subscriptionPlan,
  verifyRestoreCode,
  type Plan,
  type ProEnv,
} from "../../_lib/pro";

export const onRequestPost = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  const guard = await guardPost(context.request);
  if (!guard.ok) return guard.response;

  const key = stripeKey(context.env);
  const secret = sessionSecret(context.env);
  if (!key || !secret) return json({ active: false, error: "billing_not_configured" }, 503);

  // Verify the HMAC before any Stripe call, so forged codes never reach Stripe.
  const claims = await verifyRestoreCode(guard.body.accessCode, secret);
  if (!claims) return json({ active: false, error: "invalid_access_code" }, 400);
  const cid = claims.cid;

  const result = await stripeRequest(key, "GET", `/v1/subscriptions?customer=${encodeURIComponent(cid)}&status=all&limit=10&expand[]=data.customer`);
  if (!result.ok || !result.data) return json({ active: false, error: "restore_unavailable" }, 502);

  // Per-customer revocation: the epoch embedded in the code must match the customer's live epoch.
  // Prefer the expanded customer on the listed subscriptions; otherwise fetch the customer directly.
  const listed = Array.isArray(result.data.data) ? (result.data.data as unknown[]) : [];
  let customerObj: unknown = null;
  for (const item of listed) {
    const c = typeof item === "object" && item !== null ? (item as { customer?: unknown }).customer : null;
    if (typeof c === "object" && c !== null && (c as { id?: unknown }).id === cid) {
      customerObj = c;
      break;
    }
  }
  if (customerObj === null) {
    const customerResult = await stripeRequest(key, "GET", `/v1/customers/${encodeURIComponent(cid)}`);
    if (!customerResult.ok || !customerResult.data) return json({ active: false, error: "restore_unavailable" }, 502);
    customerObj = customerResult.data;
  }
  if ((customerObj as { deleted?: unknown }).deleted === true) return json({ active: false, error: "no_active_subscription" }, 403);
  if (claims.epoch !== customerRestoreEpoch(customerObj)) {
    return json({ active: false, error: "access_code_revoked" }, 403);
  }

  const list = Array.isArray(result.data.data) ? (result.data.data as unknown[]) : [];
  let chosen: Record<string, unknown> | null = null;
  let chosenPlan: Plan | null = null;
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const sub = item as Record<string, unknown>;
    if (!isActiveStatus(sub.status)) continue;
    if (typeof sub.id !== "string" || !SUBSCRIPTION_ID_RE.test(sub.id)) continue;
    const customer = typeof sub.customer === "string" ? sub.customer : (sub.customer as { id?: unknown } | null)?.id;
    if (customer !== undefined && customer !== cid) continue;
    const plan = subscriptionPlan(sub, context.env);
    // Prefer a subscription on a configured Pro price; accept another active subscription only if no prices are configured.
    if (plan) {
      chosen = sub;
      chosenPlan = plan;
      break;
    }
    if (!chosen && !context.env.STRIPE_PRICE_MONTHLY && !context.env.STRIPE_PRICE_ANNUAL) {
      chosen = sub;
      chosenPlan = "monthly";
    }
  }
  if (!chosen || !chosenPlan) return json({ active: false, error: "no_active_subscription" }, 403);

  const periodEnd = subscriptionPeriodEnd(chosen);
  const now = nowSec();
  const exp = cookieExpiry(periodEnd, now);
  const token = await signSession({ cid, sid: chosen.id as string, plan: chosenPlan, exp }, secret);
  return json({ active: true, plan: chosenPlan, currentPeriodEnd: periodEnd }, 200, { "Set-Cookie": sessionCookie(token, exp - now) });
};

export const onRequest = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  if (context.request.method === "POST") return onRequestPost(context);
  return methodNotAllowed();
};
