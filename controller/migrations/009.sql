CREATE TABLE integrations(
 id uuid PRIMARY KEY,
 conversation text NOT NULL REFERENCES conversations,
 generation integer NOT NULL,
 engine text NOT NULL CHECK(engine IN ('codex','hermes')),
 provider text NOT NULL CHECK(provider IN ('clock','docs','grafana','custom')),
 url text NOT NULL,
 tool text NOT NULL,
 pin text NOT NULL,
 revision uuid NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 schema_hash text,
 checked timestamptz,
 issue text,
 UNIQUE(conversation,provider,url,tool)
);
