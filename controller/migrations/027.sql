ALTER TABLE roster_settings ADD COLUMN folders text[] NOT NULL DEFAULT '{}';
UPDATE roster_settings SET folders=ARRAY(SELECT DISTINCT category FROM bots ORDER BY category);
CREATE FUNCTION register_folder() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE roster_settings SET folders=array_append(folders,NEW.category)
 WHERE NOT NEW.category=ANY(folders);
 RETURN NEW;
END $$;
CREATE TRIGGER register_bot_folder AFTER INSERT OR UPDATE OF category ON bots
 FOR EACH ROW EXECUTE FUNCTION register_folder();
