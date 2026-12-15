-- Link contact-center agents to their SIP extension for presence updates.
-- Forward-only. Apply after 019_outbound_delivery.sql.

ALTER TABLE cc_agents ADD COLUMN IF NOT EXISTS sip_extension text;

CREATE UNIQUE INDEX IF NOT EXISTS cc_agents_tenant_sip_idx
  ON cc_agents (tenant_id, sip_extension)
  WHERE sip_extension IS NOT NULL;
