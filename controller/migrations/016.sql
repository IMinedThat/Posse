ALTER TABLE integrations DROP CONSTRAINT integrations_engine_check, DROP CONSTRAINT integrations_provider_check;
ALTER TABLE integrations ADD CHECK(engine IN ('codex','hermes','claude','gemini','opencode')),
 ADD CHECK(provider IN ('clock','docs','learn','grafana','custom')),
 ADD CHECK(provider <> 'grafana' OR engine IN ('codex','hermes'));
