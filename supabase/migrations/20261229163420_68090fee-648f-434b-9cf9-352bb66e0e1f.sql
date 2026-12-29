DROP POLICY company_library_copy_read ON public.company_library_copies;
CREATE POLICY company_library_copy_read ON public.company_library_copies FOR SELECT TO authenticated USING (profile_id=(SELECT auth.uid()) AND COALESCE(((SELECT auth.jwt())->>'is_anonymous')::boolean,false)=false);
ALTER TABLE public.company_library_copies ADD COLUMN frozen_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE OR REPLACE FUNCTION public.guard_company_library_document() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE item uuid;
BEGIN
 IF auth.uid() IS NULL THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
 item:=CASE WHEN TG_OP='DELETE' THEN OLD.order_item_id ELSE NEW.order_item_id END;
 IF TG_OP<>'DELETE' AND EXISTS(SELECT 1 FROM public.company_library_copies WHERE item_id=item) THEN RAISE EXCEPTION 'Company book artwork is locked'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER company_library_documents_guard BEFORE INSERT OR UPDATE OR DELETE ON public.documents FOR EACH ROW EXECUTE FUNCTION public.guard_company_library_document();
CREATE TRIGGER company_library_sections_guard BEFORE INSERT OR UPDATE OR DELETE ON public.document_sections FOR EACH ROW EXECUTE FUNCTION public.guard_company_library_document();
CREATE OR REPLACE FUNCTION public.copy_company_bookshelf(_actor uuid,_tenant uuid,_source uuid,_id uuid,_company uuid,_revision integer,_snapshot jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.bookshelf_items;
BEGIN
 SELECT * INTO b FROM public.bookshelf_items WHERE id=_source AND tenant_id=_tenant AND profile_id=_actor AND company_id IS NULL AND archived_at IS NULL AND revision=_revision FOR UPDATE;
 IF NOT FOUND OR NOT public.bookshelf_enabled(_tenant) THEN RAISE EXCEPTION 'Reload the source bookshelf product'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tenant_memberships m JOIN public.customer_companies c ON c.id=m.company_id WHERE m.company_id=_company AND m.tenant_id=_tenant AND m.profile_id=_actor AND m.is_active AND m.is_primary_contact AND c.tenant_id=_tenant AND c.is_active) THEN RAISE EXCEPTION 'Only a company administrator can share this product'; END IF;
 INSERT INTO public.bookshelf_items(id,profile_id,tenant_id,app_id,branch_id,name,sku,snapshot,company_id) VALUES(_id,_actor,_tenant,b.app_id,b.branch_id,b.name,b.sku,_snapshot,_company);
 RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.copy_company_bookshelf(uuid,uuid,uuid,uuid,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.copy_company_bookshelf(uuid,uuid,uuid,uuid,uuid,integer,jsonb) TO service_role;