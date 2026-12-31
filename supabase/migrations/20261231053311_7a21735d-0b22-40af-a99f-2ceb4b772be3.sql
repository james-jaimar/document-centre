CREATE OR REPLACE FUNCTION public.enforce_email_account_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_branch_tenant_id uuid;
BEGIN
  IF NEW.branch_id IS NOT NULL THEN
    SELECT b.tenant_id INTO v_branch_tenant_id
    FROM public.branches b
    WHERE b.id = NEW.branch_id;

    IF v_branch_tenant_id IS NULL THEN
      RAISE EXCEPTION 'email account branch does not exist';
    END IF;

    IF NEW.tenant_id IS NULL OR NEW.tenant_id <> v_branch_tenant_id THEN
      RAISE EXCEPTION 'branch email account tenant mismatch';
    END IF;
  END IF;

  IF NEW.is_active
     AND (NEW.tenant_id IS NOT NULL OR NEW.branch_id IS NOT NULL)
     AND lower(NEW.from_email) = 'hello@document-centre.com'
     AND NEW.tenant_id IS DISTINCT FROM '6532059c-3f63-4485-a351-d2e82c3ecffd'::uuid THEN
    RAISE EXCEPTION 'platform sender cannot be used for tenant or branch email';
  END IF;

  RETURN NEW;
END;
$$;