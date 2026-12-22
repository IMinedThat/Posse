ALTER TABLE bots ADD COLUMN model text NOT NULL DEFAULT 'qwen-0.5b' CHECK (model IN ('qwen-0.5b','qwen-1.5b'));
ALTER TABLE runs ADD COLUMN model text;
UPDATE runs SET model='qwen-0.5b' WHERE engine IS NOT NULL;
