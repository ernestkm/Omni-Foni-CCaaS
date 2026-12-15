-- Persistent human approvals and audit-chain integrity.
-- Forward-only. Apply after 004_agentic_ai.sql.

CREATE TABLE IF NOT EXISTS ai_approvals (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  tool text NOT NULL,
  args jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  requested_by text,
  risk text NOT NULL CHECK (risk IN ('read','write','privileged')),
  status text NOT NULL CHECK (status IN ('pending','approved','rejected','expired','executed')),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  decided_by text,
  decision_reason text
);

ALTER TABLE ai_approvals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_approvals;
CREATE POLICY tenant_isolation ON ai_approvals
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS ai_approvals_tenant_status_idx
  ON ai_approvals (tenant_id, status, created_at);

GRANT SELECT, INSERT, UPDATE ON ai_approvals TO app_user;

CREATE UNIQUE INDEX IF NOT EXISTS ai_audit_chain_tenant_prev_idx
  ON ai_audit_chain (tenant_id, prev_hash);
CREATE INDEX IF NOT EXISTS ai_audit_chain_tenant_seq_idx
  ON ai_audit_chain (tenant_id, seq DESC);
