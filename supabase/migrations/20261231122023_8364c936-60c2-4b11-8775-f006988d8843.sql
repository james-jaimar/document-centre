ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS sender_role text;

COMMENT ON COLUMN public.messages.sender_role IS
  'Role captured when the message was written; production identifies an external print partner.';

CREATE POLICY messages_print_partner_read_internal_only
ON public.messages
AS RESTRICTIVE
FOR SELECT
TO authenticated
USING (
  NOT public.user_is_production_only(tenant_id)
  OR (
    is_internal = true
    AND sender_type <> 'customer'
  )
);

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
    AND sender_profile_id = auth.uid()
  )
);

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
    AND sender_profile_id = auth.uid()
  )
)
WITH CHECK (
  NOT public.user_is_production_only(tenant_id)
  OR (
    is_internal = true
    AND sender_type = 'admin'
    AND recipient_type = 'admin'
    AND sender_profile_id = auth.uid()
  )
);

CREATE POLICY message_attachments_print_partner_read_internal_only
ON public.message_attachments
AS RESTRICTIVE
FOR SELECT
TO authenticated
USING (
  NOT public.user_is_production_only(tenant_id)
  OR EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = message_attachments.message_id
      AND m.is_internal = true
      AND m.sender_type <> 'customer'
  )
);

CREATE POLICY timeline_events_print_partner_no_customer_messages
ON public.timeline_events
AS RESTRICTIVE
FOR SELECT
TO authenticated
USING (
  NOT public.user_is_production_only(tenant_id)
  OR event_type <> 'message_sent'
  OR visibility = 'admin'
);

CREATE OR REPLACE FUNCTION public.get_unread_message_counts_for_staff(
  p_tenant_id uuid,
  p_branch_id uuid DEFAULT NULL
)
RETURNS TABLE(order_id uuid, unread_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.order_id, count(*)::bigint
  FROM public.messages m
  WHERE NOT public.user_is_production_only(p_tenant_id)
    AND m.sender_type = 'customer'
    AND m.read_by_staff_at IS NULL
    AND m.tenant_id = p_tenant_id
    AND (p_branch_id IS NULL OR m.branch_id = p_branch_id)
  GROUP BY m.order_id;
$$;

GRANT EXECUTE ON FUNCTION public.get_unread_message_counts_for_staff(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_order_messages_read_staff(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.messages
  SET read_by_staff_at = now()
  WHERE order_id = p_order_id
    AND sender_type = 'customer'
    AND read_by_staff_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = p_order_id
        AND public.user_is_production_only(o.tenant_id)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.mark_order_messages_read_staff(uuid) TO authenticated;