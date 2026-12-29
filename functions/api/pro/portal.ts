import { SITE_URL, guardPost, json, methodNotAllowed, readSession, stripeKey, stripeRequest, type ProEnv } from "../../_lib/pro";

export const onRequestPost = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  const guard = await guardPost(context.request);
  if (!guard.ok) return guard.response;

  const session = await readSession(context.request, context.env);
  if (!session) return json({ error: "unauthorized" }, 401);

  const key = stripeKey(context.env);
  if (!key) return json({ error: "billing_not_configured" }, 503);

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
