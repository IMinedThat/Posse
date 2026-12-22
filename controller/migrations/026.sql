CREATE TABLE client_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 conversation text NOT NULL REFERENCES conversations ON DELETE CASCADE,
 generation integer NOT NULL,
 label text NOT NULL,
 digest text UNIQUE NOT NULL,
 scopes text[] NOT NULL,
 expires timestamptz NOT NULL,
 used timestamptz
);
CREATE TABLE client_turns(
 grant_id uuid NOT NULL REFERENCES client_grants ON DELETE CASCADE,
 request_id uuid NOT NULL, run uuid UNIQUE REFERENCES runs ON DELETE SET NULL,
 PRIMARY KEY(grant_id,request_id)
);
CREATE FUNCTION drop_client_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM client_grants WHERE conversation=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER invalidate_client_access AFTER UPDATE OF lifecycle,generation ON conversations
 FOR EACH ROW WHEN(NEW.lifecycle<>'active' OR OLD.generation<>NEW.generation) EXECUTE FUNCTION drop_client_access();
