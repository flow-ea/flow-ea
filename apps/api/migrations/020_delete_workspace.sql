-- Deleting a workspace (8.10). Deleting Live's editing workspace leaves Live without one until an
-- Administrator chooses another (8.11), so an editing workspace now needs Live, but not the reverse.
ALTER TABLE app.organisations DROP CONSTRAINT organisations_live_pair;
ALTER TABLE app.organisations ADD CONSTRAINT organisations_live_pair CHECK (
  (editing_workspace_id IS NULL OR live_workspace_id IS NOT NULL) AND (live_workspace_id IS NULL OR live_workspace_id <> editing_workspace_id));
