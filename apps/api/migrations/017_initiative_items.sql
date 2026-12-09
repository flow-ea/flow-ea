-- Objects and relationships added to an initiative's scope directly, rather than drawn on one of its
-- diagrams (9.2, 9.14). Each row names the initiative and exactly one object or relationship in the
-- same workspace. An archived item stays listed here but is hidden by the archive policy on its own
-- table, so it drops out of the scope while archived and returns if restored. Purging it removes
-- the row through the cascade.
CREATE TABLE app.initiative_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  initiative_id uuid NOT NULL REFERENCES app.objects ON DELETE CASCADE,
  object_id uuid REFERENCES app.objects ON DELETE CASCADE,
  relationship_id uuid REFERENCES app.relationships ON DELETE CASCADE,
  added_by uuid REFERENCES app.users ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT initiative_items_one_item CHECK ((object_id IS NULL) <> (relationship_id IS NULL))
);
CREATE UNIQUE INDEX initiative_items_object_idx ON app.initiative_items (initiative_id, object_id) WHERE object_id IS NOT NULL;
CREATE UNIQUE INDEX initiative_items_relationship_idx ON app.initiative_items (initiative_id, relationship_id) WHERE relationship_id IS NOT NULL;
-- The foreign keys are checked when an object or relationship is purged, so they need indexes of their own.
CREATE INDEX initiative_items_object_ref_idx ON app.initiative_items (object_id) WHERE object_id IS NOT NULL;
CREATE INDEX initiative_items_relationship_ref_idx ON app.initiative_items (relationship_id) WHERE relationship_id IS NOT NULL;
CREATE INDEX initiative_items_workspace_idx ON app.initiative_items (workspace_id);

ALTER TABLE app.initiative_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY initiative_items_tenant ON app.initiative_items TO flow_ea_app
  USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()));
GRANT SELECT, INSERT, UPDATE, DELETE ON app.initiative_items TO flow_ea_app;

-- Initiatives are scoped in the editing workspace, so Live refuses these too (8.9).
CREATE TRIGGER initiative_items_live BEFORE INSERT OR UPDATE OR DELETE ON app.initiative_items FOR EACH ROW EXECUTE FUNCTION app.refuse_live_write('workspace');
