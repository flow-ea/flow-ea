-- A relationship's own label on diagrams (3.37). Null shows its type's name, so renaming the type
-- still changes every line nobody has relabelled.
ALTER TABLE app.relationships
  ADD COLUMN IF NOT EXISTS label text CHECK (label IS NULL OR (length(label) BETWEEN 1 AND 50));
