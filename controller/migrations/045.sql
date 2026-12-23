-- A bot can answer through the person's own Claude Code and Claude plan.
ALTER TABLE bots DROP CONSTRAINT bots_auth_check;
ALTER TABLE bots ADD CONSTRAINT bots_auth_check CHECK(auth IN ('none','api-key','anthropic','chatgpt','gemini','claude'));
