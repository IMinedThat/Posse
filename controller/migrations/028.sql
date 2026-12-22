ALTER TABLE bots ADD COLUMN profile_history jsonb NOT NULL DEFAULT '[]';
CREATE FUNCTION save_bot_profile() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (OLD.name,OLD.avatar,OLD.color,OLD.instructions,OLD.role_label)
   IS DISTINCT FROM (NEW.name,NEW.avatar,NEW.color,NEW.instructions,NEW.role_label) THEN
   NEW.profile_history=jsonb_build_array(jsonb_build_object(
    'name',OLD.name,'avatar',OLD.avatar,'color',OLD.color,'instructions',OLD.instructions,
    'role_label',OLD.role_label,'saved',now())) || (OLD.profile_history - 9);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER save_bot_profile BEFORE UPDATE OF name,avatar,color,instructions,role_label ON bots
 FOR EACH ROW EXECUTE FUNCTION save_bot_profile();
