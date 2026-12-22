-- Keep explicit choices. Only untouched local defaults adopt automatic routing.
ALTER TABLE bots ADD COLUMN auto_model boolean NOT NULL DEFAULT false;
UPDATE bots b SET auto_model=true FROM conversations c
WHERE c.bot=b.id AND c.generation=0 AND b.auth='none' AND b.model='qwen-0.5b';
ALTER TABLE bots ALTER COLUMN auto_model SET DEFAULT true;
