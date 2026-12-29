import { SITE_URL, guardPost, isPlan, pricesConfigured, json, methodNotAllowed, priceForPlan, stripeKey, stripeRequest, type Plan, type ProEnv } from "../../_lib/pro";

export const onRequestPost = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  const guard = await guardPost(context.request);
  if (!guard.ok) return guard.response;

  const plan = guard.body.plan;
  if (!isPlan(plan)) return json({ error: "invalid_plan" }, 400);

  const key = stripeKey(context.env);
  const price = priceForPlan(context.env, plan as Plan);
  if (!key || !price || !pricesConfigured(context.env)) return json({ error: "billing_not_configured" }, 503);

  const form = new URLSearchParams();
  form.set("mode", "subscription");
  form.set("line_items[0][price]", price);
  form.set("line_items[0][quantity]", "1");
  form.set("consent_collection[terms_of_service]", "required");
  form.set("allow_promotion_codes", "true");
  form.set("success_url", `${SITE_URL}/pro/?session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", `${SITE_URL}/pro/?canceled=1`);
  form.set("metadata[plan]", plan);
  form.set("subscription_data[metadata][plan]", plan);

  const result = await stripeRequest(key, "POST", "/v1/checkout/sessions", form);
  const url = result.data?.url;
  if (!result.ok || typeof url !== "string" || !url.startsWith("https://checkout.stripe.com/")) {
    return json({ error: "checkout_unavailable" }, 502);
  }
  return json({ url });
};

export const onRequest = async (context: { request: Request; env: ProEnv }): Promise<Response> => {
  if (context.request.method === "POST") return onRequestPost(context);
  return methodNotAllowed();
};
