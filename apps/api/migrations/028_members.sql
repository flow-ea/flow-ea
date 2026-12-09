-- Administrators add people, who sign in with a one-time password (15.11 to 15.13, 15.17, 15.18).

-- A person added by an Administrator is recorded before they ever sign in, so Members can say who has
-- not signed in yet. Everyone recorded until now was recorded by signing in.
ALTER TABLE app.users ADD COLUMN first_signed_in_at timestamptz;
UPDATE app.users SET first_signed_in_at = created_at;

-- Once an organisation exists, nobody can create another (15.18). Row-level security hides every
-- organisation from someone who belongs to none, so this one function answers whether any exists.
CREATE FUNCTION app.organisation_exists() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.organisations)
$$;
REVOKE ALL ON FUNCTION app.organisation_exists() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.organisation_exists() TO flow_ea_app;

-- A removed member's account is disabled only if they belong to no other organisation (15.17). Row-level
-- security shows only the current organisation's members, so this answers for one person, and only yes or no.
CREATE FUNCTION app.member_elsewhere(person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.org_members WHERE user_id = person AND org_id IS DISTINCT FROM app.current_org())
$$;
REVOKE ALL ON FUNCTION app.member_elsewhere(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_elsewhere(uuid) TO flow_ea_app;
