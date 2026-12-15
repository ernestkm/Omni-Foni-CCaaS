-- RAG document registry and chunk lookup indexes.
-- Forward-only. Apply after 005_agentic_persistence.sql.

CREATE TABLE IF NOT EXISTS ai_documents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  title text NOT NULL,
  source_uri text,
  mime_type text NOT NULL,
  checksum char(64) NOT NULL,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','deleted','failed')),
  chunk_count integer NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, checksum)
);

ALTER TABLE ai_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_documents;
CREATE POLICY tenant_isolation ON ai_documents
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE INDEX IF NOT EXISTS ai_documents_tenant_status_idx
  ON ai_documents (tenant_id, status, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON ai_documents TO app_user;

CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_document_idx
  ON ai_knowledge_chunks (tenant_id, document_id);
