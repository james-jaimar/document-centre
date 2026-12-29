ALTER TABLE public.bookshelf_items ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES public.customer_companies(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS bookshelf_company_idx ON public.bookshelf_items(company_id) WHERE company_id IS NOT NULL;
ALTER TABLE public.customer_companies ADD COLUMN IF NOT EXISTS require_order_approval boolean NOT NULL DEFAULT false;

-- Read: personal books for their owner, company books for the company's active members.
DROP POLICY IF EXISTS bookshelf_owner_read ON public.bookshelf_items;
CREATE POLICY bookshelf_read ON public.bookshelf_items FOR SELECT TO authenticated USING (
  ((company_id IS NULL AND profile_id = auth.uid()) OR (company_id IS NOT NULL AND public.is_company_member(company_id)))
  AND archived_at IS NULL
  AND public.bookshelf_enabled(tenant_id)
  AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
  AND (public.current_storefront_tenant_id() IS NULL OR tenant_id = public.current_storefront_tenant_id())
  AND EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = auth.uid() AND m.tenant_id = bookshelf_items.tenant_id AND m.is_active)
);

CREATE OR REPLACE FUNCTION public.set_company_order_approval(_company_id uuid, _required boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_admin(_company_id) THEN RAISE EXCEPTION 'Only a company administrator can change this'; END IF;
  UPDATE public.customer_companies SET require_order_approval = COALESCE(_required, false) WHERE id = _company_id;
END $function$;
REVOKE ALL ON FUNCTION public.set_company_order_approval(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_company_order_approval(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_bookshelf_cover_thumbnail(_item_id uuid, _path text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _tenant uuid;
BEGIN
  IF auth.uid() IS NULL OR COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  SELECT tenant_id INTO _tenant FROM bookshelf_items
   WHERE id = _item_id AND archived_at IS NULL
     AND ((company_id IS NULL AND profile_id = auth.uid()) OR (company_id IS NOT NULL AND public.is_company_member(company_id)));
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Not found'; END IF;
  IF _path IS NULL OR _path NOT LIKE 'tenants/' || _tenant || '/bookshelf/' || _item_id || '/cover-thumb-%.jpg' THEN
    RAISE EXCEPTION 'Invalid path';
  END IF;
  -- Display-only field; never read by pricing or production.
  UPDATE bookshelf_items SET snapshot = jsonb_set(snapshot, '{cover_thumbnail_path}', to_jsonb(_path))
   WHERE id = _item_id;
END $function$;

CREATE OR REPLACE FUNCTION public.commit_bookshelf_operation(p_actor uuid, p_tenant uuid, p_action text, p_id uuid, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE b public.bookshelf_items; snap jsonb; d jsonb; s jsonb; oid uuid; iid uuid; source_item public.order_items; source_order public.orders;
 is_member boolean := false; is_admin boolean := false; can_manage boolean := false; target_company uuid;
BEGIN
 IF NOT public.bookshelf_enabled(p_tenant) THEN RAISE EXCEPTION 'Bookshelf is not enabled for this tenant'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.tenant_memberships WHERE profile_id=p_actor AND tenant_id=p_tenant AND is_active) THEN RAISE EXCEPTION 'No active tenant membership'; END IF;
 IF p_action <> 'create' THEN
  SELECT * INTO b FROM public.bookshelf_items WHERE id=p_id AND tenant_id=p_tenant AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bookshelf product not found'; END IF;
  IF b.company_id IS NOT NULL THEN
   -- Company book: members order copies, administrators (main contacts) manage it.
   SELECT true, bool_or(m.is_primary_contact) INTO is_member, is_admin FROM public.tenant_memberships m
    WHERE m.profile_id=p_actor AND m.tenant_id=p_tenant AND m.company_id=b.company_id AND m.is_active HAVING count(*)>0;
   is_member := coalesce(is_member,false); is_admin := coalesce(is_admin,false);
   can_manage := is_admin;
   IF NOT is_member THEN RAISE EXCEPTION 'Bookshelf product not found'; END IF;
  ELSE
   IF b.profile_id <> p_actor THEN RAISE EXCEPTION 'Bookshelf product not found'; END IF;
   can_manage := true;
  END IF;
  IF p_action <> 'restore' AND NOT can_manage THEN RAISE EXCEPTION 'Only a company administrator can change the company bookshelf'; END IF;
  IF p_action IN ('revise','restore') AND b.revision <> (p_data->>'expected_revision')::integer THEN RAISE EXCEPTION 'This product changed. Reload your bookshelf.'; END IF;
 END IF;
 IF p_action IN ('create','revise','rename') THEN
  IF length(trim(coalesce(p_data->>'name',''))) NOT BETWEEN 1 AND 160 OR length(coalesce(p_data->>'sku',''))>80 THEN RAISE EXCEPTION 'Enter a product name (up to 160 characters) and SKU (up to 80)'; END IF;
 END IF;
 IF p_action IN ('create','revise') THEN
  SELECT * INTO source_item FROM public.order_items WHERE id=(p_data->>'source_item_id')::uuid;
  SELECT * INTO source_order FROM public.orders WHERE id=coalesce(source_item.order_id,(p_data->>'source_order_id')::uuid) AND user_id=p_actor AND tenant_id=p_tenant FOR UPDATE;
  IF source_order.id IS NULL THEN RAISE EXCEPTION 'Source product not found'; END IF;
  IF p_action='revise' AND (source_item.id IS NULL OR source_order.order_status<>'draft' OR source_order.metadata->>'bookshelf_item_id'<>p_id::text OR source_order.metadata->>'bookshelf_revision'<>b.revision::text) THEN RAISE EXCEPTION 'Revise a fresh copy of this bookshelf product'; END IF;
  snap := p_data->'snapshot';
  IF coalesce(jsonb_array_length(snap->'documents'),0)=0 OR coalesce((snap->'spec'->>'page_count')::integer,0)<=0 THEN RAISE EXCEPTION 'Configure and assign a PDF before saving'; END IF;
  IF p_action='create' THEN
   INSERT INTO public.bookshelf_items(id,profile_id,tenant_id,app_id,branch_id,name,sku,snapshot)
    VALUES(p_id,p_actor,p_tenant,source_order.app_id,source_order.branch_id,trim(p_data->>'name'),nullif(trim(p_data->>'sku'),''),snap);
  ELSE
   UPDATE public.bookshelf_items SET name=trim(p_data->>'name'),sku=nullif(trim(p_data->>'sku'),''),snapshot=snap,revision=revision+1,
    revision_history=revision_history||jsonb_build_array(jsonb_build_object('revision',revision,'snapshot',snapshot,'saved_at',updated_at)) WHERE id=p_id;
  END IF;
 ELSIF p_action='rename' THEN
  UPDATE public.bookshelf_items SET name=trim(p_data->>'name'),sku=nullif(trim(p_data->>'sku'),'') WHERE id=p_id;
 ELSIF p_action='archive' THEN
  UPDATE public.bookshelf_items SET archived_at=now() WHERE id=p_id;
 ELSIF p_action='share' THEN
  -- Only the owner of a personal book, who administers the company, may put it on the company bookshelf.
  IF b.company_id IS NOT NULL THEN RAISE EXCEPTION 'This product is already on a company bookshelf'; END IF;
  target_company := (p_data->>'company_id')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_memberships m JOIN public.customer_companies c ON c.id=m.company_id
    WHERE m.profile_id=p_actor AND m.tenant_id=p_tenant AND m.company_id=target_company AND m.is_active AND m.is_primary_contact AND c.tenant_id=p_tenant AND c.is_active)
   THEN RAISE EXCEPTION 'Only a company administrator can share to the company bookshelf'; END IF;
  UPDATE public.bookshelf_items SET company_id=target_company WHERE id=p_id;
 ELSIF p_action='unshare' THEN
  IF b.company_id IS NULL THEN RAISE EXCEPTION 'This product is not on a company bookshelf'; END IF;
  UPDATE public.bookshelf_items SET company_id=NULL WHERE id=p_id;
 ELSIF p_action='restore' THEN
  snap:=p_data->'snapshot'; oid:=(p_data->>'order_id')::uuid; iid:=(p_data->>'item_id')::uuid;
  IF coalesce((p_data->>'quantity')::integer,0)<1 THEN RAISE EXCEPTION 'Quantity must be positive'; END IF;
  IF b.branch_id IS NOT NULL AND NOT public.branch_subscription_active(b.branch_id) THEN RAISE EXCEPTION 'Ordering is paused for this branch'; END IF;
  INSERT INTO public.orders(id,user_id,ordered_by_profile_id,tenant_id,app_id,branch_id,order_status,total_price,metadata)
   VALUES(oid,p_actor,p_actor,b.tenant_id,b.app_id,b.branch_id,'draft',0,jsonb_build_object('bookshelf_item_id',b.id,'bookshelf_revision',b.revision));
  INSERT INTO public.order_items(id,order_id,product_family_id,title,quantity,unit_price,build_status,spec)
   VALUES(iid,oid,(b.snapshot->>'product_family_id')::uuid,b.name,(p_data->>'quantity')::integer,0,'building',jsonb_set(snap->'spec','{quantity}',to_jsonb((p_data->>'quantity')::integer)));
  FOR d IN SELECT value FROM jsonb_array_elements(snap->'documents') LOOP
   INSERT INTO public.documents(id,order_item_id,file_name,file_path,file_size,mime_type,page_count,page_width_mm,page_height_mm,document_status,preflight_data,thumbnail_urls,sort_order,backend_asset_id)
    VALUES((d->>'id')::uuid,iid,d->>'file_name',d->>'file_path',(d->>'file_size')::bigint,d->>'mime_type',(d->>'page_count')::integer,(d->>'page_width_mm')::numeric,(d->>'page_height_mm')::numeric,(d->>'document_status')::public.document_status,d->'preflight_data',d->'thumbnail_urls',coalesce((d->>'sort_order')::integer,0),nullif(d->>'backend_asset_id','')::uuid);
  END LOOP;
  FOR s IN SELECT value FROM jsonb_array_elements(snap->'sections') LOOP
   INSERT INTO public.document_sections(order_item_id,document_id,section_type,page_range_start,page_range_end,paper_stock,paper_weight_gsm,is_color,is_duplex,lamination,sort_order,label,color,bank_position,start_on_right)
    VALUES(iid,nullif(s->>'document_id','')::uuid,(s->>'section_type')::public.section_type,(s->>'page_range_start')::integer,(s->>'page_range_end')::integer,s->>'paper_stock',(s->>'paper_weight_gsm')::integer,(s->>'is_color')::boolean,(s->>'is_duplex')::boolean,s->>'lamination',(s->>'sort_order')::integer,s->>'label',s->>'color',(s->>'bank_position')::smallint,coalesce((s->>'start_on_right')::boolean,true));
  END LOOP;
  RETURN jsonb_build_object('order_id',oid);
 ELSE RAISE EXCEPTION 'Unknown bookshelf operation'; END IF;
 RETURN jsonb_build_object('id',p_id);
END $function$;

-- An order waiting for a company administrator is released only by the order service.
CREATE OR REPLACE FUNCTION public.guard_pending_approval_order()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.admin_status = 'pending_approval' THEN RAISE EXCEPTION 'This order is waiting for approval'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.admin_status = 'pending_approval' THEN RAISE EXCEPTION 'Approval requests are created at checkout'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.admin_status = 'pending_approval' AND OLD.admin_status IS DISTINCT FROM 'pending_approval' THEN
    RAISE EXCEPTION 'Approval requests are created at checkout';
  END IF;
  IF OLD.admin_status = 'pending_approval' AND (
       NEW.admin_status IS DISTINCT FROM OLD.admin_status
    OR NEW.customer_status IS DISTINCT FROM OLD.customer_status
    OR NEW.order_status IS DISTINCT FROM OLD.order_status
    OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
    OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.ordered_by_profile_id IS DISTINCT FROM OLD.ordered_by_profile_id
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR (NEW.metadata -> 'approval') IS DISTINCT FROM (OLD.metadata -> 'approval')
  ) THEN
    RAISE EXCEPTION 'This order is waiting for approval';
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS trg_guard_pending_approval_order ON public.orders;
CREATE TRIGGER trg_guard_pending_approval_order BEFORE INSERT OR UPDATE OR DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_pending_approval_order();