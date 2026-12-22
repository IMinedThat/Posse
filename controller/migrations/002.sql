INSERT INTO bots VALUES ('scout','AI Scout','hermes');
INSERT INTO conversations VALUES ('scout','scout',NULL);
ALTER TABLE conversations ADD COLUMN generation integer NOT NULL DEFAULT 0;
CREATE INDEX events_run_seq ON events(run,seq);
