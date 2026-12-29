import {
  SITE_URL,
  clearSessionCookie,
  customerRestoreEpoch,
  epochMatches,
  guardPost,
  isActiveStatus,
  json,
  methodNotAllowed,
  readSession,
  stripeKey,
  stripeRequest,
  subscriptionPlan,
  pricesConfigured,
  type ProEnv,
} from "../../_lib/pro";

export const onRequestPost = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  const guard = await guardPost(context.request);
  if (!guard.ok) return guard.response;

  const session = await readSession(context.request, context.env);
  if (!session) return json({ error: "unauthorized" }, 401);

  const key = stripeKey(context.env);
  if (!key || !pricesConfigured(context.env)) return json({ error: "billing_not_configured" }, 503);

  // Revocation check: the session's epoch must match the customer's live epoch.
  const cr = await stripeRequest(key, "GET", "/v1/customers/" + encodeURIComponent(session.cid));
  if (!cr.ok || !cr.data) return json({ error: "portal_unavailable" }, 502);
  const liveEpoch = customerRestoreEpoch(cr.data);
  if (liveEpoch === null || !epochMatches(session.ep, liveEpoch)) {
    return json({ error: "unauthorized" }, 401, { "Set-Cookie": clearSessionCookie() });
  }

  // The session's subscription must still be an active Pro subscription.
  const sr = await stripeRequest(key, "GET", "/v1/subscriptions/" + encodeURIComponent(session.sid));
  if (!sr.ok || !sr.data) return json({ error: sr.status === 404 ? "unauthorized" : "portal_unavailable" }, sr.status === 404 ? 401 : 502, sr.status === 404 ? { "Set-Cookie": clearSessionCookie() } : {});
  const subCustomer = typeof sr.data.customer === "string" ? sr.data.customer : (sr.data.customer as { id?: unknown } | null)?.id;
  if (!isActiveStatus(sr.data.status) || subCustomer !== session.cid || !subscriptionPlan(sr.data, context.env)) {
    return json({ error: "unauthorized" }, 401, { "Set-Cookie": clearSessionCookie() });
  }

  const form = new URLSearchParams();
  form.set("customer", session.cid);
  form.set("return_url", `${SITE_URL}/pro/`);
  const result = await stripeRequest(key, "POST", "/v1/billing_portal/sessions", form);
  const url = result.data?.url;
  if (!result.ok || typeof url !== "string" || !url.startsWith("https://billing.stripe.com/")) {
    return json({ error: "portal_unavailable" }, 502);
  }
  return json({ url });
};

export const onRequest = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  if (context.request.method === "POST") return onRequestPost(context);
  return methodNotAllowed();
};
