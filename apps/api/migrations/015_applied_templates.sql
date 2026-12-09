-- Which metamodel templates an organisation has applied. LeanIX is offered, linked to and
-- connected only once its template has been (12.8, 15.6), so that otherwise nothing mentions it.
ALTER TABLE app.organisations ADD COLUMN templates text[] NOT NULL DEFAULT '{}';

-- A metamodel made from the LeanIX template before this was recorded has all 12 of its top-level types.
UPDATE app.organisations o SET templates = ARRAY['leanix-v4']
WHERE (SELECT count(DISTINCT lower(t.name)) FROM app.object_types t WHERE t.org_id = o.id AND lower(t.name) IN (
  'objective', 'platform', 'initiative', 'organization', 'business capability', 'business context',
  'data object', 'application', 'interface', 'provider', 'it component', 'tech category')) = 12;
