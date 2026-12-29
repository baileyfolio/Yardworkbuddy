import { SITE_URL, guardPost, isPlan, pricesConfigured, json, methodNotAllowed, priceForPlan, stripeKey, stripeRequest, type Plan, type ProEnv } from "../../_lib/pro";

/** Plan-specific renewal disclosure, shown on /pro next to the plan buttons. Stripe rejects custom_text while Managed Payments is on, so it is not sent to Checkout. */
export const RENEWAL_TEXT: Record<Plan, string> = {
  monthly:
    "Auto-renews at $15/month until canceled. Cancel anytime in Manage Subscription. See [Terms](https://yardworkbuddy.com/terms).",
  annual:
    "Auto-renews at $129/year until canceled. Cancel anytime in Manage Subscription. See [Terms](https://yardworkbuddy.com/terms).",
};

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
  // No custom_text: Stripe rejects it when Managed Payments (Link, LLC as merchant of record) is enabled.
  // The auto-renewal disclosure is shown on /pro beside the plan buttons, and Terms acceptance is still required.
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
