CREATE SEQUENCE IF NOT EXISTS public.print_programme_number_seq START 1001;

CREATE OR REPLACE FUNCTION public.build_a_pack_enabled(p_tenant_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenant_settings
    WHERE tenant_id = p_tenant_id AND category = 'build_a_pack' AND setting_key = 'enabled'
      AND setting_value = 'true'::jsonb AND is_sensitive = false)
$$;

CREATE TABLE public.print_programmes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  app_id uuid NOT NULL,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  profile_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  reference text CHECK (reference IS NULL OR char_length(reference) <= 120),
  needed_by date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','cancelled')),
  programme_number text UNIQUE,
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  snapshot jsonb,
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (pg_column_size(plan) < 400000)
);
CREATE INDEX print_programmes_owner_idx ON public.print_programmes (tenant_id, profile_id, updated_at DESC);
CREATE INDEX print_programmes_staff_idx ON public.print_programmes (tenant_id, status, submitted_at DESC);
CREATE INDEX print_programmes_branch_idx ON public.print_programmes (branch_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.print_programmes TO authenticated;
GRANT ALL ON public.print_programmes TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.print_programme_number_seq TO service_role;

ALTER TABLE public.print_programmes ENABLE ROW LEVEL SECURITY;

CREATE POLICY print_programmes_owner_read ON public.print_programmes FOR SELECT TO authenticated
USING (profile_id = auth.uid()
  AND COALESCE(((auth.jwt() ->> 'is_anonymous'))::boolean, false) = false
  AND (public.current_storefront_tenant_id() IS NULL OR tenant_id = public.current_storefront_tenant_id()));

CREATE POLICY print_programmes_owner_insert ON public.print_programmes FOR INSERT TO authenticated
WITH CHECK (profile_id = auth.uid() AND status = 'draft' AND snapshot IS NULL AND programme_number IS NULL AND submitted_at IS NULL
  AND COALESCE(((auth.jwt() ->> 'is_anonymous'))::boolean, false) = false
  AND public.build_a_pack_enabled(tenant_id)
  AND EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = auth.uid() AND m.tenant_id = print_programmes.tenant_id AND m.app_id = print_programmes.app_id AND m.is_active));

CREATE POLICY print_programmes_owner_update ON public.print_programmes FOR UPDATE TO authenticated
USING (profile_id = auth.uid() AND status = 'draft'
  AND COALESCE(((auth.jwt() ->> 'is_anonymous'))::boolean, false) = false)
WITH CHECK (profile_id = auth.uid() AND status = 'draft' AND snapshot IS NULL AND programme_number IS NULL AND submitted_at IS NULL
  AND public.build_a_pack_enabled(tenant_id)
  AND EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = auth.uid() AND m.tenant_id = print_programmes.tenant_id AND m.app_id = print_programmes.app_id AND m.is_active));

CREATE POLICY print_programmes_owner_delete ON public.print_programmes FOR DELETE TO authenticated
USING (profile_id = auth.uid() AND status = 'draft');

CREATE POLICY print_programmes_staff_read ON public.print_programmes FOR SELECT TO authenticated
USING (status <> 'draft' AND (
  public.has_role(auth.uid(), 'platform_admin'::app_role)
  OR EXISTS (SELECT 1 FROM public.tenant_memberships m
    WHERE m.profile_id = auth.uid() AND m.tenant_id = print_programmes.tenant_id AND m.is_active
      AND m.role IN ('owner','admin','sales','production','accounts')
      AND (m.branch_id IS NULL OR m.branch_id = print_programmes.branch_id OR m.role IN ('owner','admin')))));

CREATE OR REPLACE FUNCTION public.print_programmes_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.app_id <> OLD.app_id OR NEW.profile_id <> OLD.profile_id THEN
    RAISE EXCEPTION 'A programme cannot change owner or shop';
  END IF;
  IF OLD.status <> 'draft' AND (NEW.plan IS DISTINCT FROM OLD.plan OR NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.programme_number IS DISTINCT FROM OLD.programme_number) THEN
    RAISE EXCEPTION 'A submitted programme cannot be changed';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
    IF NEW.snapshot IS NULL THEN RAISE EXCEPTION 'A submitted programme needs its frozen summary'; END IF;
    NEW.programme_number := 'PRG-' || lpad(nextval('public.print_programme_number_seq')::text, 5, '0');
    NEW.submitted_at := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER print_programmes_guard BEFORE UPDATE ON public.print_programmes
FOR EACH ROW EXECUTE FUNCTION public.print_programmes_guard();

CREATE POLICY build_a_pack_settings_read ON public.tenant_settings FOR SELECT
USING (category = 'build_a_pack' AND is_sensitive = false
  AND (public.current_storefront_tenant_id() IS NULL OR tenant_id = public.current_storefront_tenant_id()));