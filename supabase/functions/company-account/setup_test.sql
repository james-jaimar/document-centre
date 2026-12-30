-- Transactional integration checks. All fixture writes roll back; no auth rows change.
DO $$
DECLARE t uuid; a uuid; b uuid; c uuid; c2 uuid; inv uuid; details jsonb; denied boolean;
BEGIN
 SELECT id INTO t FROM public.tenants ORDER BY created_at LIMIT 1;
 SELECT u.id INTO a FROM auth.users u JOIN public.profiles p ON p.id=u.id WHERE NOT coalesce(u.is_anonymous,false) AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id=u.id AND m.tenant_id=t AND m.company_id IS NOT NULL) ORDER BY u.created_at LIMIT 1;
 SELECT u.id INTO b FROM auth.users u JOIN public.profiles p ON p.id=u.id WHERE u.id<>a AND NOT coalesce(u.is_anonymous,false) AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id=u.id AND m.tenant_id=t AND m.company_id IS NOT NULL) ORDER BY u.created_at LIMIT 1;
 IF t IS NULL OR a IS NULL OR b IS NULL THEN RAISE NOTICE 'Company self-service integration fixtures unavailable; skipped'; RETURN; END IF;
 BEGIN
  details := jsonb_build_object('name','Temporary company self-service test','email',(SELECT email FROM auth.users WHERE id=a),'phone','0211234567','billing_line1','12 Road','billing_city','Cape Town','billing_province','Western Cape','billing_postal_code','8001','billing_country','South Africa');
  c := public.create_customer_company(a,t,details);
  IF NOT EXISTS(SELECT 1 FROM public.customer_companies WHERE id=c AND credit_limit=0 AND payment_terms_days=0 AND payment_terms_mode='prepaid') THEN RAISE EXCEPTION 'TEST: company must have no credit and upfront terms'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.tenant_memberships WHERE company_id=c AND profile_id=a AND is_primary_contact AND role='customer') THEN RAISE EXCEPTION 'TEST: creator must become company admin, not staff'; END IF;
  denied:=false; BEGIN PERFORM public.create_customer_company(a,t,details); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'TEST: duplicate company allowed'; END IF;
  denied:=false; BEGIN PERFORM public.set_company_member_admin(a,c,a,false); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'TEST: last admin demoted'; END IF;
  denied:=false; BEGIN PERFORM public.remove_company_member(a,c,a); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'TEST: last admin removed'; END IF;
  inv:=public.issue_company_invitation(a,c,(SELECT email FROM auth.users WHERE id=b),false,repeat('a',64));
  denied:=false; BEGIN PERFORM public.accept_company_invitation(a,repeat('a',64)); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'TEST: wrong-email accepted'; END IF;
  UPDATE public.company_invitations SET expires_at=now()-interval '1 minute' WHERE id=inv;
  denied:=false; BEGIN PERFORM public.accept_company_invitation(b,repeat('a',64)); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'TEST: expired invite accepted'; END IF;
  inv:=public.issue_company_invitation(a,c,(SELECT email FROM auth.users WHERE id=b),false,repeat('b',64));
  PERFORM public.accept_company_invitation(b,repeat('b',64));
  denied:=false; BEGIN PERFORM public.accept_company_invitation(b,repeat('b',64)); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'TEST: invite reused'; END IF;
  denied:=false; BEGIN PERFORM public.set_company_member_admin(b,c,b,true); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'TEST: member self-promoted'; END IF;
  PERFORM public.set_company_member_admin(a,c,b,true);
  PERFORM public.set_company_member_admin(b,c,a,false);
  PERFORM public.remove_company_member(b,c,a);
  c2:=public.create_customer_company(a,t,details);
  inv:=public.issue_company_invitation(b,c,(SELECT email FROM auth.users WHERE id=a),false,repeat('c',64));
  denied:=false; BEGIN PERFORM public.accept_company_invitation(a,repeat('c',64)); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'TEST: cross-company invitation accepted'; END IF;
  PERFORM public.revoke_company_invitation(b,c,inv);
  IF EXISTS(SELECT 1 FROM public.company_invitations WHERE id=inv AND status='pending') THEN RAISE EXCEPTION 'TEST: revoke left active invite'; END IF;
  RAISE EXCEPTION 'COMPANY_TEST_ROLLBACK';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> 'COMPANY_TEST_ROLLBACK' THEN RAISE; END IF;
 END;
 RAISE NOTICE 'Company self-service integration: creation, upfront terms, duplicate, last-admin, email match, expiry, one-use, member promotion, backup admin, removal, company isolation and withdrawal passed; all fixtures rolled back';
END $$;
