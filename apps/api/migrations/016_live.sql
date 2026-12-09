-- Live and its editing workspace (8.8, 8.9), initiatives (1.22, 9.1) and promotion (9.4, 9.5).

-- An organisation marks one workspace as Live and another as the one where its changes are made.
ALTER TABLE app.organisations
  ADD COLUMN live_workspace_id uuid REFERENCES app.workspaces ON DELETE SET NULL,
  ADD COLUMN editing_workspace_id uuid REFERENCES app.workspaces ON DELETE SET NULL,
  ADD CONSTRAINT organisations_live_pair CHECK (
    (live_workspace_id IS NULL) = (editing_workspace_id IS NULL) AND (live_workspace_id IS NULL OR live_workspace_id <> editing_workspace_id));

-- Objects of a type that carries change are initiatives. Subtypes inherit it.
ALTER TABLE app.object_types ADD COLUMN carries_change boolean NOT NULL DEFAULT false;

-- Each item in the editing workspace names its copy in Live, which is how promotion finds what to
-- change. A workspace copy (8.5) uses the same column to match copies while it runs, then clears it.
-- synced_version is the item's version when Live last matched it, so a change list needs to compare
-- in full only items whose version has moved since.
ALTER TABLE app.objects
  ADD COLUMN live_id uuid REFERENCES app.objects ON DELETE SET NULL,
  ADD COLUMN synced_version integer;
ALTER TABLE app.relationships
  ADD COLUMN live_id uuid REFERENCES app.relationships ON DELETE SET NULL,
  ADD COLUMN synced_version integer;
ALTER TABLE app.diagrams ADD COLUMN live_id uuid REFERENCES app.diagrams ON DELETE SET NULL;
ALTER TABLE app.domains ADD COLUMN live_id uuid REFERENCES app.domains ON DELETE SET NULL;
CREATE UNIQUE INDEX objects_live_idx ON app.objects (workspace_id, live_id) WHERE live_id IS NOT NULL;
CREATE UNIQUE INDEX relationships_live_idx ON app.relationships (workspace_id, live_id) WHERE live_id IS NOT NULL;
CREATE UNIQUE INDEX diagrams_live_idx ON app.diagrams (workspace_id, live_id) WHERE live_id IS NOT NULL;
CREATE UNIQUE INDEX domains_live_idx ON app.domains (workspace_id, live_id) WHERE live_id IS NOT NULL;
-- The foreign keys above are checked when a Live row is deleted, so they need indexes on live_id alone.
CREATE INDEX objects_live_ref_idx ON app.objects (live_id) WHERE live_id IS NOT NULL;
CREATE INDEX relationships_live_ref_idx ON app.relationships (live_id) WHERE live_id IS NOT NULL;
CREATE INDEX diagrams_live_ref_idx ON app.diagrams (live_id) WHERE live_id IS NOT NULL;
CREATE INDEX domains_live_ref_idx ON app.domains (live_id) WHERE live_id IS NOT NULL;

-- Each promotion of an initiative, with what it wrote (9.5).
CREATE TABLE app.promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  initiative_id uuid NOT NULL REFERENCES app.objects ON DELETE CASCADE,
  promoted_by uuid REFERENCES app.users,
  promoted_at timestamptz NOT NULL DEFAULT now(),
  correlation_id uuid NOT NULL,
  summary jsonb NOT NULL
);
CREATE INDEX promotions_initiative_idx ON app.promotions (initiative_id, promoted_at DESC);
ALTER TABLE app.promotions ENABLE ROW LEVEL SECURITY;
CREATE POLICY promotions_tenant ON app.promotions TO flow_ea_app
  USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()));
GRANT SELECT, INSERT, UPDATE, DELETE ON app.promotions TO flow_ea_app;

ALTER TABLE app.change_log DROP CONSTRAINT change_log_action_check;
ALTER TABLE app.change_log ADD CONSTRAINT change_log_action_check CHECK (action IN ('created', 'updated', 'deleted', 'archived', 'restored', 'reset', 'copied'));

-- Live refuses every change to its objects, relationships, diagrams and domains, whatever route makes
-- it (8.9), unless the transaction is promoting or otherwise allowed to (app.live_write). Enforced
-- here rather than in routes, so that a route added later cannot forget. Counting a view of a
-- diagram is reading it, so that alone is let through.
CREATE FUNCTION app.refuse_live_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item record;
  ws uuid;
  editing uuid;
BEGIN
  IF current_setting('app.live_write', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN item := OLD; ELSE item := NEW; END IF;
  IF TG_ARGV[0] = 'diagram' THEN
    SELECT d.workspace_id INTO ws FROM app.diagrams d WHERE d.id = item.diagram_id;
  ELSE
    ws := item.workspace_id;
  END IF;
  IF ws IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  SELECT o.editing_workspace_id INTO editing FROM app.organisations o WHERE o.live_workspace_id = ws;
  IF NOT FOUND THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_TABLE_NAME = 'diagrams' AND TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'view_count') = (to_jsonb(OLD) - 'view_count') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'The Live workspace changes only by promotion'
    USING ERRCODE = 'NF001', DETAIL = COALESCE(editing::text, '');
END $$;

CREATE TRIGGER objects_live BEFORE INSERT OR UPDATE OR DELETE ON app.objects FOR EACH ROW EXECUTE FUNCTION app.refuse_live_write('workspace');
CREATE TRIGGER relationships_live BEFORE INSERT OR UPDATE OR DELETE ON app.relationships FOR EACH ROW EXECUTE FUNCTION app.refuse_live_write('workspace');
CREATE TRIGGER diagrams_live BEFORE INSERT OR UPDATE OR DELETE ON app.diagrams FOR EACH ROW EXECUTE FUNCTION app.refuse_live_write('workspace');
CREATE TRIGGER domains_live BEFORE INSERT OR UPDATE OR DELETE ON app.domains FOR EACH ROW EXECUTE FUNCTION app.refuse_live_write('workspace');
CREATE TRIGGER diagram_elements_live BEFORE INSERT OR UPDATE OR DELETE ON app.diagram_elements FOR EACH ROW EXECUTE FUNCTION app.refuse_live_write('diagram');
CREATE TRIGGER diagram_edges_live BEFORE INSERT OR UPDATE OR DELETE ON app.diagram_edges FOR EACH ROW EXECUTE FUNCTION app.refuse_live_write('diagram');
CREATE TRIGGER diagram_connectors_live BEFORE INSERT OR UPDATE OR DELETE ON app.diagram_connectors FOR EACH ROW EXECUTE FUNCTION app.refuse_live_write('diagram');
