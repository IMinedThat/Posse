-- How long a bot's model thinks before it answers. Empty is the model's own
-- choice. It has its own place in the stream, because it can change while a
-- reply runs and counts from the next one. Its type has to match the
-- other revisions, or every place in the stream turns into text.
-- "cyber" is OpenAI's Trusted Access for Cyber level, for accounts that have it.
ALTER TABLE bots ADD COLUMN effort text CHECK (effort ~ '^[a-z]{2,12}$'),
 ADD COLUMN cyber text CHECK (cyber ~ '^[a-z_]{2,24}$'),
 ADD COLUMN effort_revision integer NOT NULL DEFAULT 0;
