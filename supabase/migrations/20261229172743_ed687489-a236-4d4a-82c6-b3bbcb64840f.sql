DO $$ DECLARE d text; BEGIN
 SELECT pg_get_functiondef('public.create_company_approval(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure) INTO d;
 d:=replace(d,'oid:=public.insert_company_approval_row(''orders'',_order);','PERFORM set_config(''app.creating_company_request'',_order->>''id'',true); oid:=public.insert_company_approval_row(''orders'',_order);'); EXECUTE d;
END $$;
CREATE OR REPLACE FUNCTION public.guard_company_order_child() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE oid uuid; cid uuid; st text;
BEGIN
 oid:=CASE WHEN TG_OP='DELETE' THEN OLD.order_id ELSE NEW.order_id END;
 SELECT approval_company_id INTO cid FROM public.orders WHERE id=oid;
 IF cid IS NOT NULL THEN
  SELECT status INTO st FROM public.company_order_approvals WHERE order_id=oid;
  IF auth.uid() IS NOT NULL OR (st='pending' AND current_setting('app.creating_company_request',true) IS DISTINCT FROM oid::text) THEN RAISE EXCEPTION 'Use the company approval workflow'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.guard_company_job() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE o public.orders; st text;
BEGIN
 SELECT * INTO o FROM public.orders WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.order_id ELSE NEW.order_id END;
 IF o.approval_company_id IS NOT NULL THEN
  SELECT status INTO st FROM public.company_order_approvals WHERE order_id=o.id;
  IF auth.uid() IS NOT NULL OR (st='pending' AND current_setting('app.creating_company_request',true) IS DISTINCT FROM o.id::text) THEN RAISE EXCEPTION 'Company jobs are frozen until approval'; END IF;
  IF TG_OP<>'DELETE' AND NEW.job_status IN ('approved_for_production','in_production','outsourced','qa','completed','sent_to_print') AND ((st IS NOT NULL AND st<>'approved') OR o.payment_status<>'paid') THEN RAISE EXCEPTION 'Approval and full payment are required before production'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.guard_company_member_placement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.tenant_memberships m JOIN public.customer_companies c ON c.id=m.company_id WHERE m.profile_id=auth.uid() AND m.tenant_id=NEW.tenant_id AND m.is_active AND c.is_active AND c.require_order_approval AND NOT EXISTS(SELECT 1 FROM public.tenant_memberships a WHERE a.profile_id=m.profile_id AND a.company_id=m.company_id AND a.tenant_id=m.tenant_id AND a.is_active AND a.is_primary_contact)) THEN
  IF NEW.submitted_at IS NOT NULL OR NEW.order_number IS NOT NULL OR NEW.order_status NOT IN ('draft','cart','quoted') OR NEW.payment_status IN ('paid','part_paid','on_account') OR NEW.amount_paid>0 OR NEW.admin_status IN ('new_order','approved','pending_payment','pending_approval') THEN
   IF TG_OP='INSERT' OR (to_jsonb(NEW)-ARRAY['po_number','cost_centre','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['po_number','cost_centre','updated_at']) THEN RAISE EXCEPTION 'Company orders must be requested through checkout for approval'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_company_member_placement() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER z_company_member_placement BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.guard_company_member_placement();