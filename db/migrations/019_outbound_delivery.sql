-- Outbound delivery tracking and a cross-tenant queue for the sender worker.
-- Forward-only. Apply after 018_message_direction.sql.

ALTER TABLE cc_messages
  ADD COLUMN IF NOT EXISTS delivery_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text;

CREATE TABLE IF NOT EXISTS cc_outbound_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  message_id uuid NOT NULL,
  channel text NOT NULL,
  contact_ref text,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'delivered' CHECK (status IN ('delivered','failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cc_outbound_deliveries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_outbound_deliveries;
CREATE POLICY tenant_isolation ON cc_outbound_deliveries
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_outbound_deliveries_tenant_idx
  ON cc_outbound_deliveries (tenant_id, created_at DESC);
GRANT SELECT, INSERT ON cc_outbound_deliveries TO app_user;

CREATE OR REPLACE FUNCTION cc_outbound_queue(p_limit integer DEFAULT 50)
RETURNS TABLE(id uuid, tenant_id uuid, channel text, contact_ref text, body text,
              external_id text, metadata jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id, m.tenant_id, m.channel, m.contact_ref, m.body, m.external_id, m.metadata
  FROM cc_messages m
  WHERE m.direction = 'outbound' AND m.delivery_status = 'queued'
  ORDER BY m.received_at ASC
  LIMIT greatest(1, least(coalesce(p_limit, 50), 200));
$$;

GRANT EXECUTE ON FUNCTION cc_outbound_queue(integer) TO app_user;
