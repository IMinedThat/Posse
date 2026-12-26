-- Routines that start when something arrives in the bot's Inbox. An older
-- version of Posse ignores all of this: without a fallback such a routine is
-- due at "infinity", so it never runs one by the clock.
ALTER TABLE routines ADD COLUMN on_event text CHECK (on_event IN ('mail','webhook')),
 -- Words that have to be there, and words that must not. Checked by Posse.
 ADD COLUMN condition jsonb,
 -- The Inbox source it was set up for, so a new sender never starts it.
 ADD COLUMN event_binding text,
 -- Runs by the clock when nothing arrived since the last time.
 ADD COLUMN fallback boolean NOT NULL DEFAULT false,
 ADD COLUMN fallback_prompt text CHECK (length(fallback_prompt) BETWEEN 1 AND 4000),
 ADD COLUMN matched boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT event_routine CHECK (CASE WHEN on_event IS NULL
  THEN NOT fallback AND condition IS NULL AND fallback_prompt IS NULL
  ELSE event_binding IS NOT NULL AND team_binding IS NULL AND mail_binding IS NULL
   AND NOT changes_only AND until_day IS NULL AND NOT reminder AND fallback=daily END);
-- One row for each routine and message, so one message starts one run. There is
-- no key to routines: a delivery holds the chat, and the scheduler the routine.
CREATE TABLE routine_events (
 routine uuid NOT NULL,
 item uuid NOT NULL REFERENCES inbox ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','done','skipped')),
 reason text,
 run uuid REFERENCES runs ON DELETE SET NULL,
 settled timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (routine,item)
);
CREATE INDEX routine_event_waiting ON routine_events(routine) WHERE state='pending';
CREATE INDEX routine_event_run ON routine_events(run);
CREATE FUNCTION queue_routine_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO routine_events(routine,item)
 SELECT id,NEW.id FROM routines WHERE conversation=NEW.conversation AND on_event=NEW.kind AND enabled
 ON CONFLICT DO NOTHING;
 RETURN NULL;
END $$;
CREATE TRIGGER queue_routine_event AFTER INSERT ON inbox
 FOR EACH ROW EXECUTE FUNCTION queue_routine_event();
-- What waited for a routine doesn't run later than the person expects.
CREATE FUNCTION settle_routine_events() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  DELETE FROM routine_events WHERE routine=OLD.id;
 ELSIF NOT NEW.enabled OR NEW.condition IS DISTINCT FROM OLD.condition OR NEW.prompt IS DISTINCT FROM OLD.prompt THEN
  UPDATE routine_events SET state='skipped',settled=now(),
   reason=CASE WHEN NEW.enabled THEN 'routine changed' ELSE 'paused' END
  WHERE routine=NEW.id AND state='pending';
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER settle_routine_events AFTER DELETE OR UPDATE OF enabled,condition,prompt ON routines
 FOR EACH ROW EXECUTE FUNCTION settle_routine_events();
ALTER TABLE routine_checks DROP CONSTRAINT routine_checks_outcome_check;
ALTER TABLE routine_checks ADD CONSTRAINT routine_checks_outcome_check CHECK(outcome IN ('unchanged','model unavailable','account changed','waiting for previous reply','team changed','team limit reached','expired','skipped','already ran'));
ALTER TABLE deliveries ADD COLUMN trigger_kind text;
-- Keep incoming text out of chat search, task previews and retries. Only
-- the restricted worker claim reads it. Drop the copy when work ends.
ALTER TABLE runs ADD COLUMN routine_input text CHECK (routine_input IS NULL OR restricted);
CREATE FUNCTION clear_routine_input() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.routine_input:=NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER clear_routine_input BEFORE UPDATE OF status ON runs
 FOR EACH ROW WHEN (OLD.routine_input IS NOT NULL AND NEW.status NOT IN ('queued','running'))
 EXECUTE FUNCTION clear_routine_input();
