-- Explicit message-only routes, with separate credentials per provider.
ALTER TABLE bots DROP CONSTRAINT bots_auth_check;
ALTER TABLE bots ADD CONSTRAINT bots_auth_check CHECK(auth IN
 ('none','api-key','anthropic','chatgpt','gemini','claude','grok','openrouter','zen','ollama','compatible'));
