-- After a call the bot looks it over beside the chat, without taking a turn.
-- What is still owed waits here until then. Earlier calls are already done.
ALTER TABLE calls ADD COLUMN note text, ADD COLUMN reviewed boolean NOT NULL DEFAULT true;
