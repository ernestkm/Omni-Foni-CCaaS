-- PBX call detail records from mod_xml_cdr.
-- Forward-only. Apply after 013_contact_center_config.sql.

CREATE TABLE IF NOT EXISTS pbx_cdr (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  call_id uuid NOT NULL,
  domain_name text,
  direction text,
  caller_number text,
  destination_number text,
  started_at timestamptz,
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer NOT NULL DEFAULT 0,
  billsec_seconds integer NOT NULL DEFAULT 0,
  hangup_cause text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, call_id)
);

ALTER TABLE pbx_cdr ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_cdr;
CREATE POLICY tenant_isolation ON pbx_cdr
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS pbx_cdr_tenant_started_idx
  ON pbx_cdr (tenant_id, started_at DESC);

GRANT SELECT, INSERT, UPDATE ON pbx_cdr TO app_user;

CREATE OR REPLACE FUNCTION pbx_tenant_for_domain(p_domain text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT tenant_id FROM pbx_domains WHERE name = p_domain LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION pbx_tenant_for_domain(text) TO app_user;
