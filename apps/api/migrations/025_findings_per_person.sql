-- Findings belong to the person whose review found them (14.16): each person sees only their own,
-- reads sources with their own access, and their newer reviews replace only their own earlier
-- findings (14.21). Accepting one changes the model for everyone, which closes others' findings
-- about the same thing. Findings from runs nobody started keep no owner.
ALTER TABLE app.findings ADD COLUMN owner_id uuid REFERENCES app.users ON DELETE SET NULL;
UPDATE app.findings f SET owner_id = r.requested_by FROM app.review_runs r WHERE r.id = f.run_id;
DROP INDEX app.findings_open_idx;
DROP INDEX app.findings_rejected_idx;
CREATE UNIQUE INDEX findings_open_idx ON app.findings (workspace_id, owner_id, fingerprint) WHERE status = 'open';
CREATE INDEX findings_rejected_idx ON app.findings (workspace_id, owner_id, fingerprint) WHERE status = 'rejected';
CREATE INDEX findings_owner_idx ON app.findings (workspace_id, owner_id, status);
