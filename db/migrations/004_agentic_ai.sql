-- Agentic AI persistence: tenant-scoped knowledge chunks and hash-chained audit.
-- Requires pgvector. Forward-only. Apply after 003_contact_center.sql.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS ai_knowledge_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  document_id uuid NOT NULL,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  content text NOT NULL,
  embedding vector(768) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, document_id, chunk_index)
);

ALTER TABLE ai_knowledge_chunks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_knowledge_chunks;
CREATE POLICY tenant_isolation ON ai_knowledge_chunks
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_tenant_idx
  ON ai_knowledge_chunks (tenant_id);
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_embedding_idx
  ON ai_knowledge_chunks USING hnsw (embedding vector_cosine_ops);

GRANT SELECT, INSERT, UPDATE ON ai_knowledge_chunks TO app_user;

CREATE TABLE IF NOT EXISTS ai_audit_chain (
  seq bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  actor text,
  action text NOT NULL,
  decision text NOT NULL,
  prev_hash char(64) NOT NULL,
  entry_hash char(64) NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ai_audit_chain ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_audit_chain;
CREATE POLICY tenant_isolation ON ai_audit_chain
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT ON ai_audit_chain TO app_user;
GRANT USAGE, SELECT ON SEQUENCE ai_audit_chain_seq_seq TO app_user;
REVOKE UPDATE, DELETE ON ai_audit_chain FROM app_user;
