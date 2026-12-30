CREATE OR REPLACE FUNCTION public.issue_company_invitation(_actor uuid, _company uuid, _email text, _admin boolean, _hash text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.customer_companies; v_id uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('company:' || _company::text, 0));
 PERFORM public.company_actor_email(_actor);
 SELECT * INTO c FROM public.customer_companies WHERE id = _company AND is_active;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.tenant_memberships WHERE profile_id = _actor AND company_id = _company AND tenant_id = c.tenant_id AND is_active AND is_primary_contact) THEN RAISE EXCEPTION 'Only a company administrator can invite colleagues'; END IF;
 IF EXISTS(SELECT 1 FROM public.tenant_memberships m JOIN public.profiles p ON p.id=m.profile_id WHERE m.company_id=_company AND m.is_active AND lower(p.email)=lower(_email)) THEN RAISE EXCEPTION 'This person already belongs to your company'; END IF;
 UPDATE public.company_invitations SET status='revoked' WHERE company_id=_company AND lower(email)=lower(_email) AND status='pending';
 INSERT INTO public.company_invitations(tenant_id,app_id,company_id,email,make_admin,token_hash,invited_by,expires_at) VALUES(c.tenant_id,c.app_id,c.id,lower(_email),_admin,_hash,_actor,now()+interval '7 days') RETURNING id INTO v_id;
 RETURN v_id;
END $$;
CREATE OR REPLACE FUNCTION public.revoke_company_invitation(_actor uuid, _company uuid, _invite uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('company:' || _company::text, 0));
 IF NOT EXISTS(SELECT 1 FROM public.tenant_memberships m JOIN public.customer_companies c ON c.id=m.company_id WHERE m.profile_id=_actor AND m.company_id=_company AND m.is_active AND m.is_primary_contact AND c.is_active) THEN RAISE EXCEPTION 'Only a company administrator can withdraw invitations'; END IF;
 UPDATE public.company_invitations SET status='revoked' WHERE id=_invite AND company_id=_company AND status='pending';
 IF NOT FOUND THEN RAISE EXCEPTION 'This invitation is no longer pending'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.issue_company_invitation(uuid,uuid,text,boolean,text), public.revoke_company_invitation(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.issue_company_invitation(uuid,uuid,text,boolean,text), public.revoke_company_invitation(uuid,uuid,uuid) TO service_role;