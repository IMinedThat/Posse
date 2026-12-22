ALTER TABLE bots ADD COLUMN economy boolean NOT NULL DEFAULT false;
ALTER TABLE runs ADD COLUMN suggestion_hidden boolean NOT NULL DEFAULT false;
ALTER TABLE devices ADD COLUMN file_approval boolean NOT NULL DEFAULT false,
  ADD COLUMN push_token text, ADD COLUMN push_cursor text;
CREATE UNIQUE INDEX one_push_destination ON devices(push_token) WHERE push_token IS NOT NULL;
