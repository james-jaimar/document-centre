import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Save, Plus, Trash2, RefreshCw } from "lucide-react";
import { PUBLIC_TENANT_PLAN_SLUGS } from "@/lib/subscriptionPlans";


interface Region {
  id: string;
  region_code: string;
  region_label: string;
  currency_code: string;
  currency_symbol: string;
  country_codes: string[];
  tax_note: string | null;
  onboarding_fee: number;
  is_default: boolean;
  sort_order: number;
}

interface Plan {
  id: string;
  region_id: string;
  plan_slug: string;
  plan_name: string;
  price: number;
  sort_order: number;
  stripe_price_id: string | null;
  stripe_coupon_id?: string | null;
  stripe_promotion_code_id?: string | null;
  scope?: string;
  trial_offer?: "none" | "trial_14_no_card" | "trial_30_with_card" | "both";
}

const FLAG_MAP: Record<string, string> = {
  US: "🇺🇸", UK: "🇬🇧", EU: "🇪🇺", AU: "🇦🇺", ZA: "🇿🇦", CA: "🇨🇦",
};

async function getFunctionErrorMessage(error: any, fallback = "Verify failed") {
  const response = error?.context;
  if (response && typeof response.json === "function") {
    try {
      const body = await response.json();
      return body?.error || body?.message || error?.message || fallback;
    } catch {
      // Response body may already be consumed by Supabase.
    }
  }
  if (response && typeof response.text === "function") {
    try {
      const text = await response.text();
      if (text) return text;
    } catch {
      // Response body may already be consumed by Supabase.
    }
  }
  return error?.message || fallback;
}

export default function PlatformPricingRegions() {
  const [regions, setRegions] = useState<Region[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [newBranchSlug, setNewBranchSlug] = useState("");
  const [newBranchLabel, setNewBranchLabel] = useState("");

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    setLoading(true);
    const [{ data: r }, { data: p }] = await Promise.all([
      supabase.from("platform_pricing_regions").select("*").order("sort_order"),
      supabase.from("platform_pricing_plans").select("*").order("sort_order"),
    ]);
    setRegions((r as Region[]) || []);
    setPlans((p as Plan[]) || []);
    setLoading(false);
  }

  function getPlanPrice(regionId: string, slug: string): string {
    const p = plans.find((pl) => pl.region_id === regionId && pl.plan_slug === slug);
    return p ? String(p.price) : "";
  }

  function setPlanPrice(regionId: string, slug: string, value: string) {
    setPlans((prev) => {
      const idx = prev.findIndex((p) => p.region_id === regionId && p.plan_slug === slug);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = { ...updated[idx], price: parseFloat(value) || 0 };
        return updated;
      }
      return prev;
    });
  }

  function getPlanStripePriceId(regionId: string, slug: string): string {
    const p = plans.find((pl) => pl.region_id === regionId && pl.plan_slug === slug);
    return p?.stripe_price_id || "";
  }

  function setPlanStripePriceId(regionId: string, slug: string, value: string) {
    setPlans((prev) => {
      const idx = prev.findIndex((p) => p.region_id === regionId && p.plan_slug === slug);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = { ...updated[idx], stripe_price_id: value || null };
        return updated;
      }
      return prev;
    });
  }

  function updateRegionField(id: string, field: keyof Region, value: any) {
    setRegions((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  }

  async function saveAll(): Promise<boolean> {
    setSaving(true);
    try {
      // Update regions. Stop on the first error so Stripe can never be synced
      // from a partially saved catalogue.
      for (const r of regions) {
        const { error } = await supabase.from("platform_pricing_regions").update({
          region_label: r.region_label,
          currency_code: r.currency_code,
          currency_symbol: r.currency_symbol,
          country_codes: r.country_codes,
          tax_note: r.tax_note,
          onboarding_fee: Math.max(0, Number(r.onboarding_fee) || 0),
          is_default: r.is_default,
          sort_order: r.sort_order,
        }).eq("id", r.id);
        if (error) throw error;
      }

      for (const p of plans) {
        const { error } = await supabase.from("platform_pricing_plans").update({
          price: p.price,
          plan_name: p.plan_name,
          stripe_price_id: p.stripe_price_id,
          stripe_coupon_id: p.stripe_coupon_id ?? null,
          stripe_promotion_code_id: p.stripe_promotion_code_id ?? null,
          trial_offer: p.trial_offer ?? "both",
        } as any).eq("id", p.id);
        if (error) throw error;
      }

      toast.success("Pricing regions saved");
      return true;
    } catch (e: any) {
      toast.error(e?.message || "Failed to save");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function syncTenantPrices() {
    setSyncing(true);
    try {
      if (!(await saveAll())) return;
      const { data, error } = await supabase.functions.invoke("stripe-sync-tenant-pricing", { body: {} });
      if (error) throw error;
      if (!data?.ok) {
        const failed = (data?.results ?? []).filter((r: any) => r.status === "error");
        toast.error(`${failed.length} tenant price${failed.length === 1 ? "" : "s"} could not be synced`, {
          description: failed.map((r: any) => `${r.plan}: ${r.error}`).join(" · "),
          duration: 10000,
        });
      } else {
        toast.success(`Stripe tenant prices are in sync (${data.updated} new monthly price${data.updated === 1 ? "" : "s"} created)`, {
          description: "Existing subscriptions were not changed.",
        });
      }
      await loadData();
    } catch (e: any) {
      toast.error(e?.message || "Failed to sync tenant prices with Stripe");
    } finally {
      setSyncing(false);
    }
  }

  const tenantPlans = plans.filter((p) => (p.scope ?? "tenant") === "tenant");
  const branchPlans = plans.filter((p) => p.scope === "branch");
  const planSlugs = Array.from(
    new Set(tenantPlans.length ? tenantPlans.map((p) => p.plan_slug) : [...PUBLIC_TENANT_PLAN_SLUGS])
  );
  const branchSlugs = Array.from(new Set(branchPlans.map((p) => p.plan_slug)));

  function getBranchPlan(regionId: string, slug: string) {
    return branchPlans.find((p) => p.region_id === regionId && p.plan_slug === slug);
  }
  function setBranchPlanField(regionId: string, slug: string, field: "price" | "stripe_price_id" | "plan_name" | "trial_offer" | "stripe_coupon_id" | "stripe_promotion_code_id", value: any) {
    setPlans((prev) =>
      prev.map((p) =>
        p.scope === "branch" && p.region_id === regionId && p.plan_slug === slug
          ? { ...p, [field]: field === "price" ? parseFloat(value) || 0 : (field === "trial_offer" ? value : (value || (field === "stripe_price_id" || field === "stripe_coupon_id" || field === "stripe_promotion_code_id" ? null : ""))) }
          : p
      )
    );
  }

  async function verifyAgainstStripe(p: Plan) {
    if (!p.stripe_price_id && !p.stripe_coupon_id && !p.stripe_promotion_code_id) {
      toast.error("Nothing to verify — add a price/coupon/promo code first");
      return;
    }
    const { data, error } = await supabase.functions.invoke("stripe-verify-price", {
      body: {
        price_id: p.stripe_price_id || undefined,
        coupon_id: p.stripe_coupon_id || undefined,
        promotion_code_id: p.stripe_promotion_code_id || undefined,
      },
    });
    if (error) return toast.error(await getFunctionErrorMessage(error));

    const parts: string[] = [];
    let dbUpdates: Record<string, any> = {};

    if (data?.price) {
      const live = parseFloat(data.price.unit_amount_decimal ?? "0");
      const drift = Math.abs(live - Number(p.price)) > 0.005;
      if (drift) {
        dbUpdates.price = live;
        parts.push(`Price updated R${p.price} → R${live.toFixed(2)} (${data.price.currency})`);
      } else {
        parts.push(`Price R${live.toFixed(2)} ✓ in sync`);
      }
      if (!data.price.active) parts.push("⚠ price INACTIVE in Stripe");
    }
    if (data?.coupon) {
      const c = data.coupon;
      const off = c.percent_off ? `${c.percent_off}% off` : `${(c.amount_off / 100).toFixed(2)} ${c.currency} off`;
      parts.push(`Coupon ${c.id}: ${off}${c.valid ? " ✓" : " ⚠ invalid"}`);
    }
    if (data?.promotion_code) {
      parts.push(`Promo ${data.promotion_code.code}${data.promotion_code.active ? " ✓" : " ⚠ inactive"}`);
    }
    if (data?.errors && Object.keys(data.errors).length > 0) {
      for (const [k, v] of Object.entries(data.errors)) parts.push(`⚠ ${k}: ${v}`);
    }

    // Persist drift back to DB so every consumer sees the live price
    if (Object.keys(dbUpdates).length > 0) {
      const { error: upErr } = await supabase
        .from("platform_pricing_plans")
        .update(dbUpdates as any)
        .eq("id", p.id);
      if (upErr) {
        toast.error(`Stripe checked OK but DB update failed: ${upErr.message}`);
        return;
      }
      // Reflect in local state immediately
      setPlans((prev) => prev.map((pl) => (pl.id === p.id ? { ...pl, ...dbUpdates } : pl)));
    }

    toast.success(parts.join("  •  ") || "Verified", { duration: 8000 });
  }



  async function addBranchPlan() {
    const slug = newBranchSlug.trim().toLowerCase().replace(/\s+/g, "_");
    const name = newBranchLabel.trim() || slug;
    if (!slug) return toast.error("Enter a plan slug");
    if (branchSlugs.includes(slug)) return toast.error("That branch plan slug already exists");
    if (regions.length === 0) return toast.error("Add a region first");

    const rows = regions.map((r, idx) => ({
      region_id: r.id,
      plan_slug: slug,
      plan_name: name,
      price: 0,
      sort_order: branchSlugs.length * 10 + idx,
      stripe_price_id: null,
      scope: "branch",
    }));
    const { data, error } = await supabase.from("platform_pricing_plans").insert(rows).select("*");
    if (error) return toast.error(`Failed: ${error.message}`);
    setPlans((prev) => [...prev, ...((data as Plan[]) || [])]);
    setNewBranchSlug("");
    setNewBranchLabel("");
    toast.success(`Added branch plan "${name}"`);
  }

  async function removeBranchPlan(slug: string) {
    if (!confirm(`Delete branch plan "${slug}" across all regions?`)) return;
    const { error } = await supabase
      .from("platform_pricing_plans")
      .delete()
      .eq("scope", "branch")
      .eq("plan_slug", slug);
    if (error) return toast.error(`Failed: ${error.message}`);
    setPlans((prev) => prev.filter((p) => !(p.scope === "branch" && p.plan_slug === slug)));
    toast.success(`Removed "${slug}"`);
  }


  if (loading) return <div className="p-8 text-muted-foreground">Loading pricing regions…</div>;

  return (
    <div className="p-6 max-w-6xl space-y-8">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold">Pricing Regions</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage regional pricing for the public pricing page
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" onClick={syncTenantPrices} disabled={saving || syncing}>
            <RefreshCw className={`h-4 w-4 mr-2 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing…" : "Sync Tenant Prices with Stripe"}
          </Button>
          <Button onClick={saveAll} disabled={saving || syncing}>
            <Save className="h-4 w-4 mr-2" />
            {saving ? "Saving…" : "Save All"}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground -mt-5">
        Stripe sync saves first, then creates replacement monthly prices where the amount or currency differs. Existing subscriptions keep their current billing.
      </p>

      {/* Regions table */}
      <div className="rounded-lg border bg-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left font-semibold">Region</th>
              <th className="px-4 py-3 text-left font-semibold">Label</th>
              <th className="px-4 py-3 text-left font-semibold">Currency</th>
              <th className="px-4 py-3 text-left font-semibold">Symbol</th>
              <th className="px-4 py-3 text-left font-semibold">Country Codes</th>
              <th className="px-4 py-3 text-left font-semibold">Tax Note</th>
              <th className="px-4 py-3 text-center font-semibold">Default</th>
            </tr>
          </thead>
          <tbody>
            {regions.map((r) => (
              <tr key={r.id} className="border-b last:border-0">
                <td className="px-4 py-2 font-medium">
                  {FLAG_MAP[r.region_code] || ""} {r.region_code}
                </td>
                <td className="px-4 py-2">
                  <Input
                    value={r.region_label}
                    onChange={(e) => updateRegionField(r.id, "region_label", e.target.value)}
                    className="h-8 w-40"
                  />
                </td>
                <td className="px-4 py-2">
                  <Input
                    value={r.currency_code}
                    onChange={(e) => updateRegionField(r.id, "currency_code", e.target.value)}
                    className="h-8 w-20"
                  />
                </td>
                <td className="px-4 py-2">
                  <Input
                    value={r.currency_symbol}
                    onChange={(e) => updateRegionField(r.id, "currency_symbol", e.target.value)}
                    className="h-8 w-16"
                  />
                </td>
                <td className="px-4 py-2">
                  <Input
                    value={r.country_codes.join(", ")}
                    onChange={(e) =>
                      updateRegionField(
                        r.id,
                        "country_codes",
                        e.target.value.split(",").map((s) => s.trim()).filter(Boolean)
                      )
                    }
                    className="h-8 w-48"
                  />
                </td>
                <td className="px-4 py-2">
                  <Input
                    value={r.tax_note || ""}
                    onChange={(e) => updateRegionField(r.id, "tax_note", e.target.value || null)}
                    className="h-8 w-28"
                    placeholder="e.g. excl. VAT"
                  />
                </td>
                <td className="px-4 py-2 text-center">
                  <input
                    type="radio"
                    name="default_region"
                    checked={r.is_default}
                    onChange={() => {
                      setRegions((prev) =>
                        prev.map((reg) => ({ ...reg, is_default: reg.id === r.id }))
                      );
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Plan prices matrix */}
      <div>
        <h2 className="text-lg font-semibold mb-1">Plan Prices</h2>
        <p className="text-sm text-muted-foreground mb-3">
          Monthly plan prices, plus the one-off onboarding fee shown on the public pricing page. Set the fee to 0 to show onboarding as included. The fee is not added to Stripe checkout; invoice it separately.
        </p>
        <div className="rounded-lg border bg-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-semibold">Region</th>
                {planSlugs.map((slug) => (
                  <th key={slug} className="px-4 py-3 text-right font-semibold">
                    {tenantPlans.find((p) => p.plan_slug === slug)?.plan_name || slug}
                  </th>
                ))}
                <th className="px-4 py-3 text-right font-semibold">
                  Onboarding fee
                  <div className="text-xs font-normal text-muted-foreground">one-off</div>
                </th>
              </tr>
            </thead>
            <tbody>
              {regions.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="px-4 py-2 font-medium">
                    {FLAG_MAP[r.region_code] || ""} {r.currency_symbol}
                  </td>
                  {planSlugs.map((slug) => (
                    <td key={slug} className="px-4 py-2 text-right">
                      <Input
                        type="number"
                        value={getPlanPrice(r.id, slug)}
                        onChange={(e) => setPlanPrice(r.id, slug, e.target.value)}
                        className="h-8 w-28 ml-auto text-right"
                      />
                    </td>
                  ))}
                  <td className="px-4 py-2 text-right">
                    <Input
                      type="number"
                      min={0}
                      aria-label={`Onboarding fee ${r.region_code}`}
                      value={String(r.onboarding_fee ?? 0)}
                      onChange={(e) => updateRegionField(r.id, "onboarding_fee", parseFloat(e.target.value) || 0)}
                      className="h-8 w-28 ml-auto text-right"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stripe Price IDs */}
      <div>
        <h2 className="text-lg font-semibold mb-1">Stripe Price IDs</h2>
        <p className="text-sm text-muted-foreground mb-3">
          Paste the Stripe Price ID (e.g. <code className="text-xs bg-muted px-1 py-0.5 rounded">price_1Abc...</code>) for each plan/region from your Stripe dashboard
        </p>
        <div className="rounded-lg border bg-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-semibold">Region</th>
                {planSlugs.map((slug) => (
                  <th key={slug} className="px-4 py-3 text-left font-semibold">
                    {tenantPlans.find((p) => p.plan_slug === slug)?.plan_name || slug}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {regions.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="px-4 py-2 font-medium">
                    {FLAG_MAP[r.region_code] || ""} {r.region_code}
                  </td>
                  {planSlugs.map((slug) => (
                    <td key={slug} className="px-4 py-2">
                      <Input
                        value={getPlanStripePriceId(r.id, slug)}
                        onChange={(e) => setPlanStripePriceId(r.id, slug, e.target.value)}
                        className="h-8 w-48 font-mono text-xs"
                        placeholder="price_..."
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Branch Plans */}
      <div className="space-y-3">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-lg font-semibold">Branch Plans</h2>
            <p className="text-sm text-muted-foreground">
              Subscription tiers assigned per branch (e.g. Postnet branch subscriptions). Stripe Price IDs are required for checkout.
            </p>
          </div>
          <div className="flex items-end gap-2">
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Plan slug</label>
              <Input
                value={newBranchSlug}
                onChange={(e) => setNewBranchSlug(e.target.value)}
                placeholder="branch_basic"
                className="h-8 w-44 font-mono text-xs"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Display name</label>
              <Input
                value={newBranchLabel}
                onChange={(e) => setNewBranchLabel(e.target.value)}
                placeholder="Branch Basic"
                className="h-8 w-44"
              />
            </div>
            <Button onClick={addBranchPlan} size="sm">
              <Plus className="h-4 w-4 mr-1" /> Add Branch Plan
            </Button>
          </div>
        </div>

        {branchSlugs.length === 0 ? (
          <div className="rounded-lg border bg-muted/30 p-6 text-sm text-muted-foreground text-center">
            No branch plans yet. Add one above (one row per region).
          </div>
        ) : (
          <>
            <div className="rounded-lg border bg-card overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-4 py-3 text-left font-semibold">Region</th>
                    {branchSlugs.map((s) => {
                      const sample = branchPlans.find((p) => p.plan_slug === s);
                      return (
                        <th key={s} className="px-4 py-3 text-right font-semibold">
                          <div className="flex items-center justify-end gap-2">
                            <span>{sample?.plan_name || s}</span>
                            <button
                              onClick={() => removeBranchPlan(s)}
                              className="text-muted-foreground hover:text-destructive"
                              title="Delete this branch plan"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <div className="text-xs font-mono text-muted-foreground font-normal">{s}</div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {regions.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="px-4 py-2 font-medium">
                        {FLAG_MAP[r.region_code] || ""} {r.currency_symbol}
                      </td>
                      {branchSlugs.map((slug) => {
                        const p = getBranchPlan(r.id, slug);
                        return (
                          <td key={slug} className="px-4 py-2 text-right">
                            <Input
                              type="number"
                              value={p?.price ?? 0}
                              onChange={(e) => setBranchPlanField(r.id, slug, "price", e.target.value)}
                              className="h-8 w-28 ml-auto text-right"
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border bg-card overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-4 py-3 text-left font-semibold">Region — Branch Stripe Price IDs</th>
                    {branchSlugs.map((s) => (
                      <th key={s} className="px-4 py-3 text-left font-semibold">
                        <div className="font-mono text-xs">{s}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {regions.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="px-4 py-2 font-medium">
                        {FLAG_MAP[r.region_code] || ""} {r.region_code}
                      </td>
                      {branchSlugs.map((slug) => {
                        const p = getBranchPlan(r.id, slug);
                        return (
                          <td key={slug} className="px-4 py-2 space-y-1">
                            <Input
                              value={p?.stripe_price_id || ""}
                              onChange={(e) => setBranchPlanField(r.id, slug, "stripe_price_id", e.target.value)}
                              className="h-8 w-48 font-mono text-xs"
                              placeholder="price_..."
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => p && verifyAgainstStripe(p)}
                              disabled={!p?.stripe_price_id}
                              title="Fetch live price from Stripe and update the DB"
                            >
                              <RefreshCw className="h-3 w-3 mr-1" /> Verify with Stripe
                            </Button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border bg-card overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-4 py-3 text-left font-semibold">Region — Trial Offer (branch-side activation choices)</th>
                    {branchSlugs.map((s) => (
                      <th key={s} className="px-4 py-3 text-left font-semibold">
                        <div className="font-mono text-xs">{s}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {regions.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="px-4 py-2 font-medium">
                        {FLAG_MAP[r.region_code] || ""} {r.region_code}
                      </td>
                      {branchSlugs.map((slug) => {
                        const p = getBranchPlan(r.id, slug);
                        return (
                          <td key={slug} className="px-4 py-2">
                            <select
                              value={p?.trial_offer ?? "both"}
                              onChange={(e) => setBranchPlanField(r.id, slug, "trial_offer", e.target.value)}
                              className="h-8 w-48 rounded-md border bg-background px-2 text-xs"
                            >
                              <option value="both">Both (14-day no-card + 30-day w/ card + Pay now)</option>
                              <option value="trial_14_no_card">14-day no-card + Pay now</option>
                              <option value="trial_30_with_card">30-day w/ card + Pay now</option>
                              <option value="none">Pay now only</option>
                            </select>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border bg-card overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-4 py-3 text-left font-semibold">Region — Stripe Coupon / Promo Code (optional, applied at checkout)</th>
                    {branchSlugs.map((s) => (
                      <th key={s} className="px-4 py-3 text-left font-semibold"><div className="font-mono text-xs">{s}</div></th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {regions.map((r) => (
                    <tr key={r.id} className="border-b last:border-0 align-top">
                      <td className="px-4 py-2 font-medium">{FLAG_MAP[r.region_code] || ""} {r.region_code}</td>
                      {branchSlugs.map((slug) => {
                        const p = getBranchPlan(r.id, slug);
                        if (!p) return <td key={slug} />;
                        return (
                          <td key={slug} className="px-4 py-2 space-y-1">
                            <Input
                              value={p.stripe_coupon_id || ""}
                              onChange={(e) => setBranchPlanField(r.id, slug, "stripe_coupon_id", e.target.value)}
                              className="h-8 w-48 font-mono text-xs"
                              placeholder="coupon_id (e.g. clEFP4tT)"
                            />
                            <Input
                              value={p.stripe_promotion_code_id || ""}
                              onChange={(e) => setBranchPlanField(r.id, slug, "stripe_promotion_code_id", e.target.value)}
                              className="h-8 w-48 font-mono text-xs"
                              placeholder="promo code id (promo_...)"
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => verifyAgainstStripe(p)}
                              disabled={!p.stripe_price_id && !p.stripe_coupon_id && !p.stripe_promotion_code_id}
                            >
                              <RefreshCw className="h-3 w-3 mr-1" /> Verify with Stripe
                            </Button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
