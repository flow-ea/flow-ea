-- Signing in through the company's identity provider, beside invitations (15.15, 15.16).

-- The role someone joins with on their first sign-in through the company's provider, or null for nobody
-- to join that way, and the email domains that must sign in through it. A reset keeps both, like the announcement.
ALTER TABLE app.organisations
  ADD COLUMN sso_join_role text CHECK (sso_join_role IN ('viewer', 'architect')),
  ADD COLUMN sso_domains text[] NOT NULL DEFAULT '{}';

-- How each person last signed in, so Members can show it and an Administrator can see who a domain affects.
ALTER TABLE app.users ADD COLUMN last_sign_in text CHECK (last_sign_in IN ('password', 'sso'));

-- Someone signing in through the company's provider for the first time joins every organisation that
-- lets people join that way. They belong to none yet, so row-level security would show them none.
CREATE FUNCTION app.sso_join_organisations() RETURNS TABLE (org_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT id, sso_join_role FROM app.organisations WHERE sso_join_role IS NOT NULL
$$;
REVOKE ALL ON FUNCTION app.sso_join_organisations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sso_join_organisations() TO flow_ea_app;
