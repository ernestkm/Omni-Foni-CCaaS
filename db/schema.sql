-- Omn-Foni-CCaaS thin-core schema. Dev/test only credentials.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'app_user';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  token_hash text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('agent','widget','admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  contact_id uuid NOT NULL REFERENCES contacts(id),
  channel text NOT NULL DEFAULT 'webchat',
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  direction text NOT NULL CHECK (direction IN ('in','out')),
  sender text NOT NULL CHECK (sender IN ('customer','agent','bot')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  actor text NOT NULL,
  action text NOT NULL,
  target text,
  source_ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_tenant_created_idx
  ON audit_events (tenant_id, created_at DESC);

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
ALTER TABLE api_tokens FORCE ROW LEVEL SECURITY;
ALTER TABLE contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON tenants;
CREATE POLICY tenant_isolation ON tenants
  USING (id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (id = current_setting('app.tenant_id', true)::uuid);

DROP POLICY IF EXISTS tenant_isolation ON api_tokens;
CREATE POLICY tenant_isolation ON api_tokens
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

DROP POLICY IF EXISTS tenant_isolation ON contacts;
CREATE POLICY tenant_isolation ON contacts
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

DROP POLICY IF EXISTS tenant_isolation ON conversations;
CREATE POLICY tenant_isolation ON conversations
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

DROP POLICY IF EXISTS tenant_isolation ON messages;
CREATE POLICY tenant_isolation ON messages
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

DROP POLICY IF EXISTS tenant_isolation ON audit_events;
CREATE POLICY tenant_isolation ON audit_events
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE OR REPLACE FUNCTION resolve_token(p_hash text)
RETURNS TABLE(tenant_id uuid, role text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT tenant_id, role FROM api_tokens WHERE token_hash = p_hash;
$$;

GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE ON tenants, api_tokens, contacts, conversations, messages TO app_user;
GRANT SELECT, INSERT ON audit_events TO app_user;
REVOKE UPDATE, DELETE ON audit_events FROM app_user;
GRANT DELETE ON api_tokens TO app_user;
GRANT EXECUTE ON FUNCTION resolve_token(text) TO app_user;

-- Contact-center persistence (mirrors db/migrations/003_contact_center.sql).
CREATE TABLE IF NOT EXISTS cc_messages (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  channel text NOT NULL CHECK (channel IN ('whatsapp','sms','chat','email','voice')),
  external_id text NOT NULL,
  contact_ref text,
  body text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  direction text NOT NULL DEFAULT 'inbound' CHECK (direction IN ('inbound','outbound')),
  delivery_status text NOT NULL DEFAULT 'received' CHECK (delivery_status IN ('received','queued','sent','failed')),
  delivery_attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel, external_id)
);

ALTER TABLE cc_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_messages;
CREATE POLICY tenant_isolation ON cc_messages
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_messages_tenant_received_idx ON cc_messages (tenant_id, received_at DESC);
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

-- Agentic AI persistence (mirrors db/migrations/004_agentic_ai.sql).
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
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_tenant_idx ON ai_knowledge_chunks (tenant_id);
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_embedding_idx ON ai_knowledge_chunks USING hnsw (embedding vector_cosine_ops);
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_knowledge_chunks TO app_user;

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

-- Persistent approvals (mirrors db/migrations/005_agentic_persistence.sql).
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
CREATE INDEX IF NOT EXISTS ai_approvals_tenant_status_idx ON ai_approvals (tenant_id, status, created_at);
GRANT SELECT, INSERT, UPDATE ON ai_approvals TO app_user;

CREATE UNIQUE INDEX IF NOT EXISTS ai_audit_chain_tenant_prev_idx ON ai_audit_chain (tenant_id, prev_hash);
CREATE INDEX IF NOT EXISTS ai_audit_chain_tenant_seq_idx ON ai_audit_chain (tenant_id, seq DESC);

-- RAG document registry (mirrors db/migrations/006_rag_documents.sql).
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
CREATE INDEX IF NOT EXISTS ai_documents_tenant_status_idx ON ai_documents (tenant_id, status, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON ai_documents TO app_user;

CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_document_idx ON ai_knowledge_chunks (tenant_id, document_id);

-- Post-call summaries (mirrors db/migrations/008_call_summaries.sql).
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
CREATE INDEX IF NOT EXISTS ai_call_summaries_tenant_created_idx ON ai_call_summaries (tenant_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON ai_call_summaries TO app_user;
-- Connector data (mirrors db/migrations/009_connector_data.sql).
CREATE TABLE IF NOT EXISTS crm_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  display_name text NOT NULL,
  email text,
  phone text,
  account_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE crm_contacts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON crm_contacts;
CREATE POLICY tenant_isolation ON crm_contacts
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE UNIQUE INDEX IF NOT EXISTS crm_contacts_tenant_email_idx ON crm_contacts (tenant_id, lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_contacts_tenant_phone_idx ON crm_contacts (tenant_id, phone) WHERE phone IS NOT NULL;
GRANT SELECT, INSERT, UPDATE ON crm_contacts TO app_user;

CREATE TABLE IF NOT EXISTS cc_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  subject text NOT NULL,
  body text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('low','normal','high','urgent')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','closed')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cc_tickets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_tickets;
CREATE POLICY tenant_isolation ON cc_tickets
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_tickets_tenant_created_idx ON cc_tickets (tenant_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON cc_tickets TO app_user;

CREATE TABLE IF NOT EXISTS cc_callback_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  contact_ref text NOT NULL,
  scheduled_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cc_callback_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_callback_requests;
CREATE POLICY tenant_isolation ON cc_callback_requests
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_callback_requests_tenant_time_idx ON cc_callback_requests (tenant_id, scheduled_at);
GRANT SELECT, INSERT, UPDATE ON cc_callback_requests TO app_user;

CREATE TABLE IF NOT EXISTS cc_dispositions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  call_id uuid NOT NULL,
  sentiment text NOT NULL CHECK (sentiment IN ('positive','neutral','negative','mixed')),
  summary text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, call_id)
);
ALTER TABLE cc_dispositions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_dispositions;
CREATE POLICY tenant_isolation ON cc_dispositions
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON cc_dispositions TO app_user;

-- Omni-Foni PBX control plane (mirrors db/migrations/010_pbx_control_plane.sql).
CREATE TABLE IF NOT EXISTS pbx_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  context text NOT NULL DEFAULT 'default',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  UNIQUE (name)
);
ALTER TABLE pbx_domains ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_domains;
CREATE POLICY tenant_isolation ON pbx_domains
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_domains TO app_user;

CREATE TABLE IF NOT EXISTS pbx_extensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  extension text NOT NULL,
  display_name text NOT NULL,
  a1_hash char(32) NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  dnd boolean NOT NULL DEFAULT false,
  forward_to text,
  forward_mode text NOT NULL DEFAULT 'always'
    CHECK (forward_mode IN ('always', 'busy', 'no_answer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, extension)
);
ALTER TABLE pbx_extensions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_extensions;
CREATE POLICY tenant_isolation ON pbx_extensions
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS pbx_extensions_tenant_idx ON pbx_extensions (tenant_id, domain_id);
GRANT SELECT, INSERT, UPDATE ON pbx_extensions TO app_user;

CREATE OR REPLACE FUNCTION pbx_directory_lookup(p_domain text, p_extension text)
RETURNS TABLE(domain_name text, context text, extension text, display_name text, a1_hash text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT d.name, d.context, e.extension, e.display_name, e.a1_hash::text
  FROM pbx_domains d
  JOIN pbx_extensions e ON e.domain_id = d.id
  WHERE d.name = p_domain AND e.extension = p_extension AND e.enabled
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION pbx_dialplan_lookup(p_context text)
RETURNS TABLE(domain_name text, context text, extension text, display_name text,
              dnd boolean, forward_to text, forward_mode text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT d.name, d.context, e.extension, e.display_name,
         e.dnd, e.forward_to, e.forward_mode
  FROM pbx_domains d
  JOIN pbx_extensions e ON e.domain_id = d.id
  WHERE e.enabled AND (d.context = p_context OR d.name = p_context)
  ORDER BY e.extension;
$$;

GRANT EXECUTE ON FUNCTION pbx_directory_lookup(text, text) TO app_user;
GRANT EXECUTE ON FUNCTION pbx_dialplan_lookup(text) TO app_user;

-- PBX ring groups (mirrors db/migrations/011_pbx_ring_groups.sql).
CREATE TABLE IF NOT EXISTS pbx_ring_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  number text NOT NULL,
  name text NOT NULL,
  strategy text NOT NULL DEFAULT 'simultaneous' CHECK (strategy IN ('simultaneous','sequential')),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, number)
);
ALTER TABLE pbx_ring_groups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_ring_groups;
CREATE POLICY tenant_isolation ON pbx_ring_groups
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_ring_groups TO app_user;

CREATE TABLE IF NOT EXISTS pbx_ring_group_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  ring_group_id uuid NOT NULL REFERENCES pbx_ring_groups(id) ON DELETE CASCADE,
  extension text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  UNIQUE (ring_group_id, extension)
);
ALTER TABLE pbx_ring_group_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_ring_group_members;
CREATE POLICY tenant_isolation ON pbx_ring_group_members
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS pbx_ring_group_members_group_idx ON pbx_ring_group_members (ring_group_id, position);
GRANT SELECT, INSERT, UPDATE ON pbx_ring_group_members TO app_user;

CREATE OR REPLACE FUNCTION pbx_ring_group_lookup(p_context text)
RETURNS TABLE(number text, domain_name text, context text, strategy text, members text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT r.number, d.name, d.context, r.strategy,
         string_agg(m.extension, ',' ORDER BY m.position)
  FROM pbx_ring_groups r
  JOIN pbx_domains d ON d.id = r.domain_id
  JOIN pbx_ring_group_members m ON m.ring_group_id = r.id
  WHERE r.enabled AND (d.context = p_context OR d.name = p_context)
  GROUP BY r.id, r.number, d.name, d.context, r.strategy;
$$;
GRANT EXECUTE ON FUNCTION pbx_ring_group_lookup(text) TO app_user;

-- PBX IVR menus (mirrors db/migrations/012_pbx_ivr.sql).
CREATE TABLE IF NOT EXISTS pbx_ivr_menus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  number text NOT NULL,
  name text NOT NULL,
  greeting text NOT NULL DEFAULT 'tone_stream://%(300,0,440)',
  timeout_seconds integer NOT NULL DEFAULT 5 CHECK (timeout_seconds BETWEEN 1 AND 60),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, number)
);
ALTER TABLE pbx_ivr_menus ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_ivr_menus;
CREATE POLICY tenant_isolation ON pbx_ivr_menus
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_ivr_menus TO app_user;

CREATE TABLE IF NOT EXISTS pbx_ivr_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  menu_id uuid NOT NULL REFERENCES pbx_ivr_menus(id) ON DELETE CASCADE,
  digit text NOT NULL CHECK (digit ~ '^[0-9*#]$'),
  target text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  UNIQUE (menu_id, digit)
);
ALTER TABLE pbx_ivr_options ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_ivr_options;
CREATE POLICY tenant_isolation ON pbx_ivr_options
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS pbx_ivr_options_menu_idx ON pbx_ivr_options (menu_id, position);
GRANT SELECT, INSERT, UPDATE ON pbx_ivr_options TO app_user;

CREATE OR REPLACE FUNCTION pbx_ivr_lookup(p_context text)
RETURNS TABLE(number text, domain_name text, context text, greeting text,
              timeout_seconds integer, max_attempts integer, options jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT m.number, d.name, d.context, m.greeting, m.timeout_seconds, m.max_attempts,
         coalesce(jsonb_agg(jsonb_build_object('digit', o.digit, 'target', o.target)
           ORDER BY o.position) FILTER (WHERE o.digit IS NOT NULL), '[]'::jsonb)
  FROM pbx_ivr_menus m
  JOIN pbx_domains d ON d.id = m.domain_id
  LEFT JOIN pbx_ivr_options o ON o.menu_id = m.id
  WHERE m.enabled AND (d.context = p_context OR d.name = p_context)
  GROUP BY m.id, m.number, d.name, d.context, m.greeting, m.timeout_seconds, m.max_attempts;
$$;
GRANT EXECUTE ON FUNCTION pbx_ivr_lookup(text) TO app_user;

-- Contact-center configuration (mirrors db/migrations/013_contact_center_config.sql).
CREATE TABLE IF NOT EXISTS cc_queues (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  channel text NOT NULL DEFAULT 'chat',
  skills text[] NOT NULL DEFAULT '{}',
  required_skills text[] NOT NULL DEFAULT '{}',
  strategy text NOT NULL DEFAULT 'longest_idle',
  max_wait_ms integer NOT NULL DEFAULT 300000,
  overflow_queue uuid,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cc_queues ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_queues;
CREATE POLICY tenant_isolation ON cc_queues
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON cc_queues TO app_user;

CREATE TABLE IF NOT EXISTS cc_agents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL DEFAULT '',
  skills text[] NOT NULL DEFAULT '{}',
  channels text[] NOT NULL DEFAULT '{}',
  capacity integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'offline',
  load integer NOT NULL DEFAULT 0,
  last_assigned_at bigint NOT NULL DEFAULT 0,
  sip_extension text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cc_agents_tenant_sip_idx
  ON cc_agents (tenant_id, sip_extension)
  WHERE sip_extension IS NOT NULL;
ALTER TABLE cc_agents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_agents;
CREATE POLICY tenant_isolation ON cc_agents
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON cc_agents TO app_user;

CREATE OR REPLACE FUNCTION cc_config_snapshot()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'queues', coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM cc_queues q), '[]'::jsonb),
    'agents', coalesce((SELECT jsonb_agg(to_jsonb(a)) FROM cc_agents a), '[]'::jsonb)
  );
$$;
GRANT EXECUTE ON FUNCTION cc_config_snapshot() TO app_user;

-- PBX call detail records (mirrors db/migrations/014_pbx_cdr.sql).
CREATE TABLE IF NOT EXISTS pbx_cdr (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  call_id uuid NOT NULL,
  domain_name text,
  direction text,
  caller_number text,
  destination_number text,
  started_at timestamptz,
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer NOT NULL DEFAULT 0,
  billsec_seconds integer NOT NULL DEFAULT 0,
  hangup_cause text,
  recording_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, call_id)
);
ALTER TABLE pbx_cdr ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_cdr;
CREATE POLICY tenant_isolation ON pbx_cdr
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS pbx_cdr_tenant_started_idx ON pbx_cdr (tenant_id, started_at DESC);
GRANT SELECT, INSERT, UPDATE ON pbx_cdr TO app_user;

CREATE OR REPLACE FUNCTION pbx_tenant_for_domain(p_domain text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT tenant_id FROM pbx_domains WHERE name = p_domain LIMIT 1;
$$;
GRANT EXECUTE ON FUNCTION pbx_tenant_for_domain(text) TO app_user;

-- Contact-center runtime state (mirrors db/migrations/016_contact_center_runtime.sql).
CREATE TABLE IF NOT EXISTS cc_waiting_items (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  queue_id uuid NOT NULL,
  channel text NOT NULL,
  priority integer NOT NULL DEFAULT 5,
  skills text[] NOT NULL DEFAULT '{}',
  required_skills text[] NOT NULL DEFAULT '{}',
  enqueued_at bigint NOT NULL,
  sla_due_at bigint NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  contact_ref text,
  callback_allowed boolean NOT NULL DEFAULT false,
  sla_breached boolean NOT NULL DEFAULT false
);
ALTER TABLE cc_waiting_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_waiting_items;
CREATE POLICY tenant_isolation ON cc_waiting_items
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_waiting_items_tenant_queue_idx ON cc_waiting_items (tenant_id, queue_id, priority, enqueued_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON cc_waiting_items TO app_user;

CREATE TABLE IF NOT EXISTS cc_reservations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  item_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  queue_id uuid NOT NULL,
  created_at bigint NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','released','completed'))
);
ALTER TABLE cc_reservations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_reservations;
CREATE POLICY tenant_isolation ON cc_reservations
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_reservations_tenant_status_idx ON cc_reservations (tenant_id, status, created_at);
GRANT SELECT, INSERT, UPDATE ON cc_reservations TO app_user;

CREATE TABLE IF NOT EXISTS cc_callbacks (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  item_id uuid NOT NULL,
  queue_id uuid NOT NULL,
  contact_ref text NOT NULL,
  scheduled_at bigint NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cc_callbacks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_callbacks;
CREATE POLICY tenant_isolation ON cc_callbacks
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_callbacks_tenant_status_idx ON cc_callbacks (tenant_id, status, scheduled_at);
GRANT SELECT, INSERT, UPDATE ON cc_callbacks TO app_user;

CREATE OR REPLACE FUNCTION cc_routing_snapshot()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'waiting', coalesce((SELECT jsonb_agg(to_jsonb(w)) FROM cc_waiting_items w), '[]'::jsonb),
    'reservations', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM cc_reservations r WHERE r.status = 'active'), '[]'::jsonb),
    'callbacks', coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM cc_callbacks c WHERE c.status = 'scheduled'), '[]'::jsonb)
  );
$$;
GRANT EXECUTE ON FUNCTION cc_routing_snapshot() TO app_user;

-- Voicemail boxes (mirrors db/migrations/017_pbx_voicemail.sql).
CREATE TABLE IF NOT EXISTS pbx_voicemail_boxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  extension text NOT NULL,
  pin_encrypted text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, extension)
);
ALTER TABLE pbx_voicemail_boxes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_voicemail_boxes;
CREATE POLICY tenant_isolation ON pbx_voicemail_boxes
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_voicemail_boxes TO app_user;

CREATE OR REPLACE FUNCTION pbx_voicemail_lookup(p_domain text, p_extension text)
RETURNS TABLE(pin_encrypted text, enabled boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT v.pin_encrypted, v.enabled
  FROM pbx_voicemail_boxes v
  JOIN pbx_domains d ON d.id = v.domain_id
  WHERE d.name = p_domain AND v.extension = p_extension
  LIMIT 1;
$$;
GRANT EXECUTE ON FUNCTION pbx_voicemail_lookup(text, text) TO app_user;

-- Outbound deliveries (mirrors db/migrations/019_outbound_delivery.sql).
CREATE TABLE IF NOT EXISTS cc_outbound_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  message_id uuid NOT NULL,
  channel text NOT NULL,
  contact_ref text,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'delivered' CHECK (status IN ('delivered','failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cc_outbound_deliveries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON cc_outbound_deliveries;
CREATE POLICY tenant_isolation ON cc_outbound_deliveries
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE INDEX IF NOT EXISTS cc_outbound_deliveries_tenant_idx ON cc_outbound_deliveries (tenant_id, created_at DESC);
GRANT SELECT, INSERT ON cc_outbound_deliveries TO app_user;

CREATE OR REPLACE FUNCTION cc_outbound_queue(p_limit integer DEFAULT 50)
RETURNS TABLE(id uuid, tenant_id uuid, channel text, contact_ref text, body text,
              external_id text, metadata jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id, m.tenant_id, m.channel, m.contact_ref, m.body, m.external_id, m.metadata
  FROM cc_messages m
  WHERE m.direction = 'outbound' AND m.delivery_status = 'queued'
  ORDER BY m.received_at ASC
  LIMIT greatest(1, least(coalesce(p_limit, 50), 200));
$$;
GRANT EXECUTE ON FUNCTION cc_outbound_queue(integer) TO app_user;

-- Workflow event intake (mirrors db/migrations/021_workflow_events.sql).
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
CREATE INDEX IF NOT EXISTS ai_workflow_events_tenant_created_idx ON ai_workflow_events (tenant_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON ai_workflow_events TO app_user;

-- PBX conference rooms (mirrors db/migrations/022_pbx_conferences.sql).
CREATE TABLE IF NOT EXISTS pbx_conferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  number text NOT NULL,
  name text NOT NULL,
  max_members integer NOT NULL DEFAULT 50 CHECK (max_members BETWEEN 2 AND 500),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, number)
);
ALTER TABLE pbx_conferences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_conferences;
CREATE POLICY tenant_isolation ON pbx_conferences
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON pbx_conferences TO app_user;

CREATE OR REPLACE FUNCTION pbx_conference_lookup(p_context text)
RETURNS TABLE(id uuid, number text, domain_name text, context text, name text, max_members integer)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.number, d.name, d.context, c.name, c.max_members
  FROM pbx_conferences c
  JOIN pbx_domains d ON d.id = c.domain_id
  WHERE c.enabled AND (d.context = p_context OR d.name = p_context)
  ORDER BY c.number;
$$;
GRANT EXECUTE ON FUNCTION pbx_conference_lookup(text) TO app_user;

-- QA scores (mirrors db/migrations/024_qa_scores.sql).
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
CREATE INDEX IF NOT EXISTS ai_qa_scores_tenant_created_idx ON ai_qa_scores (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_qa_scores_tenant_call_idx ON ai_qa_scores (tenant_id, call_id, created_at DESC);
GRANT SELECT, INSERT ON ai_qa_scores TO app_user;

-- Server-side approval verification (mirrors db/migrations/025_approval_verification.sql).
CREATE OR REPLACE FUNCTION ai_approval_verify(p_id uuid, p_tenant uuid, p_tool text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM ai_approvals
    WHERE id = p_id AND tenant_id = p_tenant AND tool = p_tool
      AND status IN ('approved', 'executed')
  );
$$;
GRANT EXECUTE ON FUNCTION ai_approval_verify(uuid, uuid, text) TO app_user;

-- Blocked caller numbers (mirrors db/migrations/027_blocked_numbers.sql).
CREATE TABLE IF NOT EXISTS pbx_blocked_numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  domain_id uuid NOT NULL REFERENCES pbx_domains(id) ON DELETE CASCADE,
  number text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain_id, number)
);
ALTER TABLE pbx_blocked_numbers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pbx_blocked_numbers;
CREATE POLICY tenant_isolation ON pbx_blocked_numbers
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, DELETE ON pbx_blocked_numbers TO app_user;

CREATE OR REPLACE FUNCTION pbx_blocked_lookup(p_context text)
RETURNS TABLE(number text, reason text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT b.number, b.reason
  FROM pbx_blocked_numbers b
  JOIN pbx_domains d ON d.id = b.domain_id
  WHERE d.context = p_context OR d.name = p_context;
$$;
GRANT EXECUTE ON FUNCTION pbx_blocked_lookup(text) TO app_user;
