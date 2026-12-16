CREATE OR REPLACE FUNCTION public.printfloor_can_access_job(p_job_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.order_jobs j JOIN public.orders o ON o.id = j.order_id
    WHERE j.id = p_job_id AND j.tenant_id = o.tenant_id AND (
      public.user_is_staff_for_branch(o.app_id, o.tenant_id, o.branch_id)
      OR (o.production_branch_id IS NOT NULL AND public.user_is_staff_for_branch(o.app_id, o.tenant_id, o.production_branch_id))
    )
  );
$$;
REVOKE ALL ON FUNCTION public.printfloor_can_access_job(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.printfloor_can_access_job(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.printfloor_job_enabled(p_job_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.printfloor_can_access_job(p_job_id) AND EXISTS (
    SELECT 1 FROM public.order_jobs j JOIN public.printfloor_connections c ON c.tenant_id = j.tenant_id
    WHERE j.id = p_job_id AND c.is_available AND c.is_enabled
  );
$$;
REVOKE ALL ON FUNCTION public.printfloor_job_enabled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.printfloor_job_enabled(uuid) TO authenticated, service_role;

DROP POLICY printfloor_dispatches_admin_read ON public.printfloor_dispatches;
CREATE POLICY printfloor_dispatches_staff_read ON public.printfloor_dispatches
FOR SELECT TO authenticated USING (
  public.printfloor_can_access_job(job_id)
  AND EXISTS (SELECT 1 FROM public.order_jobs j WHERE j.id = job_id AND j.tenant_id = printfloor_dispatches.tenant_id)
);