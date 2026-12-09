-- Any sign-in through the company's provider by someone not yet a member joins them (15.15), not only
-- their first, which locked out anyone whose first try came before setup was finished. The provider
-- decides who may come in. A removed member stays out because their Keycloak account is disabled.
DROP FUNCTION app.sso_join_organisations();

-- The organisations that let people join through the company and do not have this person, with the role.
-- They belong to none of them, so row-level security would show them none.
CREATE FUNCTION app.sso_join_organisations(person uuid) RETURNS TABLE (org_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT o.id, o.sso_join_role FROM app.organisations o
  WHERE o.sso_join_role IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM app.org_members m WHERE m.org_id = o.id AND m.user_id = person)
$$;
REVOKE ALL ON FUNCTION app.sso_join_organisations(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sso_join_organisations(uuid) TO flow_ea_app;
