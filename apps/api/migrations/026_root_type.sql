-- The root type (1.23): one abstract type per organisation that every type without a parent inherits
-- from, holding the attributes, statuses and relationship types every object has. Top-level types keep
-- parent_type_id null; the inheritance is worked out from is_root. Types can switch the root's
-- attributes and relationship types off for themselves and their subtypes (1.24).
ALTER TABLE app.object_types ADD COLUMN is_root boolean NOT NULL DEFAULT false;
ALTER TABLE app.object_types ADD CONSTRAINT object_types_root_has_no_parent CHECK (NOT is_root OR parent_type_id IS NULL);
CREATE UNIQUE INDEX object_types_root_idx ON app.object_types (org_id) WHERE is_root;

-- Named Object, unless a type already has that name.
CREATE FUNCTION app.create_root_type(org uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  root_name text := 'Object';
  n int := 2;
BEGIN
  WHILE EXISTS (SELECT 1 FROM app.object_types WHERE org_id = org AND lower(name) = lower(root_name)) LOOP
    root_name := 'Object ' || n;
    n := n + 1;
  END LOOP;
  INSERT INTO app.object_types (org_id, name, plural_name, icon, colour, shape, is_root)
  VALUES (org, root_name, CASE WHEN root_name = 'Object' THEN 'Objects' ELSE root_name END, 'box', '#6b7280', 'rounded', true)
  ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION app.create_root_type(uuid) FROM PUBLIC;

SELECT app.create_root_type(id) FROM app.organisations;

CREATE FUNCTION app.organisation_root_type() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM app.create_root_type(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER organisations_root_type AFTER INSERT ON app.organisations
  FOR EACH ROW EXECUTE FUNCTION app.organisation_root_type();

CREATE TABLE app.root_exclusions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  object_type_id uuid NOT NULL REFERENCES app.object_types ON DELETE CASCADE,
  attribute_id uuid REFERENCES app.attributes ON DELETE CASCADE,
  relationship_type_id uuid REFERENCES app.relationship_types ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((attribute_id IS NULL) <> (relationship_type_id IS NULL))
);
CREATE UNIQUE INDEX root_exclusions_attribute_idx ON app.root_exclusions (object_type_id, attribute_id) WHERE attribute_id IS NOT NULL;
CREATE UNIQUE INDEX root_exclusions_relationship_idx ON app.root_exclusions (object_type_id, relationship_type_id) WHERE relationship_type_id IS NOT NULL;
CREATE INDEX root_exclusions_org_idx ON app.root_exclusions (org_id);

ALTER TABLE app.root_exclusions ENABLE ROW LEVEL SECURITY;
CREATE POLICY root_exclusions_tenant ON app.root_exclusions TO flow_ea_app
  USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()));
GRANT SELECT, INSERT, UPDATE, DELETE ON app.root_exclusions TO flow_ea_app;
