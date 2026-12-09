-- A read-only model (15.19): where another system, such as LeanIX, is the model's authority, an
-- Administrator turns this on and nobody can change objects, relationships or domains by hand.
-- Diagrams stay editable. Imports, metamodel changes, promotion, purging the archive, deleting a
-- workspace and resetting turn writes back on for their own transaction (app.model_write).
ALTER TABLE app.organisations ADD COLUMN model_read_only boolean NOT NULL DEFAULT false;

-- Enforced here rather than in routes, as Live is (016_live.sql), so that a route added later cannot forget.
CREATE FUNCTION app.refuse_read_only_model_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item record;
BEGIN
  IF current_setting('app.model_write', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN item := OLD; ELSE item := NEW; END IF;
  IF EXISTS (SELECT 1 FROM app.organisations o WHERE o.id = item.org_id AND o.model_read_only) THEN
    RAISE EXCEPTION 'The model is read-only' USING ERRCODE = 'NF002';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER objects_read_only BEFORE INSERT OR UPDATE OR DELETE ON app.objects FOR EACH ROW EXECUTE FUNCTION app.refuse_read_only_model_write();
CREATE TRIGGER relationships_read_only BEFORE INSERT OR UPDATE OR DELETE ON app.relationships FOR EACH ROW EXECUTE FUNCTION app.refuse_read_only_model_write();
CREATE TRIGGER domains_read_only BEFORE INSERT OR UPDATE OR DELETE ON app.domains FOR EACH ROW EXECUTE FUNCTION app.refuse_read_only_model_write();
