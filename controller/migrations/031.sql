ALTER TABLE integrations DROP CONSTRAINT integrations_conversation_provider_url_tool_key,
 ADD COLUMN account_alias text NOT NULL DEFAULT '' CHECK(length(account_alias)<=40),
 ADD UNIQUE(conversation,provider,url,tool,account_alias);
