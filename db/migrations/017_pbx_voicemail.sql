-- Voicemail boxes with encrypted PINs.
-- Forward-only. Apply after 016_contact_center_runtime.sql.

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
