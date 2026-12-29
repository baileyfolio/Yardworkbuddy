import {
  clearSessionCookie,
  customerRestoreEpoch,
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
  type ProEnv,
} from "../../_lib/pro";

export const onRequestPost = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  const guard = await guardPost(context.request);
  if (!guard.ok) return guard.response;

  const session = await readSession(context.request, context.env);
  if (!session) return json({ active: false });

  const key = stripeKey(context.env);
  let plan = session.plan;
  let periodEnd: number | null = null;
  let epoch = "0";
  if (key) {
    const result = await stripeRequest(key, "GET", `/v1/subscriptions/${encodeURIComponent(session.sid)}?expand[]=customer`);
    if (result.status === 404 || (result.ok && result.data && !isActiveStatus(result.data.status))) {
      return json({ active: false }, 200, { "Set-Cookie": clearSessionCookie() });
    }
    if (!result.ok || !result.data) {
      // Temporary Stripe failure: do not grant or revoke; report inactive without clearing the cookie.
      return json({ active: false, error: "status_unavailable" }, 200);
    }
    const customer = result.data.customer;
    const cid = typeof customer === "string" ? customer : (customer as { id?: unknown } | null)?.id;
    if (cid !== session.cid) return json({ active: false }, 200, { "Set-Cookie": clearSessionCookie() });
    plan = subscriptionPlan(result.data, context.env) ?? plan;
    periodEnd = subscriptionPeriodEnd(result.data);
    epoch = customerRestoreEpoch(customer);
  }

  const accessCode = await makeRestoreCode(session.cid, sessionSecret(context.env), epoch);
  return json({ active: true, plan, currentPeriodEnd: periodEnd, accessCode });
};

export const onRequest = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  if (context.request.method === "POST") return onRequestPost(context);
  return methodNotAllowed();
};
