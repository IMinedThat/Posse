-- Existing grants were approved for specific bots. Only new, explicit
-- workspace installations can supply defaults when a bot is created.
ALTER TABLE integrations ADD COLUMN workspace_default boolean NOT NULL DEFAULT false;
