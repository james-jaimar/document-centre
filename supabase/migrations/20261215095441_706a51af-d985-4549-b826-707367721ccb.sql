ALTER TABLE public.printfloor_connections
  ADD COLUMN IF NOT EXISTS is_available boolean NOT NULL DEFAULT false;

ALTER TABLE public.printfloor_stage_rules
  ADD COLUMN IF NOT EXISTS value_match text NOT NULL DEFAULT 'exact';
ALTER TABLE public.printfloor_stage_rules
  ADD CONSTRAINT printfloor_stage_rules_value_match_check CHECK (value_match IN ('exact', 'contains'));

CREATE TABLE public.printfloor_product_links (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_family_id uuid NOT NULL REFERENCES public.product_families(id) ON DELETE CASCADE,
  floor_code text NOT NULL CHECK (btrim(floor_code) <> '' AND length(floor_code) <= 100),
  use_floor_workflow boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, product_family_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.printfloor_product_links TO authenticated;
GRANT ALL ON public.printfloor_product_links TO service_role;

ALTER TABLE public.printfloor_product_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY printfloor_product_links_admin_read ON public.printfloor_product_links
  FOR SELECT TO authenticated USING (public.user_is_tenant_admin(tenant_id));
CREATE POLICY printfloor_product_links_admin_insert ON public.printfloor_product_links
  FOR INSERT TO authenticated WITH CHECK (public.user_is_tenant_admin(tenant_id));
CREATE POLICY printfloor_product_links_admin_update ON public.printfloor_product_links
  FOR UPDATE TO authenticated USING (public.user_is_tenant_admin(tenant_id)) WITH CHECK (public.user_is_tenant_admin(tenant_id));
CREATE POLICY printfloor_product_links_admin_delete ON public.printfloor_product_links
  FOR DELETE TO authenticated USING (public.user_is_tenant_admin(tenant_id));

CREATE OR REPLACE FUNCTION public.printfloor_product_links_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.product_families f
    WHERE f.id = NEW.product_family_id AND (f.tenant_id IS NULL OR f.tenant_id = NEW.tenant_id)
  ) THEN
    RAISE EXCEPTION 'Product does not belong to this print shop';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.tenant_id := OLD.tenant_id;
  END IF;
  NEW.floor_code := btrim(NEW.floor_code);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.printfloor_product_links_guard() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER printfloor_product_links_guard
  BEFORE INSERT OR UPDATE ON public.printfloor_product_links
  FOR EACH ROW EXECUTE FUNCTION public.printfloor_product_links_guard();