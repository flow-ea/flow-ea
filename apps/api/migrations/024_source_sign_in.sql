-- Sources sign in with OAuth, never a static token (14.6, 14.26). A source is signed in to by each
-- person with their own account, by the organisation with a client registered for it (client
-- credentials), or not at all for a server that needs no sign-in. Saved tokens are dropped: each
-- source must be signed in to again.
ALTER TABLE app.sources
  DROP COLUMN token_encrypted,
  ADD COLUMN sign_in text NOT NULL DEFAULT 'person' CHECK (sign_in IN ('person', 'organisation', 'none')),
  -- The client Flow signs in as: entered by an Administrator, or registered by Flow itself
  -- for the address people return to, which is kept so a change of address registers again.
  ADD COLUMN client_id text,
  ADD COLUMN client_secret_encrypted text,
  ADD COLUMN client_registered_for text,
  ADD COLUMN scope text;
UPDATE app.sources SET status = 'untested', status_message = NULL WHERE status <> 'paused';

-- What each person's sign-in to a source gave, or the organisation's when user_id is null. Only the API
-- reads the refresh token; the agent worker is handed access tokens (14.23). Leaving the organisation
-- deletes a person's connections.
CREATE TABLE app.source_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES app.sources ON DELETE CASCADE,
  user_id uuid,
  access_encrypted text,
  refresh_encrypted text,
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'lapsed')),
  status_message text,
  -- One refresh at a time, since a source may replace the refresh token each time it is used.
  refreshing_until timestamptz,
  connected_at timestamptz NOT NULL DEFAULT now(),
  refreshed_at timestamptz,
  FOREIGN KEY (org_id, user_id) REFERENCES app.org_members (org_id, user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX source_connections_person_idx ON app.source_connections (source_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX source_connections_org_idx ON app.source_connections (source_id) WHERE user_id IS NULL;

-- A sign-in under way: the state sent to the source's sign-in page, and the PKCE verifier to finish it.
CREATE TABLE app.oauth_pending (
  state text PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES app.organisations ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES app.sources ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app.users ON DELETE CASCADE,
  verifier_encrypted text NOT NULL,
  redirect_uri text NOT NULL,
  return_to text,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['source_connections', 'oauth_pending']
  LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I TO flow_ea_app USING (org_id = (SELECT app.current_org())) WITH CHECK (org_id = (SELECT app.current_org()))', t || '_tenant', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO flow_ea_app', t);
  END LOOP;
END $$;

-- Whose access read each piece of evidence (14.16, 14.24): the person who started the run, or the
-- organisation. Null for evidence read before sign-ins.
ALTER TABLE app.finding_evidence
  ADD COLUMN read_as text CHECK (read_as IN ('person', 'organisation', 'none')),
  ADD COLUMN read_by uuid REFERENCES app.users ON DELETE SET NULL;
