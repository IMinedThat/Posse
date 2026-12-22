ALTER TABLE bots DROP CONSTRAINT supported_engine;
ALTER TABLE bots ADD CONSTRAINT supported_engine CHECK(engine IN ('codex','hermes','claude','gemini','opencode')),
 ADD COLUMN category text NOT NULL DEFAULT 'My bots',
 ADD COLUMN memory text NOT NULL DEFAULT '',
 ADD COLUMN auth text NOT NULL DEFAULT 'none' CHECK(auth IN ('none','api-key','chatgpt')),
 ADD COLUMN remote_model text,
 ADD COLUMN input_rate numeric,
 ADD COLUMN output_rate numeric;
ALTER TABLE conversations ADD COLUMN position integer GENERATED ALWAYS AS IDENTITY;
ALTER TABLE runs ADD COLUMN auth text NOT NULL DEFAULT 'none',
 ADD COLUMN input_tokens integer, ADD COLUMN output_tokens integer, ADD COLUMN cached_tokens integer,
 ADD COLUMN estimated_usd numeric;
CREATE INDEX usage_by_bot ON runs(conversation,created);
