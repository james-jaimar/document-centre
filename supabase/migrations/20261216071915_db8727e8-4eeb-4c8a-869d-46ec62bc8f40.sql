-- Read-only regression checks for the reported branch-manager order.
-- Run through the migration tool: the sandbox read role cannot execute private helpers.
DO $$
DECLARE
  previous_sub text := current_setting('request.jwt.claim.sub', true);
  caller_id uuid := '4e74f7f0-5759-4abe-933e-f4dea3a6688d';
  job_id uuid := 'c4b55b96-4953-45a0-8e7f-4d6ed1a17ba1';
BEGIN
  PERFORM set_config('request.jwt.claim.sub', caller_id::text, true);
  ASSERT public.printfloor_can_access_job(job_id), 'Branch manager must be allowed to access INV-01011';
  ASSERT public.printfloor_job_enabled(job_id), 'INV-01011 must see its enabled PrintFloor link';
  ASSERT NOT public.printfloor_can_access_job('00000000-0000-0000-0000-000000000000'), 'Missing jobs must be denied';
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.order_jobs j JOIN public.orders o ON o.id = j.order_id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.tenant_memberships m
      WHERE m.profile_id = caller_id AND m.is_active
        AND m.app_id = o.app_id AND m.tenant_id = o.tenant_id
        AND m.role IN ('owner','admin','sales','production','accounts','branch_manager','store_operator')
        AND (m.branch_id IS NULL OR m.branch_id = o.branch_id OR m.branch_id = o.production_branch_id)
    ) AND public.printfloor_can_access_job(j.id)
  ), 'Jobs outside staff tenant/branch memberships must be denied';
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
  ASSERT NOT public.printfloor_can_access_job(job_id), 'Non-members must be denied';
  ASSERT NOT public.printfloor_job_enabled(job_id), 'Non-members must not see enabled state';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  ASSERT NOT public.printfloor_can_access_job(job_id), 'Signed-out callers must be denied';
  ASSERT NOT has_function_privilege('anon', 'public.printfloor_job_enabled(uuid)', 'EXECUTE'), 'Anonymous RPC execution must be revoked';
  ASSERT NOT has_function_privilege('anon', 'public.printfloor_can_access_job(uuid)', 'EXECUTE'), 'Anonymous access helper execution must be revoked';
  PERFORM set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
END;
$$;