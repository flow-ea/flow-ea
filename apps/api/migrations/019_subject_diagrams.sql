-- Subject diagrams (3.31 to 3.35). An object is the subject of one diagram at most in each workspace
-- (3.33), and its diagram draws it as a boundary, which is its own row in diagram_elements.
--
-- Where several diagrams share a subject, the object's default drill-down keeps it, otherwise the
-- most recently edited one. The others keep their content and lose their subject, each recorded in
-- the change log with the route 'migration'. Live is changed too, since it is held to the same rule.
SELECT set_config('app.live_write', 'on', true);

CREATE TEMPORARY TABLE subject_losers ON COMMIT DROP AS
SELECT d.id, d.org_id, d.workspace_id, d.subject_object_id
FROM app.diagrams d
JOIN app.objects o ON o.id = d.subject_object_id
WHERE d.subject_object_id IS NOT NULL
  AND d.id <> (
    SELECT k.id FROM app.diagrams k
    WHERE k.workspace_id = d.workspace_id AND k.subject_object_id = d.subject_object_id
    ORDER BY (k.id = o.default_diagram_id) DESC, k.updated_at DESC, k.id
    LIMIT 1
  );

-- An initiative's scope is what its diagrams draw (9.2). What the diagrams losing it drew is added to
-- it directly (9.14), so the scope and its change list do not shrink.
INSERT INTO app.initiative_items (org_id, workspace_id, initiative_id, object_id)
SELECT DISTINCT l.org_id, l.workspace_id, l.subject_object_id, e.object_id
FROM subject_losers l
JOIN app.objects i ON i.id = l.subject_object_id
JOIN app.object_types t ON t.id = i.object_type_id AND t.carries_change
JOIN app.diagram_elements e ON e.diagram_id = l.id
WHERE e.object_id <> l.subject_object_id
  AND NOT EXISTS (SELECT 1 FROM app.organisations g WHERE g.live_workspace_id = l.workspace_id)
ON CONFLICT DO NOTHING;

INSERT INTO app.change_log (org_id, workspace_id, entity_kind, entity_id, action, actor_user_id, route, correlation_id, before_state, after_state)
SELECT l.org_id, l.workspace_id, 'diagram', l.id, 'updated', NULL, 'migration', gen_random_uuid(),
  jsonb_build_object('subjectObjectId', l.subject_object_id), jsonb_build_object('subjectObjectId', NULL)
FROM subject_losers l;

UPDATE app.diagrams d SET subject_object_id = NULL, updated_at = now() FROM subject_losers l WHERE d.id = l.id;

CREATE UNIQUE INDEX diagrams_one_per_subject ON app.diagrams (workspace_id, subject_object_id) WHERE subject_object_id IS NOT NULL;

-- Every subject is drawn on its diagram as its boundary. One not placed yet goes to the left of what is there.
INSERT INTO app.diagram_elements (org_id, diagram_id, object_id, x, y, width, height)
SELECT d.org_id, d.id, d.subject_object_id,
  coalesce((SELECT min(e.x) FROM app.diagram_elements e WHERE e.diagram_id = d.id), 0) - 600,
  coalesce((SELECT min(e.y) FROM app.diagram_elements e WHERE e.diagram_id = d.id), 0),
  400, 300
FROM app.diagrams d
JOIN app.diagram_types t ON t.id = d.diagram_type_id AND t.renderer = 'graph'
WHERE d.subject_object_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM app.diagram_elements e WHERE e.diagram_id = d.id AND e.object_id = d.subject_object_id);

-- Drill-down goes to the one diagram an object has, so there is no default to choose (3.10 withdrawn).
ALTER TABLE app.objects DROP COLUMN default_diagram_id;

SELECT set_config('app.live_write', '', true);
