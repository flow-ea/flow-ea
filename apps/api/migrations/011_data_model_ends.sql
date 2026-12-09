-- A relationship type can carry a cardinality at each end, for data modelling. Its relationships hold the
-- two values as ordinary attributes, and diagrams draw them as crow's foot ends (1.19, 3.23).
ALTER TABLE app.relationship_types ADD COLUMN data_model boolean NOT NULL DEFAULT false;
