-- A share link to a matrix shows people's names in its cells only if the person who made it chose so
-- (11.7). Fixed when the link is made. Existing links hide them.
ALTER TABLE app.share_links ADD COLUMN show_people boolean NOT NULL DEFAULT false;

-- The resolver answers what the link allows, so it gains the column. Its answer changes shape, so it
-- is dropped and made again.
DROP FUNCTION app.resolve_share_link(text);
CREATE FUNCTION app.resolve_share_link(hash text)
RETURNS TABLE (id uuid, org_id uuid, workspace_id uuid, diagram_id uuid, limit_to_diagram boolean, view jsonb, show_people boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id, l.org_id, l.workspace_id, l.diagram_id, l.limit_to_diagram, l.view, l.show_people
  FROM app.share_links l JOIN app.organisations o ON o.id = l.org_id
  WHERE l.token_hash = hash AND o.share_links_enabled
$$;
REVOKE ALL ON FUNCTION app.resolve_share_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_share_link(text) TO flow_ea_app;
