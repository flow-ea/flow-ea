-- Deleting an object or relationship archives it (2.13, 2.15). The rows stay, marked with the archive
-- they belong to, and row-level security hides them from every query, so no query can forget to.
-- An Administrator's restore or purge turns on app.show_archived for the statements that need them.
CREATE TABLE app.archives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  root_kind text NOT NULL CHECK (root_kind IN ('object', 'relationship')),
  root_id uuid NOT NULL,
  label text NOT NULL,
  type_name text NOT NULL,
  archived_by uuid REFERENCES app.users,
  archived_at timestamptz NOT NULL DEFAULT now(),
  -- What archiving detached from the rest of the model, so that restoring can put it back.
  snapshot jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX archives_workspace_idx ON app.archives (workspace_id, archived_at DESC, id);
ALTER TABLE app.archives ENABLE ROW LEVEL SECURITY;
CREATE POLICY archives_tenant ON app.archives TO flow_ea_app
  USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()));
GRANT SELECT, INSERT, UPDATE, DELETE ON app.archives TO flow_ea_app;

ALTER TABLE app.objects ADD COLUMN archive_id uuid REFERENCES app.archives ON DELETE SET NULL;
ALTER TABLE app.relationships ADD COLUMN archive_id uuid REFERENCES app.archives ON DELETE SET NULL;
CREATE INDEX objects_archive_idx ON app.objects (archive_id) WHERE archive_id IS NOT NULL;
CREATE INDEX relationships_archive_idx ON app.relationships (archive_id) WHERE archive_id IS NOT NULL;

-- An archived relationship must not stop the same one being made again. Queries by type still need
-- an index that is not limited to live rows, because the security rule is not one a partial index matches.
ALTER TABLE app.relationships DROP CONSTRAINT relationships_relationship_type_id_source_id_target_id_key;
CREATE UNIQUE INDEX relationships_live_unique_idx ON app.relationships (relationship_type_id, source_id, target_id) WHERE archive_id IS NULL;
CREATE INDEX relationships_type_source_target_idx ON app.relationships (relationship_type_id, source_id, target_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['objects', 'relationships']
  LOOP
    EXECUTE format(
      $f$ALTER POLICY %I ON app.%I
        USING (org_id = (SELECT app.current_org()) AND (archive_id IS NULL OR (SELECT current_setting('app.show_archived', true)) = 'on'))
        WITH CHECK (org_id = (SELECT app.current_org()))$f$,
      t || '_tenant', t);
  END LOOP;
END $$;

ALTER TABLE app.change_log DROP CONSTRAINT change_log_action_check;
ALTER TABLE app.change_log ADD CONSTRAINT change_log_action_check CHECK (action IN ('created', 'updated', 'deleted', 'archived', 'restored'));
