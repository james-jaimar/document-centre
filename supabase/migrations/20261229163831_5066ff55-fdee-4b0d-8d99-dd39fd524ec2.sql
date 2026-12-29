DO $$ DECLARE definition text; BEGIN
 SELECT pg_get_functiondef('public.commit_bookshelf_operation(uuid,uuid,text,uuid,jsonb)'::regprocedure) INTO definition;
 definition:=replace(definition,'RETURN jsonb_build_object(''order_id'',oid);','IF b.company_id IS NOT NULL THEN INSERT INTO public.company_library_copies(item_id,bookshelf_id,tenant_id,company_id,profile_id,revision,frozen_spec,frozen_snapshot) VALUES(iid,b.id,b.tenant_id,b.company_id,p_actor,b.revision,jsonb_set(snap->''spec'',''{quantity}'',to_jsonb((p_data->>''quantity'')::integer)),snap); END IF; RETURN jsonb_build_object(''order_id'',oid);');
 EXECUTE definition;
END $$;
CREATE OR REPLACE FUNCTION public.guard_company_order_child() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE oid uuid; cid uuid;
BEGIN
 oid:=CASE WHEN TG_OP='DELETE' THEN OLD.order_id ELSE NEW.order_id END;
 SELECT approval_company_id INTO cid FROM public.orders WHERE id=oid;
 IF cid IS NOT NULL AND auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Use the company approval workflow'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER company_addresses_guard BEFORE INSERT OR UPDATE OR DELETE ON public.order_addresses FOR EACH ROW EXECUTE FUNCTION public.guard_company_order_child();
CREATE TRIGGER company_consignments_guard BEFORE INSERT OR UPDATE OR DELETE ON public.order_consignments FOR EACH ROW EXECUTE FUNCTION public.guard_company_order_child();
CREATE TRIGGER company_adjustments_guard BEFORE INSERT OR UPDATE OR DELETE ON public.order_adjustments FOR EACH ROW EXECUTE FUNCTION public.guard_company_order_child();
CREATE TRIGGER company_pricing_guard BEFORE INSERT OR UPDATE OR DELETE ON public.order_pricing_snapshots FOR EACH ROW EXECUTE FUNCTION public.guard_company_order_child();