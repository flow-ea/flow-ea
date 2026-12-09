-- An object type can be drawn as a connector (1.20): its objects stay objects, and diagrams draw each as
-- lines from the object at its provider end to each object at its consumer end. The two columns name the
-- relationship types for those ends, and both are set or neither.
ALTER TABLE app.object_types
  ADD COLUMN connector_provider_type_id uuid REFERENCES app.relationship_types,
  ADD COLUMN connector_consumer_type_id uuid REFERENCES app.relationship_types,
  ADD CONSTRAINT object_types_connector_both CHECK ((connector_provider_type_id IS NULL) = (connector_consumer_type_id IS NULL));

-- The connector lines on a diagram, one per consumer, keyed by the consumer's relationship. As with
-- diagram_edges, a line is drawn when its row is here and both of its ends are on the diagram (3.24).
CREATE TABLE app.diagram_connectors (
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  diagram_id uuid NOT NULL REFERENCES app.diagrams ON DELETE CASCADE,
  relationship_id uuid NOT NULL REFERENCES app.relationships ON DELETE CASCADE,
  PRIMARY KEY (diagram_id, relationship_id)
);
CREATE INDEX diagram_connectors_relationship_idx ON app.diagram_connectors (relationship_id);
ALTER TABLE app.diagram_connectors ENABLE ROW LEVEL SECURITY;
CREATE POLICY diagram_connectors_tenant ON app.diagram_connectors TO flow_ea_app
  USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()));
GRANT SELECT, INSERT, UPDATE, DELETE ON app.diagram_connectors TO flow_ea_app;
