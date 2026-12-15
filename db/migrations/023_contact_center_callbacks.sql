-- Durable callback requests. Forward-only. Apply after 022_pbx_conferences.sql.

CREATE TABLE IF NOT EXISTS cc_callbacks (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  item_id uuid NOT NULL,
  queue_id uuid NOT NULL,
  contact_ref text NOT NULL,
  scheduled_at bigint NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cc_callbacks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_callbacks;
CREATE POLICY tenant_isolation ON cc_callbacks
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS cc_callbacks_tenant_status_idx
  ON cc_callbacks (tenant_id, status, scheduled_at);

GRANT SELECT, INSERT, UPDATE ON cc_callbacks TO app_user;

CREATE OR REPLACE FUNCTION cc_routing_snapshot()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'waiting', coalesce((SELECT jsonb_agg(to_jsonb(w)) FROM cc_waiting_items w), '[]'::jsonb),
    'reservations', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM cc_reservations r WHERE r.status = 'active'), '[]'::jsonb),
    'callbacks', coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM cc_callbacks c WHERE c.status = 'scheduled'), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION cc_routing_snapshot() TO app_user;
