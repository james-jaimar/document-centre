-- Trigger function: never needs to be called directly.
REVOKE EXECUTE ON FUNCTION public.guard_print_partner_money() FROM PUBLIC, anon, authenticated;

-- Policies and the money guard call these as the table owner / definer, so
-- move the definer logic behind invoker wrappers is not needed: keep them
-- callable only where row-level security evaluates them.
REVOKE EXECUTE ON FUNCTION public.user_is_production_only(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.order_commercials_hidden(uuid) FROM PUBLIC, anon;