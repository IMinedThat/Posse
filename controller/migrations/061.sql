-- Bots that pass work to each other. An older version of Posse ignores this.
-- How many tasks a day a bot may give to others by its own choice. 0 is off.
ALTER TABLE bots ADD COLUMN IF NOT EXISTS auto_handoff smallint NOT NULL DEFAULT 0
 CHECK (auto_handoff BETWEEN 0 AND 10);
-- The message it came from, whether the bot chose who does it, and whether the
-- person stopped that message, so nobody waits for the result anymore.
ALTER TABLE handoffs ADD COLUMN IF NOT EXISTS origin uuid REFERENCES runs ON DELETE CASCADE,
 ADD COLUMN IF NOT EXISTS auto boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS dropped boolean NOT NULL DEFAULT false;
-- One message gives one bot one task, also when something is tried twice.
CREATE UNIQUE INDEX IF NOT EXISTS one_handoff ON handoffs(origin,target);
CREATE INDEX IF NOT EXISTS handoff_source ON handoffs(source,created DESC);
-- What two bots said to each other in between: a question and its answer. The
-- task and the result are the run itself, so they are not kept twice.
CREATE TABLE IF NOT EXISTS bot_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seq bigint GENERATED ALWAYS AS IDENTITY,
 run uuid NOT NULL REFERENCES runs ON DELETE CASCADE,
 sender text NOT NULL,
 question boolean NOT NULL,
 body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
 created timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS bot_message_run ON bot_messages(run,seq);
