-- Preserve every existing preference, including Never.
ALTER TABLE bots ALTER COLUMN auto_handoff SET DEFAULT 10;
