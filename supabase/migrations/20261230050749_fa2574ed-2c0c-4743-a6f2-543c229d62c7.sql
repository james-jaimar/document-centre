CREATE OR REPLACE FUNCTION public.copy_company_approval_cart(_actor uuid,_source uuid,_order jsonb,_rows jsonb,_locks jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.company_order_approvals; original public.orders; company uuid; oid uuid; tbl text; r jsonb;
BEGIN
 SELECT * INTO original FROM public.orders WHERE id=_source AND user_id=_actor AND tenant_id=(_order->>'tenant_id')::uuid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Source order cannot be copied by this account'; END IF;
 SELECT * INTO a FROM public.company_order_approvals WHERE order_id=_source;
 IF FOUND AND a.status='pending' THEN RAISE EXCEPTION 'Wait for a decision before copying this request'; END IF;
 company:=a.company_id;
 IF company IS NULL THEN SELECT m.company_id INTO company FROM public.tenant_memberships m JOIN public.customer_companies c ON c.id=m.company_id WHERE m.profile_id=_actor AND m.tenant_id=original.tenant_id AND m.is_active AND c.is_active AND c.require_order_approval LIMIT 1; END IF;
 IF company IS NULL OR NOT EXISTS(SELECT 1 FROM public.tenant_memberships WHERE company_id=company AND tenant_id=original.tenant_id AND profile_id=_actor AND is_active) THEN RAISE EXCEPTION 'Company membership is not active'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_actor::text||original.tenant_id::text,0));
 IF EXISTS(SELECT 1 FROM public.orders WHERE user_id=_actor AND tenant_id=original.tenant_id AND order_status='cart') THEN RAISE EXCEPTION 'Check out or empty your cart before copying a request'; END IF;
 IF _order->>'user_id'<>_actor::text OR _order->>'order_status'<>'cart' THEN RAISE EXCEPTION 'Invalid request copy'; END IF;
 oid:=public.insert_company_approval_row('orders',_order);
 FOREACH tbl IN ARRAY ARRAY['order_items','documents','document_sections'] LOOP
  FOR r IN SELECT value FROM jsonb_array_elements(coalesce(_rows->tbl,'[]'::jsonb)) LOOP PERFORM public.insert_company_approval_row(tbl,r); END LOOP;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements(_locks) LOOP
  INSERT INTO public.company_library_copies(item_id,bookshelf_id,tenant_id,company_id,profile_id,revision,frozen_spec,frozen_snapshot)
   VALUES((r->>'item_id')::uuid,(r->>'bookshelf_id')::uuid,original.tenant_id,company,_actor,(r->>'revision')::integer,r->'frozen_spec',r->'frozen_snapshot');
 END LOOP;
 RETURN oid;
END $$;