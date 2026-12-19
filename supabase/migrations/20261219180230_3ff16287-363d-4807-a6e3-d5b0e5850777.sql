ALTER TABLE public.imposition_templates
  ADD COLUMN IF NOT EXISTS auto_mirror_bleed boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.imposition_templates.auto_mirror_bleed IS
  'When the template has bleed and the artwork has none, the print server mirrors the page edges outward to manufacture bleed at imposition time. Never applied to templates without bleed.';