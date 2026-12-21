ALTER TABLE public.platform_pricing_regions
  ADD COLUMN IF NOT EXISTS onboarding_fee numeric NOT NULL DEFAULT 0;

UPDATE public.platform_pricing_regions SET onboarding_fee = CASE region_code
  WHEN 'ZA' THEN 2500
  WHEN 'UK' THEN 125
  WHEN 'US' THEN 150
  WHEN 'EU' THEN 125
  WHEN 'AU' THEN 200
  WHEN 'CA' THEN 200
  ELSE onboarding_fee END;