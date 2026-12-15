-- Message direction and delivery status for the unified inbox.
-- Forward-only. Apply after 017_pbx_voicemail.sql.

ALTER TABLE cc_messages
  ADD COLUMN IF NOT EXISTS direction text NOT NULL DEFAULT 'inbound'
    CHECK (direction IN ('inbound','outbound')),
  ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'received'
    CHECK (delivery_status IN ('received','queued','sent','failed'));

CREATE INDEX IF NOT EXISTS cc_messages_tenant_direction_idx
  ON cc_messages (tenant_id, direction, received_at DESC);
