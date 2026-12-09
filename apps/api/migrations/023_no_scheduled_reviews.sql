-- Scheduled reviews (14.11) are withdrawn: every review run is started by a person. Runs a schedule
-- already queued keep no requester, and are listed as started by no one.
DROP FUNCTION app.queue_scheduled_reviews();
ALTER TABLE app.reviews
  DROP COLUMN schedule,
  DROP COLUMN schedule_scope,
  DROP COLUMN workspace_id,
  DROP COLUMN paused,
  DROP COLUMN last_scheduled_at;
