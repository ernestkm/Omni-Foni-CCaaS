-- Local CRM and ticketing data used by the agentic tool connectors.
-- Forward-only. Apply after 008_call_summaries.sql.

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
CREATE UNIQUE INDEX IF NOT EXISTS crm_contacts_tenant_email_idx
  ON crm_contacts (tenant_id, lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_contacts_tenant_phone_idx
  ON crm_contacts (tenant_id, phone) WHERE phone IS NOT NULL;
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
CREATE INDEX IF NOT EXISTS cc_callback_requests_tenant_time_idx
  ON cc_callback_requests (tenant_id, scheduled_at);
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
