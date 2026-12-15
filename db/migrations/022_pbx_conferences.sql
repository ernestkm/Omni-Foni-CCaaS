-- PBX conference rooms. Forward-only. Apply after 021_workflow_events.sql.

CREATE TABLE IF NOT EXISTS pbx_conferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  number text NOT NULL,
  name text NOT NULL,
  max_members integer NOT NULL DEFAULT 50 CHECK (max_members BETWEEN 2 AND 500),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, number)
);

ALTER TABLE pbx_conferences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_conferences;
CREATE POLICY tenant_isolation ON pbx_conferences
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_conferences TO app_user;

CREATE OR REPLACE FUNCTION pbx_conference_lookup(p_context text)
RETURNS TABLE(id uuid, number text, domain_name text, context text, name text, max_members integer)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.number, d.name, d.context, c.name, c.max_members
  FROM pbx_conferences c
  JOIN pbx_domains d ON d.id = c.domain_id
  WHERE c.enabled AND (d.context = p_context OR d.name = p_context)
  ORDER BY c.number;
$$;

GRANT EXECUTE ON FUNCTION pbx_conference_lookup(text) TO app_user;
