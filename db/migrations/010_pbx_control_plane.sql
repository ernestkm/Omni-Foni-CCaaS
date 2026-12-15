-- Omni-Foni-owned PBX domains and extensions.
-- Forward-only. Apply after 009_connector_data.sql.

CREATE TABLE IF NOT EXISTS pbx_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  context text NOT NULL DEFAULT 'default',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  UNIQUE (name)
);

ALTER TABLE pbx_domains ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_domains;
CREATE POLICY tenant_isolation ON pbx_domains
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_domains TO app_user;

CREATE TABLE IF NOT EXISTS pbx_extensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  extension text NOT NULL,
  display_name text NOT NULL,
  a1_hash char(32) NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, extension)
);

ALTER TABLE pbx_extensions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_extensions;
CREATE POLICY tenant_isolation ON pbx_extensions
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS pbx_extensions_tenant_idx ON pbx_extensions (tenant_id, domain_id);
GRANT SELECT, INSERT, UPDATE ON pbx_extensions TO app_user;

-- Directory and dialplan lookups for mod_xml_curl. These run without a tenant
-- session, so they are SECURITY DEFINER and return only routing data.
CREATE OR REPLACE FUNCTION pbx_directory_lookup(p_domain text, p_extension text)
RETURNS TABLE(domain_name text, context text, extension text, display_name text, a1_hash text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT d.name, d.context, e.extension, e.display_name, e.a1_hash::text
  FROM pbx_domains d
  JOIN pbx_extensions e ON e.domain_id = d.id
  WHERE d.name = p_domain AND e.extension = p_extension AND e.enabled
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION pbx_dialplan_lookup(p_context text)
RETURNS TABLE(domain_name text, context text, extension text, display_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT d.name, d.context, e.extension, e.display_name
  FROM pbx_domains d
  JOIN pbx_extensions e ON e.domain_id = d.id
  WHERE e.enabled AND (d.context = p_context OR d.name = p_context)
  ORDER BY e.extension;
$$;

GRANT EXECUTE ON FUNCTION pbx_directory_lookup(text, text) TO app_user;
GRANT EXECUTE ON FUNCTION pbx_dialplan_lookup(text) TO app_user;
