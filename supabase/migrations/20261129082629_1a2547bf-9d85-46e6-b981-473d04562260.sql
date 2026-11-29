
ALTER TABLE public.customer_addresses
  ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES public.customer_companies(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS customer_addresses_company_idx ON public.customer_addresses(company_id);

CREATE OR REPLACE FUNCTION public.is_company_member(_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenant_memberships m
    WHERE m.company_id = _company_id AND m.profile_id = auth.uid() AND m.is_active)
$$;
CREATE OR REPLACE FUNCTION public.is_company_admin(_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenant_memberships m
    WHERE m.company_id = _company_id AND m.profile_id = auth.uid() AND m.is_active AND m.is_primary_contact)
$$;
REVOKE EXECUTE ON FUNCTION public.is_company_member(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.is_company_admin(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_company_member(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_company_admin(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS customer_addresses_owner_all ON public.customer_addresses;
CREATE POLICY customer_addresses_owner_all ON public.customer_addresses FOR ALL TO authenticated
  USING (customer_profile_id = auth.uid() AND company_id IS NULL)
  WITH CHECK (customer_profile_id = auth.uid() AND company_id IS NULL);
CREATE POLICY customer_addresses_company_read ON public.customer_addresses FOR SELECT TO authenticated
  USING (company_id IS NOT NULL AND public.is_company_member(company_id));
CREATE POLICY customer_addresses_company_insert ON public.customer_addresses FOR INSERT TO authenticated
  WITH CHECK (company_id IS NOT NULL AND customer_profile_id = auth.uid() AND public.is_company_admin(company_id));
CREATE POLICY customer_addresses_company_update ON public.customer_addresses FOR UPDATE TO authenticated
  USING (company_id IS NOT NULL AND public.is_company_admin(company_id))
  WITH CHECK (company_id IS NOT NULL AND public.is_company_admin(company_id));
CREATE POLICY customer_addresses_company_delete ON public.customer_addresses FOR DELETE TO authenticated
  USING (company_id IS NOT NULL AND public.is_company_admin(company_id));

CREATE TABLE public.order_consignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  sequence_no integer NOT NULL,
  reference text NOT NULL,
  source_address_id uuid,
  contact_name text, company_name text, phone text, email text,
  line1 text, line2 text, suburb text, city text, province text, postal_code text, country text,
  instructions text,
  allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
  delivery_amount numeric NOT NULL DEFAULT 0,
  method_label text, zone_code text, billable_kg numeric,
  tracking_carrier text, tracking_number text,
  dispatched_at timestamptz, dispatched_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, sequence_no)
);
GRANT SELECT ON public.order_consignments TO authenticated;
GRANT ALL ON public.order_consignments TO service_role;
ALTER TABLE public.order_consignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY order_consignments_select ON public.order_consignments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_consignments.order_id
    AND public.user_can_read_order(o.app_id, o.tenant_id, o.branch_id, o.ordered_by_profile_id)));
CREATE TRIGGER order_consignments_updated_at BEFORE UPDATE ON public.order_consignments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.dispatch_order_consignment(_consignment_id uuid, _carrier text, _tracking text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; o record; remaining int;
BEGIN
  IF coalesce(trim(_tracking), '') = '' THEN RAISE EXCEPTION 'Tracking number is required'; END IF;
  SELECT * INTO c FROM public.order_consignments WHERE id = _consignment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Consignment not found'; END IF;
  SELECT app_id, tenant_id, branch_id INTO o FROM public.orders WHERE id = c.order_id;
  IF NOT public.user_is_staff_for_branch(o.app_id, o.tenant_id, o.branch_id) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  UPDATE public.order_consignments
     SET tracking_carrier = nullif(trim(_carrier), ''), tracking_number = trim(_tracking),
         dispatched_at = coalesce(dispatched_at, now()), dispatched_by = auth.uid()
   WHERE id = _consignment_id;
  SELECT count(*) INTO remaining FROM public.order_consignments
   WHERE order_id = c.order_id AND dispatched_at IS NULL;
  RETURN jsonb_build_object('order_id', c.order_id, 'remaining', remaining, 'all_dispatched', remaining = 0);
END $$;
REVOKE EXECUTE ON FUNCTION public.dispatch_order_consignment(uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_order_consignment(uuid, text, text) TO authenticated, service_role;
