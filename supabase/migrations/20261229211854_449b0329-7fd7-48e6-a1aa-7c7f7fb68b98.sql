ALTER TABLE public.orders DROP CONSTRAINT orders_admin_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_admin_status_check CHECK (admin_status = ANY (ARRAY['pending_approval','pending_payment','new_order','under_review','approved','in_production','sent_to_print','qa','ready_for_dispatch','dispatched','completed','on_hold','cancelled']::text[]));
ALTER TABLE public.orders DROP CONSTRAINT orders_customer_status_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_customer_status_check CHECK (customer_status = ANY (ARRAY['pending_approval','pending_payment','awaiting_payment','in_production','on_hold','proof_pending','ready','completed','cancelled','dispatched']::text[]));
DO $tests$
DECLARE tenant uuid; app uuid; admin_actor uuid; admin_membership uuid; member_actor uuid; company uuid:=gen_random_uuid();cart uuid:=gen_random_uuid();oid uuid:=gen_random_uuid();job uuid:=gen_random_uuid();result jsonb; blocked boolean;
BEGIN
 SELECT t.id,t.app_id INTO tenant,app FROM public.tenants t WHERE t.slug='document-centre';
 SELECT m.profile_id,m.id INTO admin_actor,admin_membership FROM public.tenant_memberships m WHERE m.tenant_id=tenant AND m.is_active AND m.role='owner' LIMIT 1;
 SELECT p.id INTO member_actor FROM public.profiles p WHERE p.id<>admin_actor AND NOT EXISTS(SELECT 1 FROM public.tenant_memberships m WHERE m.profile_id=p.id AND m.tenant_id=tenant) LIMIT 1;
 IF tenant IS NULL OR admin_actor IS NULL OR member_actor IS NULL THEN RAISE EXCEPTION 'Company approval tests need existing tenant and profiles'; END IF;
 BEGIN
  INSERT INTO public.customer_companies(id,tenant_id,app_id,name,require_order_approval) VALUES(company,tenant,app,'Temporary company approval test',true);
  UPDATE public.tenant_memberships SET company_id=company,is_primary_contact=true WHERE id=admin_membership;
  INSERT INTO public.tenant_memberships(profile_id,tenant_id,app_id,company_id,role,is_active,is_primary_contact) VALUES(member_actor,tenant,app,company,'customer',true,false);
  INSERT INTO public.orders(id,user_id,ordered_by_profile_id,tenant_id,app_id,order_status) VALUES(cart,member_actor,member_actor,tenant,app,'cart');
  result:=public.create_company_approval(member_actor,company,cart,jsonb_build_object('id',oid,'tenant_id',tenant,'app_id',app,'user_id',member_actor,'ordered_by_profile_id',member_actor,'approval_company_id',company,'admin_status','pending_approval','customer_status','pending_approval','payment_status','unpaid','order_status','quoted','order_number','TEST-COMPANY-APPROVAL','total_amount',100,'amount_due',100),jsonb_build_object('order_jobs',jsonb_build_array(jsonb_build_object('id',job,'order_id',oid,'tenant_id',tenant,'app_id',app,'product_name','Temporary approved manual','quantity',1,'net_price',100,'gross_price',100,'job_number','TEST-COMPANY-APPROVAL-1','sequence_no',1))));
  IF (result->>'order_id')::uuid<>oid OR NOT EXISTS(SELECT 1 FROM public.company_order_approvals WHERE order_id=oid AND status='pending') THEN RAISE EXCEPTION 'Request creation failed'; END IF;
  result:=public.create_company_approval(member_actor,company,cart,'{}','{}');
  IF (result->>'order_id')::uuid<>oid OR result->>'duplicate'<>'true' THEN RAISE EXCEPTION 'Cart idempotency failed'; END IF;
  blocked:=false; BEGIN PERFORM public.decide_company_approval(member_actor,oid,'approved',NULL);EXCEPTION WHEN raise_exception THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'Member could self-approve'; END IF;
  PERFORM set_config('app.creating_company_request','',true);
  blocked:=false;BEGIN UPDATE public.order_jobs SET net_price=1 WHERE id=job;EXCEPTION WHEN raise_exception THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'Pending job could be edited';END IF;
  result:=public.decide_company_approval(admin_actor,oid,'approved',NULL);
  IF result->>'status'<>'approved' OR NOT EXISTS(SELECT 1 FROM public.orders WHERE id=oid AND payment_status='unpaid' AND submitted_at IS NOT NULL) THEN RAISE EXCEPTION 'Approval incorrectly recorded payment'; END IF;
  result:=public.decide_company_approval(admin_actor,oid,'approved',NULL);
  IF result->>'duplicate'<>'true' THEN RAISE EXCEPTION 'Decision idempotency failed';END IF;
  blocked:=false;BEGIN PERFORM public.decide_company_approval(admin_actor,oid,'declined','Changed mind');EXCEPTION WHEN raise_exception THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'Decision could be reversed';END IF;
  blocked:=false;BEGIN UPDATE public.order_jobs SET job_status='approved_for_production' WHERE id=job;EXCEPTION WHEN raise_exception THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'Unpaid job could reach production';END IF;
  RAISE SQLSTATE 'Z0001' USING MESSAGE='Rollback successful approval fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public.orders WHERE id IN(cart,oid)) OR EXISTS(SELECT 1 FROM public.customer_companies WHERE id=company) THEN RAISE EXCEPTION 'Approval fixtures were not removed';END IF;
END $tests$;