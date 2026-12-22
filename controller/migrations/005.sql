ALTER TABLE conversations ADD COLUMN files_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN file_revision integer NOT NULL DEFAULT nextval('events_seq_seq');
CREATE TABLE file_requests (
  run uuid PRIMARY KEY REFERENCES runs ON DELETE CASCADE,
  source uuid NOT NULL REFERENCES runs ON DELETE CASCADE,
  revision integer NOT NULL,
  ticket integer UNIQUE NOT NULL,
  body text NOT NULL
);
CREATE TABLE retired_files (
  conversation text NOT NULL REFERENCES conversations,
  folder integer NOT NULL,
  ticket integer PRIMARY KEY,
  size_bytes integer NOT NULL,
  digest bytea NOT NULL
);
DROP INDEX one_turn;
CREATE UNIQUE INDEX one_turn ON runs(conversation) WHERE status IN ('queued','running','review','writing');
