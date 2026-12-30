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
    nullif(btrim(_details->>'billing_country'), ''), 'prepaid', 0, 0, _actor)
  RETURNING id INTO v_company;
  PERFORM public.company_link_member(_actor, _tenant, v_app, v_company, true);
  RETURN v_company;
END $$;
REVOKE ALL ON FUNCTION public.company_link_member(uuid, uuid, uuid, uuid, boolean), public.create_customer_company(uuid, uuid, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.company_link_member(uuid, uuid, uuid, uuid, boolean), public.create_customer_company(uuid, uuid, jsonb) TO service_role;