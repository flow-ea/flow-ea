-- Reviews against sources (14.5 to 14.25) and the AI connection they use (15.9). An agent worker,
-- signed in as a service account, reads what other systems say about objects through MCP servers
-- and proposes findings. Nothing it does changes the model: people accept findings.

-- Reviews are the organisation's choice, apart from anyone's own AI switch (14.1, 14.5).
ALTER TABLE app.organisations
  ADD COLUMN reviews_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN review_monthly_limit numeric;

-- One AI endpoint per organisation, speaking Anthropic's Messages API (15.9). The key is encrypted
-- by the API before it arrives here, as connector tokens are.
CREATE TABLE app.ai_settings (
  org_id uuid PRIMARY KEY REFERENCES app.organisations ON DELETE CASCADE,
  url text NOT NULL,
  model text NOT NULL,
  auth_style text NOT NULL CHECK (auth_style IN ('x-api-key', 'bearer')),
  token_encrypted text NOT NULL,
  input_price numeric NOT NULL,
  output_price numeric NOT NULL,
  updated_by uuid NOT NULL REFERENCES app.users,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Remote MCP servers (14.6). Tools are what the server last listed, and allowed_tools those ticked (14.8).
CREATE TABLE app.sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  token_encrypted text,
  allow_private boolean NOT NULL DEFAULT false,
  guidance text NOT NULL DEFAULT '',
  tools jsonb NOT NULL DEFAULT '[]',
  allowed_tools text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'connected', 'failing', 'paused')),
  status_message text,
  tested_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sources_name_idx ON app.sources (org_id, lower(name));

-- How a type's objects are found in a source (14.9).
CREATE TABLE app.source_locators (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES app.sources ON DELETE CASCADE,
  object_type_id uuid NOT NULL REFERENCES app.object_types ON DELETE CASCADE,
  attribute_key text,
  search_by_name boolean NOT NULL,
  PRIMARY KEY (source_id, object_type_id)
);

-- The source authoritative for an attribute of a type, or for its status when the key is empty (14.12).
CREATE TABLE app.source_authorities (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  object_type_id uuid NOT NULL REFERENCES app.object_types ON DELETE CASCADE,
  attribute_key text NOT NULL DEFAULT '',
  source_id uuid NOT NULL REFERENCES app.sources ON DELETE CASCADE,
  PRIMARY KEY (object_type_id, attribute_key)
);

CREATE TABLE app.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  name text NOT NULL,
  instructions text NOT NULL,
  kinds text[] NOT NULL,
  budget numeric NOT NULL,
  schedule text NOT NULL DEFAULT 'none' CHECK (schedule IN ('none', 'daily', 'weekly')),
  schedule_scope text NOT NULL DEFAULT 'all' CHECK (schedule_scope IN ('all', 'changed')),
  workspace_id uuid REFERENCES app.workspaces ON DELETE SET NULL,
  paused boolean NOT NULL DEFAULT false,
  last_scheduled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX reviews_name_idx ON app.reviews (org_id, lower(name));
-- Removing a source or a type takes it out of every review (14.7).
CREATE TABLE app.review_sources (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  review_id uuid NOT NULL REFERENCES app.reviews ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES app.sources ON DELETE CASCADE,
  PRIMARY KEY (review_id, source_id)
);
CREATE TABLE app.review_types (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  review_id uuid NOT NULL REFERENCES app.reviews ON DELETE CASCADE,
  object_type_id uuid NOT NULL REFERENCES app.object_types ON DELETE CASCADE,
  PRIMARY KEY (review_id, object_type_id)
);

-- A run is a job the agent worker claims. It keeps the definition it ran with, so a dry run needs no
-- saved review and the trace says what was asked even after the review changes (14.10, 14.24).
CREATE TABLE app.review_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  review_id uuid REFERENCES app.reviews ON DELETE SET NULL,
  review_name text NOT NULL,
  definition jsonb NOT NULL,
  requested_by uuid REFERENCES app.users,
  dry_run boolean NOT NULL DEFAULT false,
  object_ids uuid[] NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled', 'stopped')),
  reviewed integer NOT NULL DEFAULT 0,
  findings integer NOT NULL DEFAULT 0,
  unlocated integer NOT NULL DEFAULT 0,
  cost numeric NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  error text,
  unreachable_sources text[] NOT NULL DEFAULT '{}',
  -- A dry run's findings are kept here, never in app.findings (14.10).
  dry_findings jsonb NOT NULL DEFAULT '[]',
  heartbeat_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX review_runs_queue_idx ON app.review_runs (created_at) WHERE status = 'queued';
CREATE INDEX review_runs_org_idx ON app.review_runs (org_id, created_at DESC);

CREATE TABLE app.review_run_steps (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES app.review_runs ON DELETE CASCADE,
  seq integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('object', 'model', 'tool', 'finding', 'note', 'error')),
  object_id uuid,
  source_name text,
  detail jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (run_id, seq)
);

-- Findings belong to the workspace they were found in, and are never copied or promoted (14.16).
CREATE TABLE app.findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  object_id uuid NOT NULL REFERENCES app.objects ON DELETE CASCADE,
  review_id uuid REFERENCES app.reviews ON DELETE SET NULL,
  run_id uuid REFERENCES app.review_runs ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('missing_object', 'missing_relationship', 'attribute_mismatch', 'possibly_obsolete', 'link_to_confirm', 'conflict')),
  fingerprint text NOT NULL,
  summary text NOT NULL,
  proposal jsonb NOT NULL,
  confidence numeric,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected', 'outdated', 'resolved')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by uuid REFERENCES app.users
);
CREATE UNIQUE INDEX findings_open_idx ON app.findings (workspace_id, fingerprint) WHERE status = 'open';
CREATE INDEX findings_object_idx ON app.findings (object_id, status);
CREATE INDEX findings_rejected_idx ON app.findings (workspace_id, fingerprint) WHERE status = 'rejected';

CREATE TABLE app.finding_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  finding_id uuid NOT NULL REFERENCES app.findings ON DELETE CASCADE,
  source_id uuid REFERENCES app.sources ON DELETE SET NULL,
  source_name text NOT NULL,
  link text,
  -- Kept only while the finding is open, and deleted with its source (14.7, 14.16).
  excerpt text,
  evidence_hash text NOT NULL,
  confidence numeric,
  read_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX finding_evidence_finding_idx ON app.finding_evidence (finding_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_settings', 'sources', 'source_locators', 'source_authorities', 'reviews', 'review_sources',
    'review_types', 'review_runs', 'review_run_steps', 'findings', 'finding_evidence']
  LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I TO flow_ea_app USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()))', t || '_tenant', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO flow_ea_app', t);
  END LOOP;
END $$;

-- Findings and their history (14.25).
ALTER TABLE app.change_log DROP CONSTRAINT change_log_action_check;
ALTER TABLE app.change_log ADD CONSTRAINT change_log_action_check CHECK (action IN ('created', 'updated', 'deleted', 'archived', 'restored', 'reset', 'copied', 'emptied', 'accepted', 'rejected', 'closed'));

-- The agent worker takes the next queued run in any organisation with reviews on. It works across
-- tenants, so this runs as the owner, and only the worker's database role may call it. A run left
-- running by a lost worker is queued again.
CREATE FUNCTION app.claim_review_run() RETURNS TABLE (run_id uuid, run_org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE r record;
BEGIN
  UPDATE app.review_runs SET status = 'queued' WHERE status = 'running' AND heartbeat_at < now() - interval '5 minutes';
  SELECT x.id, x.org_id INTO r FROM app.review_runs x JOIN app.organisations o ON o.id = x.org_id
    WHERE x.status = 'queued' AND o.reviews_enabled ORDER BY x.created_at LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
  IF r.id IS NULL THEN RETURN; END IF;
  UPDATE app.review_runs SET status = 'running', heartbeat_at = now(), started_at = COALESCE(started_at, now()) WHERE id = r.id;
  run_id := r.id; run_org_id := r.org_id;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION app.claim_review_run() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_review_run() TO flow_ea_worker;

-- Queues the reviews whose schedule is due (14.11): each reviews its types, subtypes included, in its
-- workspace, either all their objects or those changed since its last run. Returns how many it queued.
CREATE FUNCTION app.queue_scheduled_reviews() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE rv record; ids uuid[]; queued integer := 0;
BEGIN
  FOR rv IN
    SELECT r.* FROM app.reviews r JOIN app.organisations o ON o.id = r.org_id
    WHERE o.reviews_enabled AND NOT r.paused AND r.schedule <> 'none' AND r.workspace_id IS NOT NULL
      AND r.workspace_id IS DISTINCT FROM o.live_workspace_id
      AND (r.last_scheduled_at IS NULL OR r.last_scheduled_at < now() - CASE r.schedule WHEN 'daily' THEN interval '1 day' ELSE interval '7 days' END)
      AND NOT EXISTS (SELECT 1 FROM app.review_runs x WHERE x.review_id = r.id AND x.status IN ('queued', 'running'))
    FOR UPDATE OF r SKIP LOCKED
  LOOP
    WITH RECURSIVE family AS (
      SELECT object_type_id AS id FROM app.review_types WHERE review_id = rv.id
      UNION SELECT t.id FROM app.object_types t JOIN family f ON t.parent_type_id = f.id
    )
    SELECT array_agg(o.id ORDER BY o.name) INTO ids FROM (
      SELECT o.id, o.name FROM app.objects o
      WHERE o.workspace_id = rv.workspace_id AND o.archive_id IS NULL AND o.object_type_id IN (SELECT id FROM family)
        AND (rv.schedule_scope = 'all' OR rv.last_scheduled_at IS NULL OR o.updated_at > rv.last_scheduled_at)
      ORDER BY o.name LIMIT 5000
    ) o;
    UPDATE app.reviews SET last_scheduled_at = now() WHERE id = rv.id;
    IF ids IS NULL THEN CONTINUE; END IF;
    INSERT INTO app.review_runs (org_id, workspace_id, review_id, review_name, definition, object_ids)
    SELECT rv.org_id, rv.workspace_id, rv.id, rv.name,
      jsonb_build_object(
        'objectTypeIds', (SELECT jsonb_agg(object_type_id) FROM app.review_types WHERE review_id = rv.id),
        'sourceIds', (SELECT COALESCE(jsonb_agg(source_id), '[]') FROM app.review_sources WHERE review_id = rv.id),
        'kinds', to_jsonb(rv.kinds), 'budget', rv.budget, 'instructions', rv.instructions),
      ids;
    queued := queued + 1;
  END LOOP;
  RETURN queued;
END $$;
REVOKE ALL ON FUNCTION app.queue_scheduled_reviews() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.queue_scheduled_reviews() TO flow_ea_worker;
