-- Per-domain caller blocking. Forward-only. Apply after 026_extension_settings.sql.

CREATE TABLE IF NOT EXISTS pbx_blocked_numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  number text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, number)
);

ALTER TABLE pbx_blocked_numbers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_blocked_numbers;
CREATE POLICY tenant_isolation ON pbx_blocked_numbers
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, DELETE ON pbx_blocked_numbers TO app_user;

CREATE OR REPLACE FUNCTION pbx_blocked_lookup(p_context text)
RETURNS TABLE(number text, reason text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT b.number, b.reason
  FROM pbx_blocked_numbers b
  JOIN pbx_domains d ON d.id = b.domain_id
  WHERE d.context = p_context OR d.name = p_context;
$$;

GRANT EXECUTE ON FUNCTION pbx_blocked_lookup(text) TO app_user;
