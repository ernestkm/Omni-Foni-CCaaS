-- PBX IVR menus and options. Forward-only. Apply after 011_pbx_ring_groups.sql.

CREATE TABLE IF NOT EXISTS pbx_ivr_menus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  number text NOT NULL,
  name text NOT NULL,
  greeting text NOT NULL DEFAULT 'tone_stream://%(300,0,440)',
  timeout_seconds integer NOT NULL DEFAULT 5 CHECK (timeout_seconds BETWEEN 1 AND 60),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, number)
);

ALTER TABLE pbx_ivr_menus ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_ivr_menus;
CREATE POLICY tenant_isolation ON pbx_ivr_menus
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_ivr_menus TO app_user;

CREATE TABLE IF NOT EXISTS pbx_ivr_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  menu_id uuid NOT NULL REFERENCES pbx_ivr_menus(id) ON DELETE CASCADE,
  digit text NOT NULL CHECK (digit ~ '^[0-9*#]$'),
  target text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  UNIQUE (menu_id, digit)
);

ALTER TABLE pbx_ivr_options ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_ivr_options;
CREATE POLICY tenant_isolation ON pbx_ivr_options
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS pbx_ivr_options_menu_idx ON pbx_ivr_options (menu_id, position);
GRANT SELECT, INSERT, UPDATE ON pbx_ivr_options TO app_user;

CREATE OR REPLACE FUNCTION pbx_ivr_lookup(p_context text)
RETURNS TABLE(number text, domain_name text, context text, greeting text,
              timeout_seconds integer, max_attempts integer, options jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT m.number, d.name, d.context, m.greeting, m.timeout_seconds, m.max_attempts,
         coalesce(jsonb_agg(jsonb_build_object('digit', o.digit, 'target', o.target)
           ORDER BY o.position) FILTER (WHERE o.digit IS NOT NULL), '[]'::jsonb)
  FROM pbx_ivr_menus m
  JOIN pbx_domains d ON d.id = m.domain_id
  LEFT JOIN pbx_ivr_options o ON o.menu_id = m.id
  WHERE m.enabled AND (d.context = p_context OR d.name = p_context)
  GROUP BY m.id, m.number, d.name, d.context, m.greeting, m.timeout_seconds, m.max_attempts;
$$;

GRANT EXECUTE ON FUNCTION pbx_ivr_lookup(text) TO app_user;
