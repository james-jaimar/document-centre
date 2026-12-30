DO $$ DECLARE d text; BEGIN
 SELECT pg_get_functiondef('public.create_customer_company(uuid,uuid,jsonb)'::regprocedure) INTO d;
 d := replace(d, '''account'', 0, 0, _actor', '''prepaid'', 0, 0, _actor');
 EXECUTE d;
 SELECT pg_get_functiondef('public.company_link_member(uuid,uuid,uuid,uuid,boolean)'::regprocedure) INTO d;
 d := replace(d, 'SET company_id = _company, is_primary_contact = _admin', 'SET company_id = _company, is_primary_contact = _admin, payment_terms_mode = CASE WHEN EXISTS (SELECT 1 FROM public.customer_companies c WHERE c.id = _company AND c.payment_terms_mode = ''prepaid'') THEN ''prepaid'' ELSE m.payment_terms_mode END');
 EXECUTE d;
END $$;