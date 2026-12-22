ALTER TABLE uploads ADD COLUMN searchable text NOT NULL DEFAULT '';
CREATE INDEX uploads_turn ON uploads(turn);
ALTER TABLE roster_settings ADD COLUMN workspace_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE side_threads ADD COLUMN context_ids uuid[] NOT NULL DEFAULT '{}';
UPDATE side_threads SET context_ids=ARRAY[anchor] WHERE anchor IS NOT NULL;
