-- Containing an object also creates a relationship in the model. A rule can name which relationship
-- type, leave it to be worked out (NULL), or turn this off.
ALTER TABLE app.containment_rules
  ADD COLUMN relationship_type_id uuid REFERENCES app.relationship_types ON DELETE SET NULL,
  ADD COLUMN creates_relationship boolean NOT NULL DEFAULT true;
