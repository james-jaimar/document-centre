DROP FUNCTION IF EXISTS public.set_company_order_approval(uuid, boolean);

DROP POLICY IF EXISTS bookshelf_read ON public.bookshelf_items;
CREATE POLICY bookshelf_read ON public.bookshelf_items FOR SELECT TO authenticated USING (
  ((company_id IS NULL AND profile_id = (select auth.uid())) OR (company_id IS NOT NULL AND public.is_company_member(company_id)))
  AND archived_at IS NULL
  AND public.bookshelf_enabled(tenant_id)
  AND COALESCE(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
  AND (public.current_storefront_tenant_id() IS NULL OR tenant_id = public.current_storefront_tenant_id())
  AND EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = (select auth.uid()) AND m.tenant_id = bookshelf_items.tenant_id AND m.is_active)
);