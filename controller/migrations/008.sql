ALTER TABLE bots
  ADD COLUMN instructions text NOT NULL DEFAULT '',
  ADD COLUMN avatar integer NOT NULL DEFAULT 0 CHECK (avatar IN (0,1,2,6,7,8,9)),
  ADD COLUMN identity_revision integer NOT NULL DEFAULT nextval('events_seq_seq');
UPDATE bots SET avatar=6 WHERE id='scout';
CREATE UNIQUE INDEX bot_names ON bots(lower(name));
ALTER TABLE runs ADD COLUMN identity_revision integer;
UPDATE runs SET identity_revision=b.identity_revision FROM conversations c JOIN bots b ON c.bot=b.id WHERE runs.conversation=c.id;
