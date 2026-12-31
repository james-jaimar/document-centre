-- Isolated trigger regression: no real mailbox or credential is modified.
-- Run the complete file through the database migration tool.
DO $$
DECLARE
  doc_tenant uuid := '6532059c-3f63-4485-a351-d2e82c3ecffd';
  other_tenant uuid := '00000000-0000-0000-0000-000000000001';
  doc_branch uuid;
  rejected boolean;
BEGIN
  CREATE TEMP TABLE email_scope_regression (
    tenant_id uuid, branch_id uuid, from_email text, is_active boolean
  ) ON COMMIT DROP;
  CREATE TRIGGER email_scope_regression_guard
    BEFORE INSERT OR UPDATE ON email_scope_regression
    FOR EACH ROW EXECUTE FUNCTION public.enforce_email_account_scope();

  -- The existing platform sender remains permitted.
  INSERT INTO email_scope_regression VALUES (NULL, NULL, 'hello@document-centre.com', true);
  -- Only the owner's real tenant may activate the same sender.
  INSERT INTO email_scope_regression VALUES (doc_tenant, NULL, 'hello@document-centre.com', true);
  rejected := false;
  BEGIN
    INSERT INTO email_scope_regression VALUES (other_tenant, NULL, 'HELLO@DOCUMENT-CENTRE.COM', true);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'platform sender cannot be used for tenant or branch email' THEN RAISE; END IF;
    rejected := true;
  END;
  ASSERT rejected, 'Other tenants must not activate the platform sender';

  -- Inactive historical rows remain editable, but cannot be reactivated.
  INSERT INTO email_scope_regression VALUES (other_tenant, NULL, 'hello@document-centre.com', false);
  rejected := false;
  BEGIN
    UPDATE email_scope_regression SET is_active = true WHERE tenant_id = other_tenant;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'platform sender cannot be used for tenant or branch email' THEN RAISE; END IF;
    rejected := true;
  END;
  ASSERT rejected, 'Other tenants must not reactivate historical sender rows';
  INSERT INTO email_scope_regression VALUES (other_tenant, NULL, 'orders@example.com', true);

  SELECT id INTO doc_branch FROM public.branches WHERE tenant_id = doc_tenant AND slug = 'main';
  ASSERT doc_branch IS NOT NULL, 'The real Document Centre branch must exist';
  INSERT INTO email_scope_regression VALUES (doc_tenant, doc_branch, 'hello@document-centre.com', true);
  rejected := false;
  BEGIN
    INSERT INTO email_scope_regression VALUES (other_tenant, doc_branch, 'hello@document-centre.com', true);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'branch email account tenant mismatch' THEN RAISE; END IF;
    rejected := true;
  END;
  ASSERT rejected, 'The sender exception must not bypass branch ownership';
  rejected := false;
  BEGIN
    INSERT INTO email_scope_regression VALUES (doc_tenant, '00000000-0000-0000-0000-000000000000', 'hello@document-centre.com', true);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'email account branch does not exist' THEN RAISE; END IF;
    rejected := true;
  END;
  ASSERT rejected, 'Missing branches must remain blocked';
  ASSERT (SELECT count(*) FROM email_scope_regression) = 5, 'Only the permitted sender rows may survive';
END;
$$;