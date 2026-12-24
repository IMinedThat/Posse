-- Say which chat changed, so an open window can wait for news instead of
-- asking for it several times a second. An older version ignores these.
CREATE FUNCTION announce_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('posse_chat', conversation) FROM runs WHERE id=NEW.run;
  RETURN NULL;
END $$;
CREATE FUNCTION announce_chat() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('posse_chat', NEW.id);
  RETURN NULL;
END $$;
CREATE FUNCTION announce_bot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('posse_chat', id) FROM conversations WHERE bot=NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER announce AFTER INSERT OR UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION announce_event();
CREATE TRIGGER announce AFTER UPDATE OF reset_seq,file_revision,generation ON conversations
  FOR EACH ROW EXECUTE FUNCTION announce_chat();
CREATE TRIGGER announce AFTER UPDATE OF identity_revision,effort_revision ON bots
  FOR EACH ROW EXECUTE FUNCTION announce_bot();
