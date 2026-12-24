-- "Remind me to…" is said back when it's due, without asking a model. What was
-- saved before keeps going to the bot. An older version ignores this.
ALTER TABLE routines ADD COLUMN IF NOT EXISTS reminder boolean NOT NULL DEFAULT false;
