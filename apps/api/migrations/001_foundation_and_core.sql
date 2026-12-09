-- Tenancy, the metamodel, the model, and the change log and event outbox.
-- Row-level security enforces tenant isolation: the app role can only see rows for app.org_id.

CREATE FUNCTION app.current_org() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.org_id', true), '')::uuid $$;
CREATE FUNCTION app.current_user_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

CREATE TABLE app.organisations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  metamodel_revision integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Holds no tenant data beyond identity. Reached only by sign-in and through org_members joins.
CREATE TABLE app.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idp_subject text NOT NULL UNIQUE,
  email text NOT NULL,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_email_idx ON app.users (lower(email));

CREATE TABLE app.org_members (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app.users ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'architect', 'viewer', 'billing')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX org_members_user_idx ON app.org_members (user_id);

CREATE TABLE app.workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX workspaces_name_idx ON app.workspaces (org_id, lower(name));

-- ---- Metamodel: one per organisation

CREATE TABLE app.object_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  name text NOT NULL,
  plural_name text NOT NULL,
  description text NOT NULL DEFAULT '',
  icon text NOT NULL,
  colour text NOT NULL,
  shape text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX object_types_name_idx ON app.object_types (org_id, lower(name));

CREATE TABLE app.relationship_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  name text NOT NULL,
  inverse_name text NOT NULL,
  description text NOT NULL DEFAULT '',
  source_type_id uuid NOT NULL REFERENCES app.object_types,
  target_type_id uuid NOT NULL REFERENCES app.object_types,
  direction text NOT NULL CHECK (direction IN ('directed', 'bidirectional')),
  cardinality text NOT NULL CHECK (cardinality IN ('one_to_one', 'one_to_many', 'many_to_one', 'many_to_many')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Several relationship types may join the same pair of types, but each pair uses a name once.
CREATE UNIQUE INDEX relationship_types_name_idx
  ON app.relationship_types (org_id, source_type_id, target_type_id, lower(name));
CREATE INDEX relationship_types_target_idx ON app.relationship_types (target_type_id);

CREATE TABLE app.attributes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  object_type_id uuid REFERENCES app.object_types ON DELETE CASCADE,
  relationship_type_id uuid REFERENCES app.relationship_types ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  type text NOT NULL,
  required boolean NOT NULL DEFAULT false,
  is_unique boolean NOT NULL DEFAULT false,
  default_value jsonb,
  options jsonb NOT NULL DEFAULT '[]',
  target_object_type_id uuid REFERENCES app.object_types,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((object_type_id IS NULL) <> (relationship_type_id IS NULL))
);
CREATE UNIQUE INDEX attributes_object_key_idx ON app.attributes (object_type_id, key) WHERE object_type_id IS NOT NULL;
CREATE UNIQUE INDEX attributes_rel_key_idx ON app.attributes (relationship_type_id, key) WHERE relationship_type_id IS NOT NULL;
CREATE UNIQUE INDEX attributes_object_name_idx ON app.attributes (object_type_id, lower(name)) WHERE object_type_id IS NOT NULL;
CREATE UNIQUE INDEX attributes_rel_name_idx ON app.attributes (relationship_type_id, lower(name)) WHERE relationship_type_id IS NOT NULL;

CREATE TABLE app.statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  object_type_id uuid NOT NULL REFERENCES app.object_types ON DELETE CASCADE,
  name text NOT NULL,
  colour text NOT NULL,
  position integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX statuses_name_idx ON app.statuses (object_type_id, lower(name));

CREATE TABLE app.diagram_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  renderer text NOT NULL CHECK (renderer IN ('graph', 'matrix', 'catalogue')),
  default_layout text NOT NULL,
  show_legend boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX diagram_types_name_idx ON app.diagram_types (org_id, lower(name));

CREATE TABLE app.diagram_type_object_types (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  diagram_type_id uuid NOT NULL REFERENCES app.diagram_types ON DELETE CASCADE,
  object_type_id uuid NOT NULL REFERENCES app.object_types,
  PRIMARY KEY (diagram_type_id, object_type_id)
);
CREATE TABLE app.diagram_type_relationship_types (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  diagram_type_id uuid NOT NULL REFERENCES app.diagram_types ON DELETE CASCADE,
  relationship_type_id uuid NOT NULL REFERENCES app.relationship_types,
  PRIMARY KEY (diagram_type_id, relationship_type_id)
);

-- ---- Model: one per workspace

CREATE TABLE app.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  object_type_id uuid NOT NULL REFERENCES app.object_types,
  status_id uuid REFERENCES app.statuses,
  name text NOT NULL,
  -- Keyed by attribute key, which stays the same when an attribute is renamed.
  attributes jsonb NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX objects_workspace_type_idx ON app.objects (workspace_id, object_type_id, name);
CREATE INDEX objects_type_idx ON app.objects (object_type_id);
CREATE INDEX objects_status_idx ON app.objects (status_id) WHERE status_id IS NOT NULL;

CREATE TABLE app.relationships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  relationship_type_id uuid NOT NULL REFERENCES app.relationship_types,
  source_id uuid NOT NULL REFERENCES app.objects,
  target_id uuid NOT NULL REFERENCES app.objects,
  attributes jsonb NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (relationship_type_id, source_id, target_id)
);
CREATE INDEX relationships_source_idx ON app.relationships (source_id);
CREATE INDEX relationships_target_idx ON app.relationships (target_id);

-- Enforces unique attributes even when two saves race. One row per value in use.
CREATE TABLE app.unique_values (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  attribute_id uuid NOT NULL REFERENCES app.attributes ON DELETE CASCADE,
  value text NOT NULL,
  entity_id uuid NOT NULL,
  PRIMARY KEY (workspace_id, attribute_id, value)
);
CREATE INDEX unique_values_entity_idx ON app.unique_values (entity_id);

-- ---- One change log for every write, and the outbox of events to publish

CREATE TABLE app.change_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid REFERENCES app.workspaces ON DELETE CASCADE,
  entity_kind text NOT NULL,
  entity_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('created', 'updated', 'deleted')),
  actor_user_id uuid REFERENCES app.users,
  route text NOT NULL,
  correlation_id uuid NOT NULL,
  before_state jsonb,
  after_state jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX change_log_entity_idx ON app.change_log (entity_id, id DESC);
CREATE INDEX change_log_org_idx ON app.change_log (org_id, id DESC);

CREATE TABLE app.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX events_org_idx ON app.events (org_id, seq DESC);
CREATE INDEX events_unpublished_idx ON app.events (seq) WHERE published_at IS NULL;

-- ---- Row-level security

ALTER TABLE app.organisations ENABLE ROW LEVEL SECURITY;
CREATE POLICY organisations_tenant ON app.organisations TO flow_ea_app
  USING (id = app.current_org()
    OR id IN (SELECT m.org_id FROM app.org_members m WHERE m.user_id = app.current_user_id()))
  WITH CHECK (id = app.current_org());

ALTER TABLE app.org_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_members_tenant ON app.org_members TO flow_ea_app
  USING (org_id = app.current_org() OR user_id = app.current_user_id())
  WITH CHECK (org_id = app.current_org());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workspaces', 'object_types', 'relationship_types', 'attributes', 'statuses',
    'diagram_types', 'diagram_type_object_types', 'diagram_type_relationship_types',
    'objects', 'relationships', 'unique_values', 'change_log', 'events']
  LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I TO flow_ea_app USING (org_id = app.current_org()) WITH CHECK (org_id = app.current_org())', t || '_tenant', t);
  END LOOP;
END $$;

-- The publisher works across tenants but can only read events and mark them as published.
CREATE POLICY events_worker_read ON app.events FOR SELECT TO flow_ea_worker USING (true);
CREATE POLICY events_worker_mark ON app.events FOR UPDATE TO flow_ea_worker USING (true) WITH CHECK (true);

-- ---- Privileges: history cannot be rewritten by the application

GRANT USAGE ON SCHEMA app TO flow_ea_app, flow_ea_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO flow_ea_app;
REVOKE UPDATE, DELETE ON app.change_log, app.events FROM flow_ea_app;
REVOKE ALL ON app.schema_migrations FROM flow_ea_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO flow_ea_app, flow_ea_worker;
GRANT SELECT, UPDATE (published_at) ON app.events TO flow_ea_worker;
