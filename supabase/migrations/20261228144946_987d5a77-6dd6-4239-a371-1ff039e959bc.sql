DROP POLICY print_programmes_owner_delete ON public.print_programmes;
CREATE POLICY print_programmes_owner_delete ON public.print_programmes FOR DELETE TO authenticated
USING (profile_id = (select auth.uid()) AND status = 'draft'
  AND COALESCE((((select auth.jwt()) ->> 'is_anonymous'))::boolean, false) = false);

DROP POLICY print_programmes_staff_read ON public.print_programmes;
CREATE POLICY print_programmes_staff_read ON public.print_programmes FOR SELECT TO authenticated
USING (status <> 'draft'
  AND COALESCE((((select auth.jwt()) ->> 'is_anonymous'))::boolean, false) = false
  AND (public.has_role((select auth.uid()), 'platform_admin'::app_role)
  OR EXISTS (SELECT 1 FROM public.tenant_memberships m
    WHERE m.profile_id = (select auth.uid()) AND m.tenant_id = print_programmes.tenant_id AND m.is_active
      AND m.role IN ('owner','admin','sales','production','accounts')
      AND (m.branch_id IS NULL OR m.branch_id = print_programmes.branch_id OR m.role IN ('owner','admin')))));