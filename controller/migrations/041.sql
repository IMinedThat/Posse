-- Existing workspaces already know their bots. A new one turns this off.
ALTER TABLE roster_settings ADD COLUMN welcomed boolean NOT NULL DEFAULT true;
CREATE FUNCTION first_message() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE roster_settings SET welcomed=true WHERE NOT welcomed;
 RETURN NULL;
END $$;
CREATE TRIGGER first_message AFTER INSERT ON runs FOR EACH STATEMENT EXECUTE FUNCTION first_message();
