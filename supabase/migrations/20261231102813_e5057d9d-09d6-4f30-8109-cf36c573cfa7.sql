-- ── 1. New stages ───────────────────────────────────────────
ALTER TABLE public.orders DROP CONSTRAINT orders_admin_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_admin_status_check
  CHECK (admin_status = ANY (ARRAY['pending_approval','pending_payment','new_order','under_review','approved','repro','in_production','sent_to_print','finishing','qa','ready_for_dispatch','dispatched','completed','on_hold','cancelled']::text[]));

ALTER TABLE public.order_jobs DROP CONSTRAINT order_jobs_status_check;
ALTER TABLE public.order_jobs ADD CONSTRAINT order_jobs_status_check
  CHECK (job_status = ANY (ARRAY['new_job','awaiting_files','awaiting_proof','proof_ready','proof_approved','approved_for_production','repro','in_production','sent_to_print','outsourced','finishing','qa','ready','completed','on_hold','cancelled']::text[]));

ALTER TABLE public.printfloor_stages DROP CONSTRAINT printfloor_stages_on_start_status_check;
ALTER TABLE public.printfloor_stages ADD CONSTRAINT printfloor_stages_on_start_status_check
  CHECK (on_start_status IS NULL OR on_start_status = ANY (ARRAY['repro','in_production','sent_to_print','finishing','qa','ready']::text[]));
ALTER TABLE public.printfloor_stages DROP CONSTRAINT printfloor_stages_on_complete_status_check;
ALTER TABLE public.printfloor_stages ADD CONSTRAINT printfloor_stages_on_complete_status_check
  CHECK (on_complete_status IS NULL OR on_complete_status = ANY (ARRAY['repro','in_production','sent_to_print','finishing','qa','ready']::text[]));

CREATE OR REPLACE FUNCTION public.map_customer_job_status(p_job_status text, p_payment_status text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_payment_status = 'unpaid' AND p_job_status = 'new_job' THEN 'awaiting_payment'
    WHEN p_job_status IN ('awaiting_proof','proof_ready') THEN 'proof_pending'
    WHEN p_job_status IN ('new_job','awaiting_files','proof_approved','approved_for_production','repro','in_production','sent_to_print','outsourced','finishing','qa') THEN 'in_production'
    WHEN p_job_status = 'ready' THEN 'ready'
    WHEN p_job_status = 'completed' THEN 'completed'
    WHEN p_job_status = 'on_hold' THEN 'on_hold'
    WHEN p_job_status = 'cancelled' THEN 'cancelled'
    ELSE 'in_production'
  END;
$function$;

-- The order shows the stage of its slowest item still in production.
CREATE OR REPLACE FUNCTION public.rollup_order_status(p_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_any_hold boolean; v_all_completed boolean; v_all_ready_or_done boolean;
  v_any_proof_pending boolean; v_any_in_production boolean; v_stage int;
BEGIN
  SELECT bool_or(job_status = 'on_hold'), bool_and(job_status = 'completed'),
    bool_and(job_status IN ('ready','completed')), bool_or(job_status IN ('awaiting_proof','proof_ready')),
    bool_or(job_status IN ('approved_for_production','repro','in_production','outsourced','sent_to_print','finishing','qa')),
    min(CASE job_status
          WHEN 'approved_for_production' THEN 1
          WHEN 'repro' THEN 2
          WHEN 'in_production' THEN 3
          WHEN 'outsourced' THEN 3
          WHEN 'sent_to_print' THEN 4
          WHEN 'finishing' THEN 5
          WHEN 'qa' THEN 6
        END)
  INTO v_any_hold, v_all_completed, v_all_ready_or_done, v_any_proof_pending, v_any_in_production, v_stage
  FROM public.order_jobs WHERE order_id = p_order_id AND job_status <> 'cancelled';

  UPDATE public.orders
  SET
    customer_status = CASE
      WHEN payment_status = 'unpaid' AND coalesce(amount_due, 0) > 0
           AND coalesce(metadata->>'payment_method','') <> 'account' THEN 'awaiting_payment'
      WHEN v_any_hold THEN 'on_hold'
      WHEN v_all_completed THEN 'completed'
      WHEN v_all_ready_or_done AND admin_status = 'dispatched' THEN 'dispatched'
      WHEN v_all_ready_or_done THEN 'ready'
      WHEN v_any_proof_pending THEN 'proof_pending'
      ELSE 'in_production'
    END,
    admin_status = CASE
      WHEN admin_status = 'cancelled' THEN 'cancelled'
      WHEN v_any_hold THEN 'on_hold'
      WHEN v_all_completed THEN 'completed'
      WHEN v_all_ready_or_done AND admin_status = 'dispatched' THEN 'dispatched'
      WHEN v_all_ready_or_done THEN 'ready_for_dispatch'
      WHEN v_stage = 1 THEN 'approved'
      WHEN v_stage = 2 THEN 'repro'
      WHEN v_stage = 3 THEN 'in_production'
      WHEN v_stage = 4 THEN 'sent_to_print'
      WHEN v_stage = 5 THEN 'finishing'
      WHEN v_stage = 6 THEN 'qa'
      WHEN v_any_proof_pending THEN 'under_review'
      WHEN payment_status = 'unpaid' AND coalesce(amount_due, 0) > 0
           AND coalesce(metadata->>'payment_method','') <> 'account' THEN 'new_order'
      ELSE 'approved'
    END,
    fulfilment_status = CASE
      WHEN v_all_completed THEN 'delivered'
      WHEN v_all_ready_or_done AND admin_status = 'dispatched' THEN 'dispatched'
      WHEN v_all_ready_or_done THEN 'ready'
      WHEN v_any_in_production THEN 'in_production'
      ELSE 'pending'
    END,
    updated_at = now()
  WHERE id = p_order_id;
END;
$function$;

-- Patch three long functions in place so the rest of each stays exactly as it is.
DO $$
DECLARE d text; n text;
BEGIN
  -- Company orders: Repro and Finishing also need approval and payment first.
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'guard_company_job';
  n := replace(d, $a$'qa','completed','sent_to_print')$a$, $b$'qa','completed','sent_to_print','repro','finishing')$b$);
  IF n = d THEN RAISE EXCEPTION 'guard_company_job: expected status list not found'; END IF;
  EXECUTE n;

  -- Staff may still replace artwork while a job is in Repro.
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'apply_order_artwork_revision';
  n := replace(d, $a$NOT IN ('new_order','under_review','approved','in_production')$a$, $b$NOT IN ('new_order','under_review','approved','repro','in_production')$b$);
  IF n = d THEN RAISE EXCEPTION 'apply_order_artwork_revision: order status list not found'; END IF;
  d := n;
  n := replace(d, $a$'proof_approved','approved_for_production','in_production') THEN$a$, $b$'proof_approved','approved_for_production','repro','in_production') THEN$b$);
  IF n = d THEN RAISE EXCEPTION 'apply_order_artwork_revision: job status list not found'; END IF;
  EXECUTE n;

  -- A print partner may never sign in as a customer.
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'caller_can_impersonate';
  n := replace(d, $a$'store_operator','sales','production','accounts')$a$, $b$'store_operator','sales','accounts')$b$);
  IF n = d THEN RAISE EXCEPTION 'caller_can_impersonate: role list not found'; END IF;
  EXECUTE n;
END $$;

-- ── 2. Print partner (Production role) has no access to commercials ──
CREATE OR REPLACE FUNCTION public.user_is_production_only(p_tenant_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.role IN ('platform_admin','head_office_admin','branch_manager','store_operator')
    )
    AND EXISTS (
      SELECT 1 FROM public.tenant_memberships tm
      WHERE tm.profile_id = auth.uid() AND tm.tenant_id = p_tenant_id
        AND tm.is_active = true AND tm.role = 'production'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.tenant_memberships tm
      WHERE tm.profile_id = auth.uid() AND tm.tenant_id = p_tenant_id
        AND tm.is_active = true
        AND tm.role IN ('owner','admin','sales','accounts','branch_manager','store_operator')
    );
$function$;
REVOKE EXECUTE ON FUNCTION public.user_is_production_only(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_is_production_only(uuid) TO authenticated, service_role;

-- True when the caller is a print partner for this order's shop and it is not their own order.
CREATE OR REPLACE FUNCTION public.order_commercials_hidden(p_order_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_order_id
      AND public.user_is_production_only(o.tenant_id)
      AND o.ordered_by_profile_id IS DISTINCT FROM auth.uid()
      AND o.user_id IS DISTINCT FROM auth.uid()
  );
$function$;
REVOKE EXECUTE ON FUNCTION public.order_commercials_hidden(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_commercials_hidden(uuid) TO authenticated, service_role;

CREATE POLICY order_invoices_not_for_print_partner ON public.order_invoices
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.order_commercials_hidden(order_id))
  WITH CHECK (NOT public.order_commercials_hidden(order_id));
CREATE POLICY payments_not_for_print_partner ON public.payments
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.order_commercials_hidden(order_id))
  WITH CHECK (NOT public.order_commercials_hidden(order_id));
CREATE POLICY order_payment_attempts_not_for_print_partner ON public.order_payment_attempts
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.order_commercials_hidden(order_id))
  WITH CHECK (NOT public.order_commercials_hidden(order_id));
CREATE POLICY order_adjustments_not_for_print_partner ON public.order_adjustments
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.order_commercials_hidden(order_id))
  WITH CHECK (NOT public.order_commercials_hidden(order_id));
CREATE POLICY order_pricing_snapshots_not_for_print_partner ON public.order_pricing_snapshots
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.order_commercials_hidden(order_id))
  WITH CHECK (NOT public.order_commercials_hidden(order_id));

-- A print partner may move an order along, never change its money. Changes made
-- by the system (order engine, roll-ups inside other triggers) are untouched.
CREATE OR REPLACE FUNCTION public.guard_print_partner_money()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF NOT public.user_is_production_only(NEW.tenant_id) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'orders' THEN
    IF (NEW.total_price, NEW.subtotal, NEW.discount_amount, NEW.delivery_amount, NEW.vat_amount,
        NEW.total_amount, NEW.amount_paid, NEW.amount_due, NEW.payment_status, NEW.currency,
        NEW.discount_code, NEW.discount_snapshot)
       IS DISTINCT FROM
       (OLD.total_price, OLD.subtotal, OLD.discount_amount, OLD.delivery_amount, OLD.vat_amount,
        OLD.total_amount, OLD.amount_paid, OLD.amount_due, OLD.payment_status, OLD.currency,
        OLD.discount_code, OLD.discount_snapshot) THEN
      RAISE EXCEPTION 'Print partners cannot change prices or payments';
    END IF;
  ELSE
    IF (NEW.net_price, NEW.cost_price, NEW.vat_rate, NEW.gross_price)
       IS DISTINCT FROM (OLD.net_price, OLD.cost_price, OLD.vat_rate, OLD.gross_price) THEN
      RAISE EXCEPTION 'Print partners cannot change prices or payments';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER guard_print_partner_money_orders
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_print_partner_money();
CREATE TRIGGER guard_print_partner_money_jobs
  BEFORE UPDATE ON public.order_jobs
  FOR EACH ROW EXECUTE FUNCTION public.guard_print_partner_money();