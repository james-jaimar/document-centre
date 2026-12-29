CREATE OR REPLACE FUNCTION public.guard_pending_approval_order()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.admin_status = 'pending_approval' THEN RAISE EXCEPTION 'This order is waiting for approval'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.admin_status = 'pending_approval' THEN RAISE EXCEPTION 'Approval requests are created at checkout'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.admin_status = 'pending_approval' AND OLD.admin_status IS DISTINCT FROM 'pending_approval' THEN
    RAISE EXCEPTION 'Approval requests are created at checkout';
  END IF;
  IF OLD.admin_status = 'pending_approval'
     AND (to_jsonb(NEW) - ARRAY['po_number','cost_centre','updated_at'])
         IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['po_number','cost_centre','updated_at']) THEN
    RAISE EXCEPTION 'This order is waiting for approval';
  END IF;
  RETURN NEW;
END $function$;

CREATE TEMP TABLE company_approval_guard_test (
 id integer PRIMARY KEY, admin_status text, customer_status text, payment_status text,
 user_id uuid, total_amount numeric, metadata jsonb, po_number text, cost_centre text, updated_at timestamptz
) ON COMMIT DROP;
CREATE TRIGGER approval_test_guard BEFORE INSERT OR UPDATE OR DELETE ON company_approval_guard_test
 FOR EACH ROW EXECUTE FUNCTION public.guard_pending_approval_order();
DO $tests$
DECLARE old_sub text := current_setting('request.jwt.claim.sub',true); old_claims text := current_setting('request.jwt.claims',true); blocked boolean;
BEGIN
 PERFORM set_config('request.jwt.claims','{}',true);
 PERFORM set_config('request.jwt.claim.sub','',true);
 INSERT INTO company_approval_guard_test(id,admin_status,payment_status,user_id,total_amount,metadata)
 VALUES (1,'pending_approval','unpaid','00000000-0000-0000-0000-000000000001',100,'{}'),
        (2,'new_order','unpaid','00000000-0000-0000-0000-000000000001',100,'{}');
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 -- A browser cannot release a waiting order.
 blocked := false;
 BEGIN UPDATE company_approval_guard_test SET admin_status='new_order' WHERE id=1;
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Approval guard test failed: release'; END IF;
 -- A browser cannot mark it paid.
 blocked := false;
 BEGIN UPDATE company_approval_guard_test SET payment_status='paid' WHERE id=1;
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Approval guard test failed: payment'; END IF;
 -- A browser cannot change its price.
 blocked := false;
 BEGIN UPDATE company_approval_guard_test SET total_amount=1 WHERE id=1;
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Approval guard test failed: price'; END IF;
 -- A browser cannot reassign it.
 blocked := false;
 BEGIN UPDATE company_approval_guard_test SET user_id='00000000-0000-0000-0000-000000000002' WHERE id=1;
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Approval guard test failed: owner'; END IF;
 -- A browser cannot delete it.
 blocked := false;
 BEGIN DELETE FROM company_approval_guard_test WHERE id=1;
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Approval guard test failed: deletion'; END IF;
 -- A browser cannot invent a new approval request.
 blocked := false;
 BEGIN INSERT INTO company_approval_guard_test(id,admin_status) VALUES(3,'pending_approval');
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Approval guard test failed: insertion'; END IF;
 -- Optional customer references remain editable.
 UPDATE company_approval_guard_test SET po_number='PO-TEST',cost_centre='Training' WHERE id=1;
 IF NOT EXISTS(SELECT 1 FROM company_approval_guard_test WHERE id=1 AND po_number='PO-TEST' AND cost_centre='Training') THEN
 RAISE EXCEPTION 'Approval guard test failed: references'; END IF;
 -- Normal orders keep their existing behaviour.
 UPDATE company_approval_guard_test SET total_amount=200 WHERE id=2;
 IF NOT EXISTS(SELECT 1 FROM company_approval_guard_test WHERE id=2 AND total_amount=200) THEN
 RAISE EXCEPTION 'Approval guard test failed: normal order'; END IF;
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,'{}'),true);
END $tests$;