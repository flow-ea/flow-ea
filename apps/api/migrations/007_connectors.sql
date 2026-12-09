-- Connections to external systems, one per organisation and system (15.6). The token is encrypted
-- by the API before it arrives here, so a database dump alone does not reveal it.
CREATE TABLE app.connector_settings (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  system text NOT NULL CHECK (system IN ('leanix')),
  url text NOT NULL,
  workspace text NOT NULL,
  token_encrypted text NOT NULL,
  updated_by uuid NOT NULL REFERENCES app.users,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, system)
);
ALTER TABLE app.connector_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY connector_settings_tenant ON app.connector_settings TO flow_ea_app
  USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()));
GRANT SELECT, INSERT, UPDATE, DELETE ON app.connector_settings TO flow_ea_app;

-- A LeanIX job's content is what was read from there, held until the import commits.
ALTER TABLE app.import_jobs DROP CONSTRAINT import_jobs_format_check;
ALTER TABLE app.import_jobs ADD CONSTRAINT import_jobs_format_check CHECK (format IN ('csv', 'json', 'yaml', 'leanix'));
