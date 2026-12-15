ALTER TABLE public.printfloor_stages
  ADD COLUMN IF NOT EXISTS specifications jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS speed_unit text;

ALTER TABLE public.printfloor_stage_rules
  ADD COLUMN IF NOT EXISTS specification_id text,
  ADD COLUMN IF NOT EXISTS specification_name text;

ALTER TABLE public.printfloor_dispatches
  ADD COLUMN IF NOT EXISTS warnings jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Factory-owned stage fields can only be changed by the stage sync.
CREATE OR REPLACE FUNCTION public.printfloor_stages_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
    NEW.specifications := OLD.specifications;
    NEW.speed_unit := OLD.speed_unit;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

-- A rule's option must be one of its stage's options; its name is copied from the stage.
CREATE OR REPLACE FUNCTION public.printfloor_stage_rules_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_specs jsonb;
  v_name text;
BEGIN
  SELECT s.specifications INTO v_specs
  FROM public.printfloor_stages s
  WHERE s.id = NEW.stage_id AND s.tenant_id = NEW.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stage does not belong to this print shop';
  END IF;

  NEW.specification_id := NULLIF(btrim(COALESCE(NEW.specification_id, '')), '');
  IF NEW.specification_id IS NULL THEN
    NEW.specification_name := NULL;
  ELSIF TG_OP = 'INSERT'
     OR NEW.specification_id IS DISTINCT FROM OLD.specification_id
     OR NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    SELECT x->>'name' INTO v_name
    FROM jsonb_array_elements(COALESCE(v_specs, '[]'::jsonb)) x
    WHERE x->>'id' = NEW.specification_id
    LIMIT 1;
    IF v_name IS NULL THEN
      RAISE EXCEPTION 'That option is not one of this stage''s options';
    END IF;
    NEW.specification_name := v_name;
  ELSE
    -- Unchanged: keep the stored name even if the factory has since removed the option.
    NEW.specification_name := OLD.specification_name;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;