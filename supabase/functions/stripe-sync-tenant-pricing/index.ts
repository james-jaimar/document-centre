import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { monthlyMinorUnits, stripePriceMatchesPlan } from "../_shared/subscription-pricing.ts";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

  const supabaseUser = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user } } = await supabaseUser.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const { data: platformRole } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .eq("role", "platform_admin")
    .maybeSingle();
  if (!platformRole) return json({ error: "Forbidden — platform admin only" }, 403);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  if (!stripeKey) return json({ error: "Stripe is not configured" }, 500);
  const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });

  const { data: plans, error: plansError } = await admin
    .from("platform_pricing_plans")
    .select("id, plan_slug, plan_name, price, stripe_price_id, region:platform_pricing_regions(region_code,currency_code)")
    .eq("scope", "tenant")
    .in("plan_slug", ["core", "multi_branch"])
    .order("sort_order");
  if (plansError) return json({ error: plansError.message }, 500);

  const results: Array<Record<string, unknown>> = [];

  for (const plan of plans ?? []) {
    const region = Array.isArray((plan as any).region) ? (plan as any).region[0] : (plan as any).region;
    const currency = String(region?.currency_code ?? "").toLowerCase();
    const amount = Number((plan as any).price);
    const label = `${(plan as any).plan_name} (${region?.region_code ?? currency.toUpperCase()})`;

    try {
      if (!currency || !Number.isFinite(amount)) throw new Error("Missing region currency or plan price");

      let productId: string | null = null;
      const currentPriceId = (plan as any).stripe_price_id as string | null;
      if (currentPriceId) {
        const current = await stripe.prices.retrieve(currentPriceId);
        productId = typeof current.product === "string" ? current.product : current.product.id;
        if (stripePriceMatchesPlan(current as any, amount, currency)) {
          results.push({ plan: label, status: "unchanged", price_id: current.id });
          continue;
        }
      }

      if (!productId) {
        const product = await stripe.products.create({
          name: `${(plan as any).plan_name} subscription`,
          metadata: {
            plan_slug: (plan as any).plan_slug,
            region_code: region?.region_code ?? "",
          },
        }, { idempotencyKey: `tenant-plan-product-${(plan as any).id}` });
        productId = product.id;
      }

      const replacement = await stripe.prices.create({
        product: productId,
        currency,
        unit_amount: monthlyMinorUnits(amount),
        recurring: { interval: "month" },
        nickname: `${(plan as any).plan_name} · ${region?.region_code ?? currency.toUpperCase()} · monthly`,
        metadata: {
          platform_pricing_plan_id: (plan as any).id,
          plan_slug: (plan as any).plan_slug,
          region_code: region?.region_code ?? "",
        },
      }, { idempotencyKey: `tenant-plan-price-${(plan as any).id}-${currency}-${monthlyMinorUnits(amount)}-${currentPriceId ?? "new"}` });

      const { error: updateError } = await admin
        .from("platform_pricing_plans")
        .update({ stripe_price_id: replacement.id })
        .eq("id", (plan as any).id);
      if (updateError) throw updateError;

      results.push({ plan: label, status: "updated", price_id: replacement.id, previous_price_id: currentPriceId });
    } catch (error) {
      results.push({ plan: label, status: "error", error: error instanceof Error ? error.message : String(error) });
    }
  }

  const updated = results.filter((result) => result.status === "updated").length;
  const errors = results.filter((result) => result.status === "error").length;
  return json({ ok: errors === 0, updated, errors, results });
});
