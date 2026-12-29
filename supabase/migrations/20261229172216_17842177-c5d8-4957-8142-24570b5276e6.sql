DO $$ DECLARE definition text; BEGIN
 SELECT pg_get_functiondef('public.commit_bookshelf_operation(uuid,uuid,text,uuid,jsonb)'::regprocedure) INTO definition;
 definition:=replace(definition,'IF b.company_id IS NOT NULL THEN INSERT INTO public.company_library_copies','IF b.company_id IS NOT NULL AND NOT coalesce((p_data->>''for_revision'')::boolean,false) THEN INSERT INTO public.company_library_copies');
 definition:=replace(definition,'IF p_action <> ''restore'' AND NOT can_manage THEN','IF (p_action <> ''restore'' OR coalesce((p_data->>''for_revision'')::boolean,false)) AND NOT can_manage THEN');
 EXECUTE definition;
 SELECT pg_get_functiondef('public.insert_company_approval_row(text,jsonb)'::regprocedure) INTO definition;
 definition:=replace(definition,'''timeline_events'',''assets''','''timeline_events'',''assets'',''order_items'',''documents'',''document_sections''');
 EXECUTE definition;
END $$;
CREATE OR REPLACE FUNCTION public.guard_company_library_item() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE copy public.company_library_copies;
BEGIN
 IF auth.uid() IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO copy FROM public.company_library_copies WHERE item_id=OLD.id;
 IF FOUND AND ((NEW.spec-ARRAY['quantity','weight','programme_document_id']) IS DISTINCT FROM (copy.frozen_spec-ARRAY['quantity','weight','programme_document_id']) OR NEW.product_family_id IS DISTINCT FROM OLD.product_family_id) THEN RAISE EXCEPTION 'Company book specifications are locked; choose the number of copies only'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.copy_company_approval_cart(_actor uuid,_source uuid,_order jsonb,_rows jsonb,_locks jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.company_order_approvals; oid uuid; tbl text; r jsonb;
BEGIN
 SELECT * INTO a FROM public.company_order_approvals WHERE order_id=_source AND requester_id=_actor AND status IN ('approved','declined');
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.tenant_memberships WHERE company_id=a.company_id AND tenant_id=a.tenant_id AND profile_id=_actor AND is_active) THEN RAISE EXCEPTION 'Request cannot be copied by this account'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_actor::text||a.tenant_id::text,0));
 IF EXISTS(SELECT 1 FROM public.orders WHERE user_id=_actor AND tenant_id=a.tenant_id AND order_status='cart') THEN RAISE EXCEPTION 'Check out or empty your cart before copying a request'; END IF;
 IF _order->>'user_id'<>_actor::text OR _order->>'tenant_id'<>a.tenant_id::text OR _order->>'order_status'<>'cart' THEN RAISE EXCEPTION 'Invalid request copy'; END IF;
 oid:=public.insert_company_approval_row('orders',_order);
 FOREACH tbl IN ARRAY ARRAY['order_items','documents','document_sections'] LOOP
  FOR r IN SELECT value FROM jsonb_array_elements(coalesce(_rows->tbl,'[]'::jsonb)) LOOP PERFORM public.insert_company_approval_row(tbl,r); END LOOP;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements(_locks) LOOP
  INSERT INTO public.company_library_copies(item_id,bookshelf_id,tenant_id,company_id,profile_id,revision,frozen_spec,frozen_snapshot)
   VALUES((r->>'item_id')::uuid,(r->>'bookshelf_id')::uuid,a.tenant_id,a.company_id,_actor,(r->>'revision')::integer,r->'frozen_spec',r->'frozen_snapshot');
 END LOOP;
 RETURN oid;
END $$;
REVOKE ALL ON FUNCTION public.copy_company_approval_cart(uuid,uuid,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.copy_company_approval_cart(uuid,uuid,jsonb,jsonb,jsonb) TO service_role;