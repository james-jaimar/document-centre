REVOKE ALL ON FUNCTION public.printfloor_stage_rules_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.printfloor_stages_guard() FROM PUBLIC, anon, authenticated;

ALTER POLICY "printfloor_connections_admin_read" ON public.printfloor_connections
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role));
ALTER POLICY "printfloor_stages_admin_read" ON public.printfloor_stages
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role));
ALTER POLICY "printfloor_stage_rules_admin_read" ON public.printfloor_stage_rules
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role));
ALTER POLICY "printfloor_dispatches_admin_read" ON public.printfloor_dispatches
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role));
ALTER POLICY "printfloor_events_admin_read" ON public.printfloor_events
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role));