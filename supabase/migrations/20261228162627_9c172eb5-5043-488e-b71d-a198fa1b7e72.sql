CREATE OR REPLACE FUNCTION public.print_programmes_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.tenant_id <> OLD.tenant_id OR NEW.app_id <> OLD.app_id OR NEW.profile_id <> OLD.profile_id THEN
      RAISE EXCEPTION 'A programme cannot change owner or shop';
    END IF;
    IF OLD.status <> 'draft' AND (NEW.plan IS DISTINCT FROM OLD.plan OR NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.programme_number IS DISTINCT FROM OLD.programme_number OR NEW.name IS DISTINCT FROM OLD.name OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.needed_by IS DISTINCT FROM OLD.needed_by OR NEW.branch_id IS DISTINCT FROM OLD.branch_id) THEN
      RAISE EXCEPTION 'A submitted programme cannot be changed';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
      IF NEW.snapshot IS NULL THEN RAISE EXCEPTION 'A submitted programme needs its frozen summary'; END IF;
      NEW.programme_number := 'PRG-' || lpad(nextval('public.print_programme_number_seq')::text, 5, '0');
      NEW.submitted_at := now();
    END IF;
  END IF;
  IF NEW.branch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = NEW.branch_id AND b.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Programme branch must belong to its shop';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER print_programmes_guard ON public.print_programmes;
CREATE TRIGGER print_programmes_guard BEFORE INSERT OR UPDATE ON public.print_programmes
FOR EACH ROW EXECUTE FUNCTION public.print_programmes_guard();