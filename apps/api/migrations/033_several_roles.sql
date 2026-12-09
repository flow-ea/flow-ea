-- A member holds one or more roles (10.8), and may do whatever any of them allows. Governance (14.27)
-- is held beside another role or on its own.
ALTER TABLE app.org_members ADD COLUMN roles text[];
UPDATE app.org_members SET roles = ARRAY[role];
ALTER TABLE app.org_members
  ALTER COLUMN roles SET NOT NULL,
  ADD CONSTRAINT org_members_roles_check CHECK (cardinality(roles) > 0 AND roles <@ ARRAY['admin', 'architect', 'viewer', 'billing', 'governance']::text[]),
  DROP COLUMN role;
