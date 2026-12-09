-- Governance tasks (14.27 to 14.33). People holding the governance role define checks that the agent
-- worker carries out on objects or diagrams. A task's run is a review run marked as governance, so that
-- claiming, the trace, cancelling and the month's limit are the ones reviews have. Its findings are
-- findings too, marked the same way, and belong to everyone who governs rather than to whoever ran it.

CREATE TABLE app.governance_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  -- Set only when objects or diagrams are chosen one by one, since those belong to one workspace.
  workspace_id uuid REFERENCES app.workspaces ON DELETE CASCADE,
  name text NOT NULL,
  instructions text NOT NULL,
  scope jsonb NOT NULL,
  budget numeric NOT NULL,
  created_by uuid REFERENCES app.users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX governance_tasks_name_idx ON app.governance_tasks (org_id, lower(name));
-- Removing a source takes it out of every task, as it does out of every review (14.7).
CREATE TABLE app.governance_task_sources (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES app.governance_tasks ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES app.sources ON DELETE CASCADE,
  PRIMARY KEY (task_id, source_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['governance_tasks', 'governance_task_sources']
  LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I TO flow_ea_app USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()))', t || '_tenant', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO flow_ea_app', t);
  END LOOP;
END $$;

ALTER TABLE app.review_runs
  ADD COLUMN governance boolean NOT NULL DEFAULT false,
  ADD COLUMN task_id uuid REFERENCES app.governance_tasks ON DELETE SET NULL,
  -- What a run of a task on diagrams checks. One on objects uses object_ids.
  ADD COLUMN diagram_ids uuid[] NOT NULL DEFAULT '{}';
-- One run of a task at a time in a workspace, however many people press Run.
CREATE UNIQUE INDEX review_runs_task_active_idx ON app.review_runs (task_id, workspace_id) WHERE status IN ('queued', 'running');
CREATE INDEX review_runs_task_idx ON app.review_runs (task_id, created_at DESC) WHERE task_id IS NOT NULL;

ALTER TABLE app.review_run_steps ADD COLUMN diagram_id uuid;

-- A governance finding may be about a diagram alone, and outlives the diagram it led to the deletion of.
ALTER TABLE app.findings
  ALTER COLUMN object_id DROP NOT NULL,
  ADD COLUMN governance boolean NOT NULL DEFAULT false,
  ADD COLUMN task_id uuid REFERENCES app.governance_tasks ON DELETE SET NULL,
  ADD COLUMN diagram_id uuid REFERENCES app.diagrams ON DELETE SET NULL,
  ADD COLUMN diagram_name text,
  -- The version of the object or diagram when it was checked: a deleted finding returns only once that has changed.
  ADD COLUMN subject_version integer,
  ADD CONSTRAINT findings_subject_check CHECK (governance OR object_id IS NOT NULL),
  DROP CONSTRAINT findings_kind_check,
  ADD CONSTRAINT findings_kind_check CHECK (kind IN ('missing_object', 'missing_relationship', 'attribute_mismatch', 'possibly_obsolete', 'link_to_confirm', 'conflict',
    'diagram_obsolete', 'diagram_add_object', 'diagram_remove_object', 'observation'));
CREATE UNIQUE INDEX findings_governance_open_idx ON app.findings (workspace_id, task_id, fingerprint) WHERE governance AND status = 'open';
CREATE INDEX findings_governance_idx ON app.findings (workspace_id, status, created_at DESC) WHERE governance;
CREATE INDEX findings_diagram_idx ON app.findings (diagram_id) WHERE diagram_id IS NOT NULL;
