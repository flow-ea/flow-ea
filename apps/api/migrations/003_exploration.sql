-- Subtypes, containment, domains, links, saved views, search and background imports.

ALTER TABLE app.object_types
  ADD COLUMN parent_type_id uuid REFERENCES app.object_types,
  ADD COLUMN hotkey text CHECK (hotkey ~ '^[a-z0-9]$');
CREATE INDEX object_types_parent_idx ON app.object_types (parent_type_id) WHERE parent_type_id IS NOT NULL;
CREATE UNIQUE INDEX object_types_hotkey_idx ON app.object_types (org_id, hotkey) WHERE hotkey IS NOT NULL;

CREATE TABLE app.containment_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  parent_type_id uuid NOT NULL REFERENCES app.object_types,
  child_type_id uuid NOT NULL REFERENCES app.object_types,
  mandatory boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (parent_type_id, child_type_id)
);
CREATE INDEX containment_rules_child_idx ON app.containment_rules (child_type_id);

CREATE TABLE app.domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX domains_name_idx ON app.domains (workspace_id, lower(name));

ALTER TABLE app.objects
  ADD COLUMN parent_id uuid REFERENCES app.objects ON DELETE SET NULL,
  ADD COLUMN domain_id uuid REFERENCES app.domains,
  ADD COLUMN default_diagram_id uuid REFERENCES app.diagrams ON DELETE SET NULL,
  ADD COLUMN links jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, name), 'A')
    || setweight(jsonb_to_tsvector('simple'::regconfig, attributes, '["string", "numeric"]'::jsonb), 'B')
  ) STORED;
ALTER TABLE app.diagrams ADD COLUMN domain_id uuid REFERENCES app.domains;

CREATE INDEX objects_search_idx ON app.objects USING gin (search);
CREATE INDEX objects_ws_name_idx ON app.objects (workspace_id, lower(name), id);
CREATE INDEX objects_ws_type_name_idx ON app.objects (workspace_id, object_type_id, lower(name), id);
CREATE INDEX objects_ws_updated_idx ON app.objects (workspace_id, updated_at DESC);
CREATE INDEX objects_parent_idx ON app.objects (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX objects_domain_idx ON app.objects (domain_id) WHERE domain_id IS NOT NULL;
CREATE INDEX diagrams_domain_idx ON app.diagrams (domain_id) WHERE domain_id IS NOT NULL;
CREATE INDEX relationships_ws_created_idx ON app.relationships (workspace_id, created_at, id);
CREATE INDEX relationships_type_target_idx ON app.relationships (relationship_type_id, target_id);

CREATE TABLE app.saved_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('objects', 'relationships')),
  name text NOT NULL,
  filter jsonb NOT NULL,
  created_by uuid REFERENCES app.users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX saved_views_name_idx ON app.saved_views (workspace_id, kind, lower(name));

-- Imports can be large, so they run in the background from this table, in one transaction.
CREATE TABLE app.import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES app.users,
  filename text NOT NULL,
  format text NOT NULL CHECK (format IN ('csv', 'json', 'yaml')),
  content text,
  status text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'queued', 'running', 'done', 'failed')),
  dry_run boolean NOT NULL DEFAULT true,
  options jsonb NOT NULL DEFAULT '{}',
  report jsonb,
  error text,
  heartbeat_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX import_jobs_workspace_idx ON app.import_jobs (workspace_id, created_at DESC);
CREATE INDEX import_jobs_queue_idx ON app.import_jobs (created_at) WHERE status IN ('queued', 'running');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['containment_rules', 'domains', 'saved_views', 'import_jobs']
  LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I TO flow_ea_app USING (org_id = app.current_org()) WITH CHECK (org_id = app.current_org())', t || '_tenant', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO flow_ea_app', t);
  END LOOP;
END $$;

-- The worker finds and claims jobs across tenants. The import itself runs as the app role, inside the tenant.
CREATE POLICY import_jobs_worker_read ON app.import_jobs FOR SELECT TO flow_ea_worker USING (true);
CREATE POLICY import_jobs_worker_claim ON app.import_jobs FOR UPDATE TO flow_ea_worker USING (true) WITH CHECK (true);
GRANT SELECT (id, org_id, workspace_id, created_by, status, heartbeat_at, created_at, content) ON app.import_jobs TO flow_ea_worker;
GRANT UPDATE (status, heartbeat_at, content) ON app.import_jobs TO flow_ea_worker;

-- Evaluated once per query rather than once per row, which matters at N3 scale. The rule is unchanged.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workspaces', 'object_types', 'relationship_types', 'attributes', 'statuses',
    'diagram_types', 'diagram_type_object_types', 'diagram_type_relationship_types', 'objects', 'relationships',
    'unique_values', 'change_log', 'events', 'diagrams', 'diagram_elements', 'diagram_edges', 'diagram_contributors',
    'containment_rules', 'domains', 'saved_views', 'import_jobs']
  LOOP
    EXECUTE format('ALTER POLICY %I ON app.%I USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()))', t || '_tenant', t);
  END LOOP;
END $$;
