import {
  CHECKOUT_SESSION_ID_RE,
  CUSTOMER_ID_RE,
  SUBSCRIPTION_ID_RE,
  cookieExpiry,
  customerRestoreEpoch,
  guardPost,
  idOf,
  isActiveStatus,
  isPlan,
  json,
  makeRestoreCode,
  methodNotAllowed,
  nowSec,
  sessionCookie,
  sessionSecret,
  signSession,
  stripeKey,
  stripeRequest,
  subscriptionPeriodEnd,
  subscriptionPlan,
  priceForPlan,
  type Plan,
  type ProEnv,
} from "../../_lib/pro";

export const onRequestPost = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  const guard = await guardPost(context.request);
  if (!guard.ok) return guard.response;

  const sessionId = guard.body.sessionId;
  if (typeof sessionId !== "string" || sessionId.length > 255 || !CHECKOUT_SESSION_ID_RE.test(sessionId)) {
    return json({ error: "invalid_session" }, 400);
  }

  const key = stripeKey(context.env);
  const secret = sessionSecret(context.env);
  if (!key || !secret) return json({ error: "billing_not_configured" }, 503);

  const result = await stripeRequest(key, "GET", `/v1/checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=subscription&expand[]=customer`);
  if (!result.ok || !result.data) {
    return json({ error: result.status === 404 ? "session_not_found" : "activation_unavailable" }, result.status === 404 ? 404 : 502);
  }
  const s = result.data;
  const subObj = typeof s.subscription === "object" && s.subscription !== null ? (s.subscription as Record<string, unknown>) : null;
  const subStatus = subObj?.status;
  const complete = s.status === "complete";
  const paid = s.payment_status === "paid" || isActiveStatus(subStatus);
  const cid = idOf(s.customer);
  const sid = idOf(s.subscription);
  if (!complete || !paid || s.mode !== "subscription" || !cid || !sid || !CUSTOMER_ID_RE.test(cid) || !SUBSCRIPTION_ID_RE.test(sid)) {
    return json({ active: false, error: "payment_not_complete" }, 402);
  }
  // The subscription must be expanded, belong to this customer, and be active.
  if (!subObj) return json({ active: false, error: "subscription_unavailable" }, 402);
  const subCustomer = idOf(subObj.customer);
  if (!subCustomer || subCustomer !== cid) return json({ active: false, error: "subscription_mismatch" }, 402);
  if (!isActiveStatus(subStatus)) {
    return json({ active: false, error: "subscription_inactive" }, 402);
  }

  // When Pro prices are configured, the subscription must be on one of them, so another
  // product on the same Stripe account cannot unlock Pro.
  const pricesConfigured = Boolean(priceForPlan(context.env, "monthly") || priceForPlan(context.env, "annual"));
  const matchedPlan = subscriptionPlan(subObj, context.env);
  if (pricesConfigured && !matchedPlan) return json({ active: false, error: "not_pro_subscription" }, 402);

  const metaPlan = (s.metadata as Record<string, unknown> | undefined)?.plan;
  const plan: Plan = matchedPlan ?? (isPlan(metaPlan) ? metaPlan : "monthly");
  const periodEnd = subscriptionPeriodEnd(subObj);
  const now = nowSec();
  const exp = cookieExpiry(periodEnd, now);
  const token = await signSession({ cid, sid, plan, exp }, secret);
  // customer is expanded above, so the live revocation epoch needs no extra Stripe call.
  const accessCode = await makeRestoreCode(cid, secret, customerRestoreEpoch(s.customer));

  return json({ active: true, plan, currentPeriodEnd: periodEnd, accessCode }, 200, { "Set-Cookie": sessionCookie(token, exp - now) });
};

export const onRequest = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  if (context.request.method === "POST") return onRequestPost(context);
  return methodNotAllowed();
};
