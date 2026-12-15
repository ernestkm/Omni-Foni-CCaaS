-- Persistent contact-center queue and agent configuration.
-- Forward-only. Apply after 012_pbx_ivr.sql.

CREATE TABLE IF NOT EXISTS cc_queues (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  channel text NOT NULL DEFAULT 'chat',
  skills text[] NOT NULL DEFAULT '{}',
  required_skills text[] NOT NULL DEFAULT '{}',
  strategy text NOT NULL DEFAULT 'longest_idle',
  max_wait_ms integer NOT NULL DEFAULT 300000,
  overflow_queue uuid,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cc_queues ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_queues;
CREATE POLICY tenant_isolation ON cc_queues
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON cc_queues TO app_user;

CREATE TABLE IF NOT EXISTS cc_agents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL DEFAULT '',
  skills text[] NOT NULL DEFAULT '{}',
  channels text[] NOT NULL DEFAULT '{}',
  capacity integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'offline',
  load integer NOT NULL DEFAULT 0,
  last_assigned_at bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cc_agents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_agents;
CREATE POLICY tenant_isolation ON cc_agents
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON cc_agents TO app_user;

CREATE OR REPLACE FUNCTION cc_config_snapshot()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'queues', coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM cc_queues q), '[]'::jsonb),
    'agents', coalesce((SELECT jsonb_agg(to_jsonb(a)) FROM cc_agents a), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION cc_config_snapshot() TO app_user;
