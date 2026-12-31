DROP POLICY IF EXISTS messages_print_partner_insert_internal_only ON public.messages;
CREATE POLICY messages_print_partner_insert_internal_only
ON public.messages
AS RESTRICTIVE
FOR INSERT
TO authenticated
WITH CHECK (
  NOT public.user_is_production_only(tenant_id)
  OR (
    is_internal = true
    AND sender_type = 'admin'
    AND recipient_type = 'admin'
    AND sender_profile_id = (select auth.uid())
  )
);

DROP POLICY IF EXISTS messages_print_partner_update_own_internal ON public.messages;
CREATE POLICY messages_print_partner_update_own_internal
ON public.messages
AS RESTRICTIVE
FOR UPDATE
TO authenticated
USING (
  NOT public.user_is_production_only(tenant_id)
  OR (
    is_internal = true
    AND sender_type = 'admin'
    AND sender_profile_id = (select auth.uid())
  )
)
WITH CHECK (
  NOT public.user_is_production_only(tenant_id)
  OR (
    is_internal = true
    AND sender_type = 'admin'
    AND recipient_type = 'admin'
    AND sender_profile_id = (select auth.uid())
  )
);