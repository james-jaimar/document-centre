CREATE OR REPLACE FUNCTION public.set_bookshelf_cover_thumbnail(_item_id uuid, _path text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid;
BEGIN
  IF auth.uid() IS NULL OR COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  SELECT tenant_id INTO _tenant FROM bookshelf_items
   WHERE id = _item_id AND profile_id = auth.uid() AND archived_at IS NULL;
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Not found'; END IF;
  IF _path IS NULL OR _path NOT LIKE 'tenants/' || _tenant || '/bookshelf/' || _item_id || '/cover-thumb-%.jpg' THEN
    RAISE EXCEPTION 'Invalid path';
  END IF;
  -- Display-only field; never read by pricing or production.
  UPDATE bookshelf_items SET snapshot = jsonb_set(snapshot, '{cover_thumbnail_path}', to_jsonb(_path))
   WHERE id = _item_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_bookshelf_cover_thumbnail(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_bookshelf_cover_thumbnail(uuid, text) TO authenticated, service_role;