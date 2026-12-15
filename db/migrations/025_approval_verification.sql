-- Server-side approval verification for connector write tools.
-- Forward-only. Apply after 024_qa_scores.sql.

CREATE OR REPLACE FUNCTION ai_approval_verify(p_id uuid, p_tenant uuid, p_tool text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ai_approvals
    WHERE id = p_id
      AND tenant_id = p_tenant
      AND tool = p_tool
      AND status IN ('approved', 'executed')
  );
$$;

GRANT EXECUTE ON FUNCTION ai_approval_verify(uuid, uuid, text) TO app_user;
