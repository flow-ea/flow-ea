-- An announcement an Administrator shows everyone in the organisation when they sign in (15.10). It is
-- kept while turned off, so it can be turned back on unchanged. updated_at changes when it is turned on
-- or its text changes, so people who have already dismissed it see it again. It was briefly numbered 026, so a
-- database that applied it then is left as it is.
ALTER TABLE app.organisations
  ADD COLUMN IF NOT EXISTS announcement_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS announcement_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS announcement_updated_at timestamptz;
