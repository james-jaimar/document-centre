-- ============ PrintFloor integration ============

CREATE TABLE public.printfloor_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  is_enabled boolean NOT NULL DEFAULT false,
  auto_send boolean NOT NULL DEFAULT true,
  endpoint_url text,
  secret_id uuid,
  secret_hint text,
  stages_synced_at timestamptz,
  last_tested_at timestamptz,
  last_test_ok boolean,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.printfloor_connections TO authenticated;
GRANT ALL ON public.printfloor_connections TO service_role;
ALTER TABLE public.printfloor_connections ENABLE ROW LEVEL SECURITY;
CREATE POLICY "printfloor_connections_admin_read" ON public.printfloor_connections
  FOR SELECT TO authenticated
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role(auth.uid(), 'platform_admin'::public.app_role));

CREATE TABLE public.printfloor_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  external_stage_id text NOT NULL,
  name text NOT NULL,
  group_name text,
  order_index integer NOT NULL DEFAULT 0,
  supports_parts boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  on_start_status text CHECK (on_start_status IS NULL OR on_start_status IN ('in_production','sent_to_print','qa','ready')),
  on_complete_status text CHECK (on_complete_status IS NULL OR on_complete_status IN ('in_production','sent_to_print','qa','ready')),
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, external_stage_id)
);
CREATE INDEX printfloor_stages_tenant_idx ON public.printfloor_stages (tenant_id, order_index);
GRANT SELECT, UPDATE ON public.printfloor_stages TO authenticated;
GRANT ALL ON public.printfloor_stages TO service_role;
ALTER TABLE public.printfloor_stages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "printfloor_stages_admin_read" ON public.printfloor_stages
  FOR SELECT TO authenticated
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role(auth.uid(), 'platform_admin'::public.app_role));
CREATE POLICY "printfloor_stages_admin_update" ON public.printfloor_stages
  FOR UPDATE TO authenticated
  USING (public.user_is_tenant_admin(tenant_id))
  WITH CHECK (public.user_is_tenant_admin(tenant_id));

-- Tenant admins may only change which job status a stage sets; everything
-- else on a stage row comes from the PrintFloor sync.
CREATE OR REPLACE FUNCTION public.printfloor_stages_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.role() = 'authenticated' THEN
    NEW.tenant_id := OLD.tenant_id;
    NEW.external_stage_id := OLD.external_stage_id;
    NEW.name := OLD.name;
    NEW.group_name := OLD.group_name;
    NEW.order_index := OLD.order_index;
    NEW.supports_parts := OLD.supports_parts;
    NEW.is_active := OLD.is_active;
    NEW.synced_at := OLD.synced_at;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_printfloor_stages_guard BEFORE UPDATE ON public.printfloor_stages
  FOR EACH ROW EXECUTE FUNCTION public.printfloor_stages_guard();

CREATE TABLE public.printfloor_stage_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  match_type text NOT NULL CHECK (match_type IN ('always','product','option')),
  product_family_id uuid REFERENCES public.product_families(id) ON DELETE CASCADE,
  option_name text,
  option_value text,
  stage_id uuid NOT NULL REFERENCES public.printfloor_stages(id) ON DELETE CASCADE,
  part text NOT NULL DEFAULT 'whole' CHECK (part IN ('whole','cover','text')),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (match_type <> 'product' OR product_family_id IS NOT NULL),
  CHECK (match_type <> 'option' OR (option_name IS NOT NULL AND btrim(option_name) <> ''))
);
CREATE INDEX printfloor_stage_rules_tenant_idx ON public.printfloor_stage_rules (tenant_id);
CREATE INDEX printfloor_stage_rules_stage_idx ON public.printfloor_stage_rules (stage_id);
CREATE INDEX printfloor_stage_rules_family_idx ON public.printfloor_stage_rules (product_family_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.printfloor_stage_rules TO authenticated;
GRANT ALL ON public.printfloor_stage_rules TO service_role;
ALTER TABLE public.printfloor_stage_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY "printfloor_stage_rules_admin_read" ON public.printfloor_stage_rules
  FOR SELECT TO authenticated
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role(auth.uid(), 'platform_admin'::public.app_role));
CREATE POLICY "printfloor_stage_rules_admin_insert" ON public.printfloor_stage_rules
  FOR INSERT TO authenticated WITH CHECK (public.user_is_tenant_admin(tenant_id));
CREATE POLICY "printfloor_stage_rules_admin_update" ON public.printfloor_stage_rules
  FOR UPDATE TO authenticated
  USING (public.user_is_tenant_admin(tenant_id)) WITH CHECK (public.user_is_tenant_admin(tenant_id));
CREATE POLICY "printfloor_stage_rules_admin_delete" ON public.printfloor_stage_rules
  FOR DELETE TO authenticated USING (public.user_is_tenant_admin(tenant_id));

-- A rule may only point at a stage belonging to the same print shop.
CREATE OR REPLACE FUNCTION public.printfloor_stage_rules_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.printfloor_stages s
    WHERE s.id = NEW.stage_id AND s.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Stage does not belong to this print shop';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_printfloor_stage_rules_guard BEFORE INSERT OR UPDATE ON public.printfloor_stage_rules
  FOR EACH ROW EXECUTE FUNCTION public.printfloor_stage_rules_guard();

CREATE TABLE public.printfloor_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  job_id uuid NOT NULL UNIQUE REFERENCES public.order_jobs(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','skipped')),
  attempts integer NOT NULL DEFAULT 0,
  stages jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  floor_job_id text,
  floor_reference text,
  floor_status text,
  floor_progress jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_error text,
  requested_by uuid,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX printfloor_dispatches_tenant_idx ON public.printfloor_dispatches (tenant_id, status);
CREATE INDEX printfloor_dispatches_order_idx ON public.printfloor_dispatches (order_id);
GRANT SELECT ON public.printfloor_dispatches TO authenticated;
GRANT ALL ON public.printfloor_dispatches TO service_role;
ALTER TABLE public.printfloor_dispatches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "printfloor_dispatches_admin_read" ON public.printfloor_dispatches
  FOR SELECT TO authenticated
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role(auth.uid(), 'platform_admin'::public.app_role));
CREATE TRIGGER trg_printfloor_dispatches_updated_at BEFORE UPDATE ON public.printfloor_dispatches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_printfloor_connections_updated_at BEFORE UPDATE ON public.printfloor_connections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.printfloor_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  dispatch_id uuid REFERENCES public.printfloor_dispatches(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, event_id)
);
CREATE INDEX printfloor_events_dispatch_idx ON public.printfloor_events (dispatch_id, created_at);
GRANT SELECT ON public.printfloor_events TO authenticated;
GRANT ALL ON public.printfloor_events TO service_role;
ALTER TABLE public.printfloor_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "printfloor_events_admin_read" ON public.printfloor_events
  FOR SELECT TO authenticated
  USING (public.user_is_tenant_admin(tenant_id) OR public.has_role(auth.uid(), 'platform_admin'::public.app_role));

-- Internal token: lets the database start a hand-off without exposing a key in code.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'printfloor_internal_token') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'printfloor_internal_token');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.printfloor_internal_token()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, vault AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'printfloor_internal_token' LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.printfloor_internal_token() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.printfloor_internal_token() TO service_role;

-- Queue a job for PrintFloor when it becomes approved for production.
CREATE OR REPLACE FUNCTION public.printfloor_queue_job()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, vault AS $$
DECLARE
  v_dispatch_id uuid;
  v_token text;
BEGIN
  IF NEW.job_status <> 'approved_for_production' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.job_status IS NOT DISTINCT FROM NEW.job_status THEN
    RETURN NULL;
  END IF;

  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM public.printfloor_connections c
      WHERE c.tenant_id = NEW.tenant_id AND c.is_enabled AND c.auto_send
        AND c.endpoint_url IS NOT NULL AND c.secret_id IS NOT NULL
    ) THEN
      RETURN NULL;
    END IF;

    INSERT INTO public.printfloor_dispatches (tenant_id, order_id, job_id, status)
    VALUES (NEW.tenant_id, NEW.order_id, NEW.id, 'pending')
    ON CONFLICT (job_id) DO NOTHING
    RETURNING id INTO v_dispatch_id;

    IF v_dispatch_id IS NULL THEN
      RETURN NULL;
    END IF;

    v_token := public.printfloor_internal_token();
    PERFORM net.http_post(
      url := 'https://lcvdhtaqoumyokjqaqfw.supabase.co/functions/v1/printfloor-dispatch',
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Internal-Token', v_token),
      body := jsonb_build_object('dispatch_id', v_dispatch_id),
      timeout_milliseconds := 5000
    );
  EXCEPTION WHEN OTHERS THEN
    NULL; -- never block an order; staff can resend from the order
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.printfloor_queue_job() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_order_jobs_printfloor_upd AFTER UPDATE OF job_status ON public.order_jobs
  FOR EACH ROW EXECUTE FUNCTION public.printfloor_queue_job();
CREATE TRIGGER trg_order_jobs_printfloor_ins AFTER INSERT ON public.order_jobs
  FOR EACH ROW EXECUTE FUNCTION public.printfloor_queue_job();