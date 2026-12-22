ALTER TABLE bots DROP CONSTRAINT bots_auth_check;
ALTER TABLE bots ADD CONSTRAINT bots_auth_check CHECK(auth IN ('none','api-key','anthropic','chatgpt'));
ALTER TABLE runs ADD COLUMN tool_request jsonb;
