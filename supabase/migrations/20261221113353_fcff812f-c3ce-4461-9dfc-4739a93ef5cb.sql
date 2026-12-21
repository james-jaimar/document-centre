ALTER TABLE public.tenant_subscriptions
  ADD COLUMN IF NOT EXISTS price_locked_amount numeric,
  ADD COLUMN IF NOT EXISTS price_locked_currency text,
  ADD COLUMN IF NOT EXISTS price_locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS price_guaranteed_until timestamptz;

ALTER TABLE public.branch_subscriptions
  ADD COLUMN IF NOT EXISTS price_locked_amount numeric,
  ADD COLUMN IF NOT EXISTS price_locked_currency text,
  ADD COLUMN IF NOT EXISTS price_locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS price_guaranteed_until timestamptz;

CREATE INDEX IF NOT EXISTS tenant_subscriptions_price_guaranteed_until_idx ON public.tenant_subscriptions (price_guaranteed_until);
CREATE INDEX IF NOT EXISTS branch_subscriptions_price_guaranteed_until_idx ON public.branch_subscriptions (price_guaranteed_until);

-- Today's catalogue price for a plan in a region, preferring the plan of the given scope.
CREATE OR REPLACE FUNCTION public.subscription_catalogue_price(p_region_id uuid, p_plan_slug text, p_scope text)
RETURNS TABLE(amount numeric, currency text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT pp.price, r.currency_code
  FROM public.platform_pricing_plans pp
  JOIN public.platform_pricing_regions r ON r.id = pp.region_id
  WHERE pp.region_id = p_region_id AND pp.plan_slug = p_plan_slug
  ORDER BY (pp.scope = p_scope) DESC, pp.sort_order
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.subscription_catalogue_price(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- Month-to-month with a 12-month price hold: the first time a subscription is paying,
-- stamp the catalogue price and hold it for 12 months from that day.
CREATE OR REPLACE FUNCTION public.stamp_subscription_price_hold()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_paying boolean;
  v_amount numeric;
  v_currency text;
BEGIN
  v_paying := COALESCE(NEW.billing_status IN ('paid','active','manual'), false)
              OR (COALESCE(NEW.status = 'active', false) AND NEW.stripe_subscription_id IS NOT NULL);

  IF v_paying AND NEW.price_guaranteed_until IS NULL THEN
    SELECT c.amount, c.currency INTO v_amount, v_currency
    FROM public.subscription_catalogue_price(
      NEW.region_id,
      COALESCE(NEW.plan_slug, NEW.assigned_plan_slug),
      CASE WHEN TG_TABLE_NAME = 'branch_subscriptions' THEN 'branch' ELSE 'tenant' END
    ) c;

    NEW.price_locked_at := now();
    NEW.price_guaranteed_until := now() + interval '12 months';
    NEW.price_locked_amount := v_amount;
    NEW.price_locked_currency := v_currency;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_price_hold ON public.tenant_subscriptions;
CREATE TRIGGER trg_stamp_price_hold BEFORE INSERT OR UPDATE ON public.tenant_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.stamp_subscription_price_hold();

DROP TRIGGER IF EXISTS trg_stamp_price_hold ON public.branch_subscriptions;
CREATE TRIGGER trg_stamp_price_hold BEFORE INSERT OR UPDATE ON public.branch_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.stamp_subscription_price_hold();

-- Platform only: once a hold has run out, move the subscription to today's price
-- and start a new 12-month hold. Refused while the current hold is still running.
CREATE OR REPLACE FUNCTION public.platform_renew_subscription_price(p_scope text, p_subscription_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_region uuid;
  v_plan text;
  v_until timestamptz;
  v_amount numeric;
  v_currency text;
  v_new_until timestamptz := now() + interval '12 months';
BEGIN
  IF NOT public.has_role(auth.uid(), 'platform_admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_scope NOT IN ('tenant','branch') THEN
    RAISE EXCEPTION 'invalid scope';
  END IF;

  IF p_scope = 'branch' THEN
    SELECT region_id, COALESCE(plan_slug, assigned_plan_slug), price_guaranteed_until
      INTO v_region, v_plan, v_until
    FROM public.branch_subscriptions WHERE id = p_subscription_id FOR UPDATE;
  ELSE
    SELECT region_id, COALESCE(plan_slug, assigned_plan_slug), price_guaranteed_until
      INTO v_region, v_plan, v_until
    FROM public.tenant_subscriptions WHERE id = p_subscription_id FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription not found';
  END IF;
  IF v_until IS NULL THEN
    RAISE EXCEPTION 'This subscription has not started paying yet';
  END IF;
  IF v_until > now() THEN
    RAISE EXCEPTION 'Price is held until %', to_char(v_until, 'DD Mon YYYY');
  END IF;

  SELECT c.amount, c.currency INTO v_amount, v_currency
  FROM public.subscription_catalogue_price(v_region, v_plan, p_scope) c;

  IF p_scope = 'branch' THEN
    UPDATE public.branch_subscriptions
       SET price_locked_amount = COALESCE(v_amount, price_locked_amount),
           price_locked_currency = COALESCE(v_currency, price_locked_currency),
           price_locked_at = now(),
           price_guaranteed_until = v_new_until
     WHERE id = p_subscription_id;
  ELSE
    UPDATE public.tenant_subscriptions
       SET price_locked_amount = COALESCE(v_amount, price_locked_amount),
           price_locked_currency = COALESCE(v_currency, price_locked_currency),
           price_locked_at = now(),
           price_guaranteed_until = v_new_until
     WHERE id = p_subscription_id;
  END IF;

  RETURN v_new_until;
END;
$$;
REVOKE ALL ON FUNCTION public.platform_renew_subscription_price(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_renew_subscription_price(text, uuid) TO authenticated;

-- Platform list also returns the price hold.
DROP FUNCTION IF EXISTS public.platform_list_branch_subscriptions();
CREATE FUNCTION public.platform_list_branch_subscriptions()
 RETURNS TABLE(subscription_id uuid, branch_id uuid, branch_name text, branch_slug text, tenant_id uuid, tenant_name text, tenant_slug text, plan_slug text, assigned_plan_slug text, status text, billing_status text, trial_ends_at timestamp with time zone, current_period_end timestamp with time zone, grace_until timestamp with time zone, comp_until timestamp with time zone, cancelled_at timestamp with time zone, storefront_closed_at timestamp with time zone, stripe_subscription_id text, stripe_customer_id text, override_reason text, tenant_billing_exempt boolean, tenant_billing_exempt_until timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, price_locked_amount numeric, price_locked_currency text, price_locked_at timestamp with time zone, price_guaranteed_until timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.has_role(auth.uid(), 'platform_admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN QUERY
  SELECT
    bs.id, b.id, b.name, b.slug, t.id, t.name, t.slug,
    bs.plan_slug, bs.assigned_plan_slug, bs.status, bs.billing_status,
    bs.trial_ends_at, bs.current_period_end, bs.grace_until, bs.comp_until, bs.cancelled_at,
    b.storefront_closed_at, bs.stripe_subscription_id, bs.stripe_customer_id, bs.override_reason,
    t.billing_exempt, t.billing_exempt_until, bs.created_at, bs.updated_at,
    bs.price_locked_amount, bs.price_locked_currency, bs.price_locked_at, bs.price_guaranteed_until
  FROM public.branch_subscriptions bs
  JOIN public.branches b ON b.id = bs.branch_id
  JOIN public.tenants t ON t.id = bs.tenant_id
  ORDER BY bs.updated_at DESC;
END;
$function$;
REVOKE ALL ON FUNCTION public.platform_list_branch_subscriptions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_list_branch_subscriptions() TO authenticated;

-- Subscriptions already paying start their hold today.
UPDATE public.tenant_subscriptions SET updated_at = updated_at
 WHERE billing_status IN ('paid','active','manual') OR (status = 'active' AND stripe_subscription_id IS NOT NULL);
UPDATE public.branch_subscriptions SET updated_at = updated_at
 WHERE billing_status IN ('paid','active','manual') OR (status = 'active' AND stripe_subscription_id IS NOT NULL);