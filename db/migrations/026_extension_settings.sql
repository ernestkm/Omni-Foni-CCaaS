-- Per-extension do-not-disturb and call forwarding.
-- Forward-only. Apply after 025_approval_verification.sql.

ALTER TABLE pbx_extensions
  ADD COLUMN IF NOT EXISTS dnd boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS forward_to text,
  ADD COLUMN IF NOT EXISTS forward_mode text NOT NULL DEFAULT 'always'
    CHECK (forward_mode IN ('always', 'busy', 'no_answer'));

DROP FUNCTION IF EXISTS pbx_dialplan_lookup(text);

CREATE FUNCTION pbx_dialplan_lookup(p_context text)
RETURNS TABLE(domain_name text, context text, extension text, display_name text,
              dnd boolean, forward_to text, forward_mode text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT d.name, d.context, e.extension, e.display_name,
         e.dnd, e.forward_to, e.forward_mode
  FROM pbx_domains d
  JOIN pbx_extensions e ON e.domain_id = d.id
  WHERE e.enabled AND (d.context = p_context OR d.name = p_context)
  ORDER BY e.extension;
$$;

GRANT EXECUTE ON FUNCTION pbx_dialplan_lookup(text) TO app_user;
