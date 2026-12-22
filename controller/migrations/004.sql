-- Profile changes invalidate native sessions. Only a clear invalidates chat history.
ALTER TABLE conversations ADD COLUMN reset_seq integer NOT NULL DEFAULT 0;
ALTER TABLE bots ADD CONSTRAINT supported_engine CHECK (engine IN ('codex','hermes'));
ALTER TABLE runs ADD COLUMN engine text;
UPDATE runs SET engine=b.engine FROM conversations c JOIN bots b ON c.bot=b.id
WHERE runs.conversation=c.id AND left(prompt,6)<>'/save ';
