-- Diagrams hold placements and layout only. The objects and relationships stay in the model.

ALTER TABLE app.relationship_types
  ADD COLUMN line_style text NOT NULL DEFAULT 'solid' CHECK (line_style IN ('solid', 'dashed', 'dotted'));

ALTER TABLE app.organisations
  ADD COLUMN diagram_defaults jsonb NOT NULL DEFAULT '{}';

CREATE TABLE app.diagrams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  diagram_type_id uuid NOT NULL REFERENCES app.diagram_types,
  subject_object_id uuid REFERENCES app.objects ON DELETE SET NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  settings jsonb NOT NULL DEFAULT '{}',
  pinned boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0,
  view_count integer NOT NULL DEFAULT 0,
  edit_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX diagrams_workspace_idx ON app.diagrams (workspace_id, lower(name));
CREATE INDEX diagrams_type_idx ON app.diagrams (diagram_type_id);
CREATE INDEX diagrams_subject_idx ON app.diagrams (subject_object_id) WHERE subject_object_id IS NOT NULL;

CREATE TABLE app.diagram_elements (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  diagram_id uuid NOT NULL REFERENCES app.diagrams ON DELETE CASCADE,
  object_id uuid NOT NULL REFERENCES app.objects ON DELETE CASCADE,
  x double precision NOT NULL,
  y double precision NOT NULL,
  width double precision NOT NULL,
  height double precision NOT NULL,
  PRIMARY KEY (diagram_id, object_id)
);
CREATE INDEX diagram_elements_object_idx ON app.diagram_elements (object_id);

CREATE TABLE app.diagram_edges (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  diagram_id uuid NOT NULL REFERENCES app.diagrams ON DELETE CASCADE,
  relationship_id uuid NOT NULL REFERENCES app.relationships ON DELETE CASCADE,
  PRIMARY KEY (diagram_id, relationship_id)
);
CREATE INDEX diagram_edges_relationship_idx ON app.diagram_edges (relationship_id);

CREATE TABLE app.diagram_contributors (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  diagram_id uuid NOT NULL REFERENCES app.diagrams ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app.users,
  PRIMARY KEY (diagram_id, user_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['diagrams', 'diagram_elements', 'diagram_edges', 'diagram_contributors']
  LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I TO flow_ea_app USING (org_id = app.current_org()) WITH CHECK (org_id = app.current_org())', t || '_tenant', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO flow_ea_app', t);
  END LOOP;
END $$;
