-- QA scores for calls. Forward-only. Apply after 023_contact_center_callbacks.sql.

CREATE TABLE IF NOT EXISTS ai_qa_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  call_id uuid,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  grade text NOT NULL CHECK (grade IN ('A','B','C','D')),
  rubric jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ai_qa_scores ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_qa_scores;
CREATE POLICY tenant_isolation ON ai_qa_scores
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS ai_qa_scores_tenant_created_idx
  ON ai_qa_scores (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_qa_scores_tenant_call_idx
  ON ai_qa_scores (tenant_id, call_id, created_at DESC);

GRANT SELECT, INSERT ON ai_qa_scores TO app_user;
