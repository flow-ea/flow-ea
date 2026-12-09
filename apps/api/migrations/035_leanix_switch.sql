-- Flow no longer has built-in templates: metamodels are imported from files, such as those in
-- flow-ea/flow-models. LeanIX was turned on by applying its template, and is now turned on by an
-- Administrator in Settings (12.8, 15.6). An organisation that applied the template keeps it on.
ALTER TABLE app.organisations ADD COLUMN leanix_enabled boolean NOT NULL DEFAULT false;
UPDATE app.organisations SET leanix_enabled = true WHERE 'leanix-v4' = ANY(templates);
ALTER TABLE app.organisations DROP COLUMN templates;
