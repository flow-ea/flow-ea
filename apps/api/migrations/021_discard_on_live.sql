-- Making a workspace Live, or choosing its editing workspace, can empty one of the two when both
-- hold content (8.8, 8.11). Emptying is recorded once for the workspace, as copying is.
ALTER TABLE app.change_log DROP CONSTRAINT change_log_action_check;
ALTER TABLE app.change_log ADD CONSTRAINT change_log_action_check CHECK (action IN ('created', 'updated', 'deleted', 'archived', 'restored', 'reset', 'copied', 'emptied'));
