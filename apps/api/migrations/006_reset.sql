-- An Administrator can reset an organisation to empty (15.5). The app role cannot change the change
-- log or the event outbox, which is what makes them trustworthy, and copies of deleted content sit in
-- both. So this one function can empty them, only for the organisation the transaction belongs to.
ALTER TABLE app.change_log DROP CONSTRAINT change_log_action_check;
ALTER TABLE app.change_log ADD CONSTRAINT change_log_action_check CHECK (action IN ('created', 'updated', 'deleted', 'archived', 'restored', 'reset'));

CREATE FUNCTION app.purge_history(org uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF org IS DISTINCT FROM app.current_org() THEN
    RAISE EXCEPTION 'Only the current organisation''s history can be purged';
  END IF;
  DELETE FROM app.change_log WHERE org_id = org;
  DELETE FROM app.events WHERE org_id = org;
END $$;
REVOKE ALL ON FUNCTION app.purge_history(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_history(uuid) TO flow_ea_app;
