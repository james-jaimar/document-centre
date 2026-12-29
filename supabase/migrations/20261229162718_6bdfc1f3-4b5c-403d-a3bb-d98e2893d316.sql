ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS approval_company_id uuid REFERENCES public.customer_companies(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS orders_approval_company_idx ON public.orders(approval_company_id) WHERE approval_company_id IS NOT NULL;
CREATE TABLE public.company_order_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT, company_id uuid NOT NULL REFERENCES public.customer_companies(id) ON DELETE RESTRICT,
 requester_id uuid NOT NULL, status text NOT NULL DEFAULT 'pending', decision_by uuid, decision_at timestamptz, reason text,
 cart_order_id uuid NOT NULL, email_error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(cart_order_id)
);
GRANT SELECT ON public.company_order_approvals TO authenticated;
GRANT ALL ON public.company_order_approvals TO service_role;
ALTER TABLE public.company_order_approvals ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_approval_read ON public.company_order_approvals FOR SELECT TO authenticated USING (
 (requester_id=(SELECT auth.uid()) OR public.is_company_admin(company_id))
 AND (public.current_storefront_tenant_id() IS NULL OR tenant_id=public.current_storefront_tenant_id())
 AND COALESCE(((SELECT auth.jwt())->>'is_anonymous')::boolean,false)=false
);
CREATE INDEX company_approval_company_idx ON public.company_order_approvals(company_id,status,created_at);
CREATE INDEX company_approval_tenant_idx ON public.company_order_approvals(tenant_id);
CREATE INDEX company_approval_requester_idx ON public.company_order_approvals(requester_id);
CREATE TRIGGER company_approval_updated BEFORE UPDATE ON public.company_order_approvals FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.company_library_copies (
 item_id uuid PRIMARY KEY REFERENCES public.order_items(id) ON DELETE CASCADE, bookshelf_id uuid NOT NULL REFERENCES public.bookshelf_items(id) ON DELETE RESTRICT,
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT, company_id uuid NOT NULL REFERENCES public.customer_companies(id) ON DELETE RESTRICT,
 profile_id uuid NOT NULL, revision integer NOT NULL, frozen_spec jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.company_library_copies TO authenticated;
GRANT ALL ON public.company_library_copies TO service_role;
ALTER TABLE public.company_library_copies ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_library_copy_read ON public.company_library_copies FOR SELECT TO authenticated USING (profile_id=(SELECT auth.uid()));
CREATE INDEX company_library_copies_shelf_idx ON public.company_library_copies(bookshelf_id);
CREATE INDEX company_library_copies_company_idx ON public.company_library_copies(company_id);
CREATE INDEX company_library_copies_tenant_idx ON public.company_library_copies(tenant_id);
CREATE INDEX company_library_copies_profile_idx ON public.company_library_copies(profile_id);
CREATE TRIGGER company_library_copy_updated BEFORE UPDATE ON public.company_library_copies FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Extend exact-company reads without broadening tenant-wide order visibility.
CREATE POLICY company_admin_order_read ON public.orders FOR SELECT TO authenticated USING (approval_company_id IS NOT NULL AND public.is_company_admin(approval_company_id) AND (public.current_storefront_tenant_id() IS NULL OR tenant_id=public.current_storefront_tenant_id()));
CREATE POLICY company_admin_jobs_read ON public.order_jobs FOR SELECT TO authenticated USING (EXISTS(SELECT 1 FROM public.orders o WHERE o.id=order_id AND o.approval_company_id IS NOT NULL AND public.is_company_admin(o.approval_company_id)));
CREATE POLICY company_admin_addresses_read ON public.order_addresses FOR SELECT TO authenticated USING (EXISTS(SELECT 1 FROM public.orders o WHERE o.id=order_id AND o.approval_company_id IS NOT NULL AND public.is_company_admin(o.approval_company_id)));
CREATE POLICY company_admin_invoices_read ON public.order_invoices FOR SELECT TO authenticated USING (EXISTS(SELECT 1 FROM public.orders o WHERE o.id=order_id AND o.approval_company_id IS NOT NULL AND public.is_company_admin(o.approval_company_id)));
CREATE POLICY company_admin_consignments_read ON public.order_consignments FOR SELECT TO authenticated USING (EXISTS(SELECT 1 FROM public.orders o WHERE o.id=order_id AND o.approval_company_id IS NOT NULL AND public.is_company_admin(o.approval_company_id)));
CREATE POLICY company_admin_adjustments_read ON public.order_adjustments FOR SELECT TO authenticated USING (EXISTS(SELECT 1 FROM public.orders o WHERE o.id=order_id AND o.approval_company_id IS NOT NULL AND public.is_company_admin(o.approval_company_id)));

-- Service-only typed-row insertion: omitted columns retain their database defaults.
CREATE OR REPLACE FUNCTION public.insert_company_approval_row(_table text, _row jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE cols text; vals text; result uuid;
BEGIN
 IF _table <> ALL(ARRAY['orders','order_jobs','order_addresses','order_pricing_snapshots','order_consignments','order_adjustments','timeline_events','assets']) THEN RAISE EXCEPTION 'Invalid approval table'; END IF;
 SELECT string_agg(format('%I',key),','),string_agg(format('r.%I',key),',') INTO cols,vals FROM jsonb_object_keys(_row) key JOIN information_schema.columns c ON c.table_schema='public' AND c.table_name=_table AND c.column_name=key;
 IF cols IS NULL THEN RAISE EXCEPTION 'Empty approval row'; END IF;
 EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I,$1) r RETURNING id',_table,cols,vals,_table) INTO result USING _row;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.insert_company_approval_row(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.insert_company_approval_row(text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.create_company_approval(_actor uuid,_company uuid,_cart uuid,_order jsonb,_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE cid uuid; oid uuid; approval public.company_order_approvals; tbl text; row_data jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(_cart::text,0));
 SELECT * INTO approval FROM public.company_order_approvals WHERE cart_order_id=_cart;
 IF FOUND THEN
  IF approval.requester_id<>_actor THEN RAISE EXCEPTION 'Approval request not found'; END IF;
  RETURN jsonb_build_object('order_id',approval.order_id,'awaiting_approval',true,'duplicate',true);
 END IF;
 SELECT c.id INTO cid FROM public.customer_companies c WHERE c.id=_company AND c.tenant_id=(_order->>'tenant_id')::uuid AND c.require_order_approval AND c.is_active;
 IF cid IS NULL OR NOT EXISTS(SELECT 1 FROM public.tenant_memberships m WHERE m.company_id=cid AND m.tenant_id=(_order->>'tenant_id')::uuid AND m.profile_id=_actor AND m.is_active) THEN RAISE EXCEPTION 'Company approval access changed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.orders WHERE id=_cart AND user_id=_actor AND tenant_id=(_order->>'tenant_id')::uuid AND order_status='cart') THEN RAISE EXCEPTION 'Cart is unavailable'; END IF;
 IF _order->>'admin_status'<>'pending_approval' OR _order->>'user_id'<>_actor::text OR _order->>'approval_company_id'<>cid::text THEN RAISE EXCEPTION 'Invalid approval order'; END IF;
 oid:=public.insert_company_approval_row('orders',_order);
 INSERT INTO public.company_order_approvals(order_id,tenant_id,company_id,requester_id,cart_order_id) VALUES(oid,(_order->>'tenant_id')::uuid,cid,_actor,_cart);
 FOREACH tbl IN ARRAY ARRAY['assets','order_jobs','order_addresses','order_pricing_snapshots','order_consignments','order_adjustments','timeline_events'] LOOP
  FOR row_data IN SELECT value FROM jsonb_array_elements(COALESCE(_rows->tbl,'[]'::jsonb)) LOOP
   IF tbl<>'assets' AND (row_data->>'order_id')::uuid IS DISTINCT FROM oid THEN RAISE EXCEPTION 'Invalid approval child row'; END IF;
   PERFORM public.insert_company_approval_row(tbl,row_data);
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('order_id',oid,'order_number',_order->>'order_number','awaiting_approval',true);
END $$;
REVOKE ALL ON FUNCTION public.create_company_approval(uuid,uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_company_approval(uuid,uuid,uuid,jsonb,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.decide_company_approval(_actor uuid,_order uuid,_decision text,_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.company_order_approvals;
BEGIN
 SELECT * INTO a FROM public.company_order_approvals WHERE order_id=_order FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.tenant_memberships m JOIN public.customer_companies c ON c.id=m.company_id WHERE m.company_id=a.company_id AND m.tenant_id=a.tenant_id AND m.profile_id=_actor AND m.is_active AND m.is_primary_contact AND c.is_active) THEN RAISE EXCEPTION 'Only an active company administrator can decide'; END IF;
 IF _decision NOT IN ('approved','declined') THEN RAISE EXCEPTION 'Invalid decision'; END IF;
 IF a.status<> 'pending' THEN
  IF a.status=_decision THEN RETURN jsonb_build_object('status',a.status,'duplicate',true); END IF;
  RAISE EXCEPTION 'Another administrator has already decided';
 END IF;
 IF _decision='declined' AND length(trim(coalesce(_reason,''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Give a decline reason'; END IF;
 UPDATE public.company_order_approvals SET status=_decision,decision_by=_actor,decision_at=now(),reason=CASE WHEN _decision='declined' THEN trim(_reason) ELSE NULL END WHERE id=a.id;
 UPDATE public.orders SET admin_status=CASE WHEN _decision='declined' THEN 'cancelled' ELSE 'new_order' END,customer_status=CASE WHEN _decision='declined' THEN 'cancelled' ELSE 'awaiting_payment' END,submitted_at=CASE WHEN _decision='approved' THEN now() ELSE NULL END WHERE id=_order;
 RETURN jsonb_build_object('status',_decision);
END $$;
REVOKE ALL ON FUNCTION public.decide_company_approval(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.decide_company_approval(uuid,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_company_order() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE st text;
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.approval_company_id IS NOT NULL THEN RAISE EXCEPTION 'Company approval orders cannot be deleted'; END IF; RETURN OLD;
 END IF;
 IF auth.uid() IS NOT NULL AND (NEW.approval_company_id IS NOT NULL OR (TG_OP='UPDATE' AND OLD.approval_company_id IS NOT NULL)) THEN
  IF TG_OP='INSERT' OR (to_jsonb(NEW)-ARRAY['po_number','cost_centre','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['po_number','cost_centre','updated_at']) THEN RAISE EXCEPTION 'Use the company approval workflow'; END IF;
 END IF;
 IF NEW.approval_company_id IS NOT NULL THEN
  SELECT status INTO st FROM public.company_order_approvals WHERE order_id=NEW.id;
  IF st='pending' THEN NEW.admin_status:='pending_approval'; NEW.customer_status:='pending_approval'; NEW.submitted_at:=NULL; NEW.order_status:='quoted';
   IF NEW.payment_status IN ('paid','part_paid','on_account') OR NEW.amount_paid>0 THEN RAISE EXCEPTION 'Company approval is required before payment'; END IF;
  ELSIF st='declined' THEN
   IF NEW.payment_status IN ('paid','part_paid','on_account') OR NEW.amount_paid>0 THEN RAISE EXCEPTION 'Declined orders cannot be paid'; END IF;
   NEW.admin_status:='cancelled';NEW.customer_status:='cancelled';
  END IF;
  IF NEW.admin_status='approved' AND NEW.payment_status<>'paid' THEN RAISE EXCEPTION 'Full payment is required for company production'; END IF;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER z_company_order_guard BEFORE INSERT OR UPDATE OR DELETE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.guard_company_order();

CREATE OR REPLACE FUNCTION public.guard_company_job() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE o public.orders; st text;
BEGIN
 SELECT * INTO o FROM public.orders WHERE id=COALESCE(NEW.order_id,OLD.order_id);
 IF o.approval_company_id IS NOT NULL THEN
  SELECT status INTO st FROM public.company_order_approvals WHERE order_id=o.id;
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Company jobs are managed through the approval workflow'; END IF;
  IF TG_OP<>'DELETE' AND NEW.job_status IN ('approved_for_production','in_production','outsourced','qa','completed','sent_to_print') AND (st IS DISTINCT FROM 'approved' OR o.payment_status<>'paid') THEN RAISE EXCEPTION 'Approval and full payment are required before production'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER company_job_guard BEFORE INSERT OR UPDATE OR DELETE ON public.order_jobs FOR EACH ROW EXECUTE FUNCTION public.guard_company_job();

CREATE OR REPLACE FUNCTION public.guard_company_library_item() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE copy public.company_library_copies;
BEGIN
 IF auth.uid() IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO copy FROM public.company_library_copies WHERE item_id=OLD.id;
 IF FOUND AND ((NEW.spec-ARRAY['quantity','weight']) IS DISTINCT FROM (copy.frozen_spec-ARRAY['quantity','weight']) OR NEW.product_family_id IS DISTINCT FROM OLD.product_family_id OR NEW.title IS DISTINCT FROM OLD.title) THEN RAISE EXCEPTION 'Company book specifications are locked; choose the number of copies only'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER company_library_item_guard BEFORE UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.guard_company_library_item();

-- Pending requests are quoted-state, not abandoned carts/drafts or gateway holds.
-- Service-only helpers above inherit no public/anonymous execution grants.
