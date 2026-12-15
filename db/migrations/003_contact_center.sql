-- Contact-center persistence: omnichannel messages and supervisor audit.
-- Forward-only. Apply after 002_audit_index.sql.

CREATE TABLE IF NOT EXISTS cc_messages (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  channel text NOT NULL CHECK (channel IN ('whatsapp','sms','chat','email','voice')),
  external_id text NOT NULL,
  contact_ref text,
  body text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel, external_id)
);

ALTER TABLE cc_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_messages;
CREATE POLICY tenant_isolation ON cc_messages
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS cc_messages_tenant_received_idx
  ON cc_messages (tenant_id, received_at DESC);

GRANT SELECT, INSERT ON cc_messages TO app_user;

CREATE TABLE IF NOT EXISTS cc_audit (
  seq bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  actor text NOT NULL,
  action text NOT NULL,
  target text,
  reason text,
  decision text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cc_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_audit;
CREATE POLICY tenant_isolation ON cc_audit
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS cc_audit_tenant_seq_idx ON cc_audit (tenant_id, seq DESC);

GRANT SELECT, INSERT ON cc_audit TO app_user;
GRANT USAGE, SELECT ON SEQUENCE cc_audit_seq_seq TO app_user;
REVOKE UPDATE, DELETE ON cc_audit FROM app_user;
