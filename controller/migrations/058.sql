-- /events advances past everything up to the last number it saw. Hand out
-- numbers in commit order within a chat. Other chats can still write while
-- this one is saving. A rollback releases the lock and leaves a harmless gap.
CREATE FUNCTION chat_number(chat text) RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(43725111, hashtext(chat));
  RETURN nextval('events_seq_seq');
END $$;

-- A serial default would allocate the number before the lock. Keep the
-- existing sequence (also used by revisions) and all existing event IDs.
ALTER TABLE events ALTER COLUMN seq DROP DEFAULT;
CREATE FUNCTION number_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.seq := chat_number((SELECT conversation FROM runs WHERE id=NEW.run));
  RETURN NEW;
END $$;
CREATE TRIGGER number_event BEFORE INSERT ON events
  FOR EACH ROW EXECUTE FUNCTION number_event();

-- Revisions share the same cursor. Old writers supply provisional numbers
-- themselves, so replace changed revisions under the same lock.
CREATE FUNCTION number_chat_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reset_seq IS DISTINCT FROM OLD.reset_seq THEN
    NEW.reset_seq := chat_number(NEW.id);
  END IF;
  IF NEW.file_revision IS DISTINCT FROM OLD.file_revision THEN
    NEW.file_revision := chat_number(NEW.id);
  END IF;
  IF NEW.generation IS DISTINCT FROM OLD.generation THEN
    NEW.generation := chat_number(NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER number_chat_revision BEFORE UPDATE OF reset_seq,file_revision,generation ON conversations
  FOR EACH ROW EXECUTE FUNCTION number_chat_revision();

CREATE FUNCTION number_bot_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE chat text;
BEGIN
  SELECT id INTO chat FROM conversations WHERE bot=NEW.id;
  IF NEW.identity_revision IS DISTINCT FROM OLD.identity_revision THEN
    NEW.identity_revision := chat_number(chat);
  END IF;
  IF NEW.effort_revision IS DISTINCT FROM OLD.effort_revision THEN
    NEW.effort_revision := chat_number(chat);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER number_bot_revision BEFORE UPDATE OF identity_revision,effort_revision ON bots
  FOR EACH ROW EXECUTE FUNCTION number_bot_revision();
