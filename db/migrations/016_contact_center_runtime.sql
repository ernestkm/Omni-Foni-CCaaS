-- Durable contact-center waiting items and reservations.
-- Forward-only. Apply after 015_pbx_cdr_recording.sql.

CREATE TABLE IF NOT EXISTS cc_waiting_items (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  queue_id uuid NOT NULL,
  channel text NOT NULL,
  priority integer NOT NULL DEFAULT 5,
  skills text[] NOT NULL DEFAULT '{}',
  required_skills text[] NOT NULL DEFAULT '{}',
  enqueued_at bigint NOT NULL,
  sla_due_at bigint NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  contact_ref text,
  callback_allowed boolean NOT NULL DEFAULT false,
  sla_breached boolean NOT NULL DEFAULT false
);

ALTER TABLE cc_waiting_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_waiting_items;
CREATE POLICY tenant_isolation ON cc_waiting_items
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_waiting_items_tenant_queue_idx
  ON cc_waiting_items (tenant_id, queue_id, priority, enqueued_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON cc_waiting_items TO app_user;

CREATE TABLE IF NOT EXISTS cc_reservations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  item_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  queue_id uuid NOT NULL,
  created_at bigint NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','released','completed'))
);

ALTER TABLE cc_reservations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_reservations;
CREATE POLICY tenant_isolation ON cc_reservations
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_reservations_tenant_status_idx
  ON cc_reservations (tenant_id, status, created_at);
GRANT SELECT, INSERT, UPDATE ON cc_reservations TO app_user;

CREATE OR REPLACE FUNCTION cc_routing_snapshot()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'waiting', coalesce((SELECT jsonb_agg(to_jsonb(w)) FROM cc_waiting_items w), '[]'::jsonb),
    'reservations', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM cc_reservations r WHERE r.status = 'active'), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION cc_routing_snapshot() TO app_user;
