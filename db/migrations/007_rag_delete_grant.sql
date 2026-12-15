-- Document deletion must remove its chunks. RLS still scopes the tenant.
-- Forward-only. Apply after 006_rag_documents.sql.

GRANT DELETE ON ai_knowledge_chunks TO app_user;
