CREATE OR REPLACE FUNCTION public.guard_print_partner_money()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF NOT public.user_is_production_only(OLD.tenant_id) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'orders' THEN
    IF (NEW.total_price, NEW.subtotal, NEW.discount_amount, NEW.delivery_amount, NEW.vat_amount,
        NEW.total_amount, NEW.amount_paid, NEW.amount_due, NEW.payment_status, NEW.currency,
        NEW.discount_code, NEW.discount_snapshot, NEW.app_id, NEW.tenant_id, NEW.user_id, NEW.ordered_by_profile_id)
       IS DISTINCT FROM
       (OLD.total_price, OLD.subtotal, OLD.discount_amount, OLD.delivery_amount, OLD.vat_amount,
        OLD.total_amount, OLD.amount_paid, OLD.amount_due, OLD.payment_status, OLD.currency,
        OLD.discount_code, OLD.discount_snapshot, OLD.app_id, OLD.tenant_id, OLD.user_id, OLD.ordered_by_profile_id) THEN
      RAISE EXCEPTION 'Print partners cannot change prices, payments or order ownership';
    END IF;
    IF NEW.admin_status = 'cancelled' AND OLD.admin_status IS DISTINCT FROM NEW.admin_status
       OR NEW.order_status::text = 'cancelled' AND OLD.order_status IS DISTINCT FROM NEW.order_status THEN
      RAISE EXCEPTION 'Print partners cannot cancel orders. Put the order on hold and message the shop';
    END IF;
  ELSE
    IF (NEW.net_price, NEW.cost_price, NEW.vat_rate, NEW.gross_price, NEW.quantity, NEW.order_id, NEW.tenant_id, NEW.app_id)
       IS DISTINCT FROM (OLD.net_price, OLD.cost_price, OLD.vat_rate, OLD.gross_price, OLD.quantity, OLD.order_id, OLD.tenant_id, OLD.app_id) THEN
      RAISE EXCEPTION 'Print partners cannot change prices, quantities or order ownership';
    END IF;
    IF NEW.job_status = 'cancelled' AND OLD.job_status IS DISTINCT FROM NEW.job_status THEN
      RAISE EXCEPTION 'Print partners cannot cancel items. Put the order on hold and message the shop';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.guard_print_partner_money() FROM PUBLIC, anon, authenticated;