-- A number attribute can have a unit, such as £ or days (1.27), and an attribute can be calculated from the
-- objects its type is related to (1.28). A calculation names a relationship type, an attribute and statuses
-- by id inside its JSON, which foreign keys cannot check, so repo/metamodel.ts refuses to delete what one
-- uses. Results are worked out when read, so nothing else is stored.
ALTER TABLE app.attributes ADD COLUMN unit text;
ALTER TABLE app.attributes ADD COLUMN calculation jsonb;
ALTER TABLE app.attributes ADD CONSTRAINT attributes_unit_check CHECK (unit IS NULL OR type = 'number');
ALTER TABLE app.attributes ADD CONSTRAINT attributes_calculation_check
  CHECK ((type = 'calculated') = (calculation IS NOT NULL) AND (calculation IS NULL OR object_type_id IS NOT NULL));
