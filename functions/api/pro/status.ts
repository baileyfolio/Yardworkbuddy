import {
  clearSessionCookie,
  customerRestoreEpoch,
  epochMatches,
  guardPost,
  isActiveStatus,
  json,
  makeRestoreCode,
  methodNotAllowed,
  readSession,
  sessionSecret,
  stripeKey,
  stripeRequest,
  subscriptionPeriodEnd,
  subscriptionPlan,
  pricesConfigured,
  type ProEnv,
} from "../../_lib/pro";

export const onRequestPost = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  const guard = await guardPost(context.request);
  if (!guard.ok) return guard.response;

  const session = await readSession(context.request, context.env);
  if (!session) return json({ active: false });

  const key = stripeKey(context.env);
  // Without live Stripe data the epoch cannot be checked, so fail closed.
  if (!key || !pricesConfigured(context.env)) return json({ active: false });
  let plan = session.plan;
  let periodEnd: number | null = null;
  {
    const result = await stripeRequest(key, "GET", `/v1/subscriptions/${encodeURIComponent(session.sid)}?expand[]=customer`);
    if (result.status === 404 || (result.ok && result.data && !isActiveStatus(result.data.status))) {
      return json({ active: false }, 200, { "Set-Cookie": clearSessionCookie() });
    }
    if (!result.ok || !result.data) {
      // Temporary Stripe failure: do not grant or revoke; report inactive without clearing the cookie.
      return json({ active: false, error: "status_unavailable" }, 200);
    }
    // The subscription itself must be on a configured Pro price.
    const livePlan = subscriptionPlan(result.data, context.env);
    if (!livePlan) return json({ active: false }, 200, { "Set-Cookie": clearSessionCookie() });
    plan = livePlan;
    periodEnd = subscriptionPeriodEnd(result.data);

    let customer: unknown = result.data.customer;
    const cid = typeof customer === "string" ? customer : (customer as { id?: unknown } | null)?.id;
    if (cid !== session.cid) return json({ active: false }, 200, { "Set-Cookie": clearSessionCookie() });
    if (typeof customer === "string") {
      const cr = await stripeRequest(key, "GET", "/v1/customers/" + encodeURIComponent(session.cid));
      if (!cr.ok || !cr.data) return json({ active: false, error: "status_unavailable" }, 200);
      customer = cr.data;
    }
    // Revocation: bumping the customer's epoch ends sessions issued under an older epoch.
    const liveEpoch = customerRestoreEpoch(customer);
    if (liveEpoch === null || !epochMatches(session.ep, liveEpoch)) {
      return json({ active: false }, 200, { "Set-Cookie": clearSessionCookie() });
    }
    const accessCode = await makeRestoreCode(session.cid, sessionSecret(context.env), liveEpoch);
    return json({ active: true, plan, currentPeriodEnd: periodEnd, accessCode });
  }
};

export const onRequest = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  if (context.request.method === "POST") return onRequestPost(context);
  return methodNotAllowed();
};
