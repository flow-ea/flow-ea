-- Share links (11.1, 11.2, 11.5): a read-only live view of one diagram for people without a seat.
-- Only a hash of the token is kept, so a database dump does not hand out working links.
CREATE TABLE app.share_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  diagram_id uuid NOT NULL REFERENCES app.diagrams ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  -- Viewers stay on this diagram (11.2). Off lets them open the workspace's other diagrams.
  limit_to_diagram boolean NOT NULL DEFAULT true,
  -- The sharer's view when the link was made: viewport and selection.
  view jsonb NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES app.users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX share_links_diagram_idx ON app.share_links (diagram_id);
ALTER TABLE app.share_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY share_links_tenant ON app.share_links TO flow_ea_app
  USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()));
GRANT SELECT, INSERT, UPDATE, DELETE ON app.share_links TO flow_ea_app;

-- An Administrator can turn share links off (11.5), which stops existing links without deleting them.
ALTER TABLE app.organisations ADD COLUMN share_links_enabled boolean NOT NULL DEFAULT true;

-- An anonymous request does not know its organisation, and row-level security needs one. This
-- answers only which link a token hash names, and only while the organisation allows sharing.
-- Everything the viewer then reads runs inside that organisation as usual.
CREATE FUNCTION app.resolve_share_link(hash text)
RETURNS TABLE (id uuid, org_id uuid, workspace_id uuid, diagram_id uuid, limit_to_diagram boolean, view jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id, l.org_id, l.workspace_id, l.diagram_id, l.limit_to_diagram, l.view
  FROM app.share_links l JOIN app.organisations o ON o.id = l.org_id
  WHERE l.token_hash = hash AND o.share_links_enabled
$$;
REVOKE ALL ON FUNCTION app.resolve_share_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_share_link(text) TO flow_ea_app;
