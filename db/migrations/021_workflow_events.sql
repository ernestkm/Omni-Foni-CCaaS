-- Workflow event intake from the FOSS workflow engine.
-- Forward-only. Apply after 020_agent_sip_extension.sql.

CREATE TABLE IF NOT EXISTS ai_workflow_events (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','processed','failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ai_workflow_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_workflow_events;
CREATE POLICY tenant_isolation ON ai_workflow_events
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS ai_workflow_events_tenant_created_idx
  ON ai_workflow_events (tenant_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON ai_workflow_events TO app_user;
