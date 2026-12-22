CREATE TABLE rooms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
 members jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX room_names ON rooms(lower(name));
CREATE TABLE rounds (
 id uuid PRIMARY KEY, room uuid NOT NULL REFERENCES rooms ON DELETE CASCADE,
 question text NOT NULL, summary boolean NOT NULL, created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX room_history ON rounds(room, created DESC);
ALTER TABLE runs ADD COLUMN round_id uuid REFERENCES rounds ON DELETE CASCADE,
 ADD COLUMN speaker text, ADD CONSTRAINT room_privacy CHECK(round_id IS NULL OR (restricted AND auth='none' AND speaker IS NOT NULL));
CREATE INDEX round_answers ON runs(round_id) WHERE round_id IS NOT NULL;
