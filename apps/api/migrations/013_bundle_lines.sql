-- Whether several lines of a relationship type between the same two cards, the same way round, are drawn as one
-- line with a count. Off by default, so each is its own line. For a connector type it is read from the consumer end.
ALTER TABLE app.relationship_types ADD COLUMN bundle boolean NOT NULL DEFAULT false;
