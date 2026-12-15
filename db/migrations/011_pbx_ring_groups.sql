-- PBX ring groups. Forward-only. Apply after 010_pbx_control_plane.sql.

CREATE TABLE IF NOT EXISTS pbx_ring_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  number text NOT NULL,
  name text NOT NULL,
  strategy text NOT NULL DEFAULT 'simultaneous' CHECK (strategy IN ('simultaneous','sequential')),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, number)
);

ALTER TABLE pbx_ring_groups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_ring_groups;
CREATE POLICY tenant_isolation ON pbx_ring_groups
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_ring_groups TO app_user;

CREATE TABLE IF NOT EXISTS pbx_ring_group_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  ring_group_id uuid NOT NULL REFERENCES pbx_ring_groups(id) ON DELETE CASCADE,
  extension text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  UNIQUE (ring_group_id, extension)
);

ALTER TABLE pbx_ring_group_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_ring_group_members;
CREATE POLICY tenant_isolation ON pbx_ring_group_members
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS pbx_ring_group_members_group_idx
  ON pbx_ring_group_members (ring_group_id, position);
GRANT SELECT, INSERT, UPDATE ON pbx_ring_group_members TO app_user;

CREATE OR REPLACE FUNCTION pbx_ring_group_lookup(p_context text)
RETURNS TABLE(number text, domain_name text, context text, strategy text, members text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT r.number, d.name, d.context, r.strategy,
         string_agg(m.extension, ',' ORDER BY m.position)
  FROM pbx_ring_groups r
  JOIN pbx_domains d ON d.id = r.domain_id
  JOIN pbx_ring_group_members m ON m.ring_group_id = r.id
  WHERE r.enabled AND (d.context = p_context OR d.name = p_context)
  GROUP BY r.id, r.number, d.name, d.context, r.strategy;
$$;

GRANT EXECUTE ON FUNCTION pbx_ring_group_lookup(text) TO app_user;
