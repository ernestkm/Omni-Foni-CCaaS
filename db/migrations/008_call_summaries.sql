-- Post-call summaries, sentiment, and disposition.
-- Forward-only. Apply after 007_rag_delete_grant.sql.

CREATE TABLE IF NOT EXISTS ai_call_summaries (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  call_id uuid NOT NULL,
  summary text NOT NULL,
  sentiment text NOT NULL CHECK (sentiment IN ('positive','neutral','negative','mixed')),
  disposition text NOT NULL CHECK (disposition IN ('resolved','follow_up','escalated','no_contact','spam')),
  next_action text,
  confidence numeric(4,3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  injection_flags jsonb NOT NULL DEFAULT '[]'::jsonb,
  redacted_transcript text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, call_id)
);

ALTER TABLE ai_call_summaries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_call_summaries;
CREATE POLICY tenant_isolation ON ai_call_summaries
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS ai_call_summaries_tenant_created_idx
  ON ai_call_summaries (tenant_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON ai_call_summaries TO app_user;
