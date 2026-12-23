-- Local account IDs only. The key and upstream IDs live in the encrypted store.
CREATE TABLE app_grants (
 conversation text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 account uuid NOT NULL,
 level text NOT NULL CHECK (level IN ('read','ask','full')),
 revision uuid NOT NULL,
 PRIMARY KEY (conversation,account)
);
