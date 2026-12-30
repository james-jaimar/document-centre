CREATE TABLE public.company_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  app_id uuid NOT NULL REFERENCES public.apps(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.customer_companies(id) ON DELETE CASCADE,
  email text NOT NULL,
  make_admin boolean NOT NULL DEFAULT false,
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked')),
  invited_by uuid NOT NULL,
  accepted_by uuid,
  accepted_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX company_invitations_company_idx ON public.company_invitations (company_id, status);
CREATE INDEX company_invitations_tenant_idx ON public.company_invitations (tenant_id);
CREATE INDEX company_invitations_app_idx ON public.company_invitations (app_id);
CREATE UNIQUE INDEX company_invitations_one_pending ON public.company_invitations (company_id, lower(email)) WHERE status = 'pending';

GRANT SELECT (id, tenant_id, app_id, company_id, email, make_admin, status, invited_by, accepted_by, accepted_at, expires_at, created_at, updated_at) ON public.company_invitations TO authenticated;
GRANT ALL ON public.company_invitations TO service_role;
ALTER TABLE public.company_invitations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Company administrators view their invitations" ON public.company_invitations FOR SELECT TO authenticated
  USING (public.is_company_admin(company_id) OR public.has_role(auth.uid(), 'platform_admin'::public.app_role));
CREATE TRIGGER company_invitations_set_updated_at BEFORE UPDATE ON public.company_invitations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Real, confirmed account check shared by the actions below.
CREATE OR REPLACE FUNCTION public.company_actor_email(_actor uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_email text; v_confirmed timestamptz; v_anon boolean;
BEGIN
  SELECT u.email, u.email_confirmed_at, u.is_anonymous INTO v_email, v_confirmed, v_anon FROM auth.users u WHERE u.id = _actor;
  IF NOT FOUND OR COALESCE(v_anon, false) OR v_email IS NULL OR btrim(v_email) = '' THEN
    RAISE EXCEPTION 'Sign in with your own account first';
  END IF;
  IF v_confirmed IS NULL THEN RAISE EXCEPTION 'Confirm your email address first'; END IF;
  RETURN lower(v_email);
END $$;

-- Links every active customer membership of a person in one shop to a company.
CREATE OR REPLACE FUNCTION public.company_link_member(_actor uuid, _tenant uuid, _app uuid, _company uuid, _admin boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_rows int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = _actor AND m.tenant_id = _tenant AND m.role = 'customer') THEN
    INSERT INTO public.tenant_memberships (profile_id, tenant_id, app_id, role) VALUES (_actor, _tenant, _app, 'customer') ON CONFLICT DO NOTHING;
  END IF;
  UPDATE public.tenant_memberships m SET company_id = _company, is_primary_contact = _admin
   WHERE m.profile_id = _actor AND m.tenant_id = _tenant AND m.role = 'customer' AND m.is_active;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RAISE EXCEPTION 'Your customer account in this shop is not active. Contact the shop.'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.create_customer_company(_actor uuid, _tenant uuid, _details jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_app uuid; v_company uuid; v_email text; v_name text := nullif(btrim(_details->>'name'), '');
BEGIN
  v_email := public.company_actor_email(_actor);
  PERFORM pg_advisory_xact_lock(hashtextextended('company-member:' || _actor::text || ':' || _tenant::text, 0));
  SELECT t.app_id INTO v_app FROM public.tenants t WHERE t.id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shop not found'; END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Enter the company name'; END IF;
  IF EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = _actor AND m.tenant_id = _tenant AND m.company_id IS NOT NULL AND m.is_active) THEN
    RAISE EXCEPTION 'Your account already belongs to a company';
  END IF;
  INSERT INTO public.customer_companies (app_id, tenant_id, name, trading_name, registration_number, vat_number, email, phone,
    billing_line1, billing_line2, billing_suburb, billing_city, billing_province, billing_postal_code, billing_country,
    payment_terms_mode, payment_terms_days, credit_limit, created_by)
  VALUES (v_app, _tenant, v_name, nullif(btrim(_details->>'trading_name'), ''), nullif(btrim(_details->>'registration_number'), ''),
    nullif(btrim(_details->>'vat_number'), ''), COALESCE(nullif(btrim(_details->>'email'), ''), v_email), nullif(btrim(_details->>'phone'), ''),
    nullif(btrim(_details->>'billing_line1'), ''), nullif(btrim(_details->>'billing_line2'), ''), nullif(btrim(_details->>'billing_suburb'), ''),
    nullif(btrim(_details->>'billing_city'), ''), nullif(btrim(_details->>'billing_province'), ''), nullif(btrim(_details->>'billing_postal_code'), ''),
    nullif(btrim(_details->>'billing_country'), ''), 'account', 0, 0, _actor)
  RETURNING id INTO v_company;
  PERFORM public.company_link_member(_actor, _tenant, v_app, v_company, true);
  RETURN v_company;
END $$;

CREATE OR REPLACE FUNCTION public.accept_company_invitation(_actor uuid, _token_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE inv public.company_invitations; v_email text; v_other uuid;
BEGIN
  v_email := public.company_actor_email(_actor);
  SELECT * INTO inv FROM public.company_invitations i WHERE i.token_hash = _token_hash FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This invitation link is not valid'; END IF;
  IF inv.status <> 'pending' THEN RAISE EXCEPTION 'This invitation has already been used or withdrawn'; END IF;
  IF inv.expires_at < now() THEN RAISE EXCEPTION 'This invitation has expired. Ask your company administrator for a new one.'; END IF;
  IF lower(inv.email) <> v_email THEN RAISE EXCEPTION 'This invitation was sent to a different email address'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customer_companies c WHERE c.id = inv.company_id AND c.tenant_id = inv.tenant_id AND c.is_active) THEN
    RAISE EXCEPTION 'This company account is not active';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('company-member:' || _actor::text || ':' || inv.tenant_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('company:' || inv.company_id::text, 0));
  SELECT m.company_id INTO v_other FROM public.tenant_memberships m
   WHERE m.profile_id = _actor AND m.tenant_id = inv.tenant_id AND m.company_id IS NOT NULL AND m.is_active LIMIT 1;
  IF v_other IS NOT NULL AND v_other <> inv.company_id THEN RAISE EXCEPTION 'Your account already belongs to another company'; END IF;
  IF v_other IS NULL THEN
    PERFORM public.company_link_member(_actor, inv.tenant_id, inv.app_id, inv.company_id, inv.make_admin);
  END IF;
  UPDATE public.company_invitations SET status = 'accepted', accepted_by = _actor, accepted_at = now() WHERE id = inv.id;
  RETURN inv.company_id;
END $$;

CREATE OR REPLACE FUNCTION public.set_company_member_admin(_actor uuid, _company uuid, _member uuid, _admin boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('company:' || _company::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.tenant_memberships m JOIN public.customer_companies c ON c.id = m.company_id
                  WHERE m.profile_id = _actor AND m.company_id = _company AND m.is_active AND m.is_primary_contact AND c.is_active) THEN
    RAISE EXCEPTION 'Only a company administrator can do this';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = _member AND m.company_id = _company AND m.is_active) THEN
    RAISE EXCEPTION 'That person is not in your company';
  END IF;
  IF NOT _admin AND NOT EXISTS (SELECT 1 FROM public.tenant_memberships m
        WHERE m.company_id = _company AND m.is_active AND m.is_primary_contact AND m.profile_id <> _member) THEN
    RAISE EXCEPTION 'A company needs at least one administrator. Make a colleague an administrator first.';
  END IF;
  UPDATE public.tenant_memberships m SET is_primary_contact = _admin WHERE m.profile_id = _member AND m.company_id = _company AND m.is_active;
END $$;

CREATE OR REPLACE FUNCTION public.remove_company_member(_actor uuid, _company uuid, _member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('company:' || _company::text, 0));
  IF _actor <> _member AND NOT EXISTS (SELECT 1 FROM public.tenant_memberships m JOIN public.customer_companies c ON c.id = m.company_id
                  WHERE m.profile_id = _actor AND m.company_id = _company AND m.is_active AND m.is_primary_contact AND c.is_active) THEN
    RAISE EXCEPTION 'Only a company administrator can do this';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = _member AND m.company_id = _company) THEN
    RAISE EXCEPTION 'That person is not in your company';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id = _member AND m.company_id = _company AND m.is_active AND m.is_primary_contact)
     AND NOT EXISTS (SELECT 1 FROM public.tenant_memberships m
        WHERE m.company_id = _company AND m.is_active AND m.is_primary_contact AND m.profile_id <> _member) THEN
    RAISE EXCEPTION 'A company needs at least one administrator. Make a colleague an administrator first.';
  END IF;
  UPDATE public.tenant_memberships m SET company_id = NULL, is_primary_contact = false WHERE m.profile_id = _member AND m.company_id = _company;
END $$;

REVOKE ALL ON FUNCTION public.company_actor_email(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.company_link_member(uuid, uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_customer_company(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_company_invitation(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_company_member_admin(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_company_member(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.company_actor_email(uuid), public.company_link_member(uuid, uuid, uuid, uuid, boolean), public.create_customer_company(uuid, uuid, jsonb), public.accept_company_invitation(uuid, text), public.set_company_member_admin(uuid, uuid, uuid, boolean), public.remove_company_member(uuid, uuid, uuid) TO service_role;