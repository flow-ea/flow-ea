-- Whether one object may contain another now follows from the relationship types between them: each
-- has a flag, on by default, and nesting creates or uses one of them (1.7, 2.5). Containment rules,
-- and with them mandatory containment, are gone. Objects already nested keep their parents.
ALTER TABLE app.relationship_types ADD COLUMN containment boolean NOT NULL DEFAULT true;
DROP TABLE app.containment_rules;
