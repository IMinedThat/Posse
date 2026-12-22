ALTER TABLE bots ADD COLUMN auto_team boolean NOT NULL DEFAULT false;
ALTER TABLE bots DROP CONSTRAINT bots_auth_check;
ALTER TABLE bots ADD CONSTRAINT bots_auth_check CHECK(auth IN ('none','api-key','anthropic','chatgpt','gemini'));
CREATE TABLE knowledge (
 id uuid PRIMARY KEY, owner text NOT NULL REFERENCES conversations,
 recipients text[] NOT NULL, note text NOT NULL CHECK(length(note) BETWEEN 1 AND 500),
 created timestamptz NOT NULL DEFAULT now(), UNIQUE(owner,note)
);
