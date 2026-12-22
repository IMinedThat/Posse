CREATE TABLE IF NOT EXISTS bots(id text PRIMARY KEY, name text NOT NULL,engine text NOT NULL);
INSERT INTO bots VALUES ('chief','Chief of Staff','codex') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS conversations(id text PRIMARY KEY,bot text REFERENCES bots,handle text);
INSERT INTO conversations VALUES ('main','chief',NULL) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS runs(id uuid PRIMARY KEY, conversation text REFERENCES conversations DEFAULT 'main', prompt text NOT NULL, status text NOT NULL, created timestamptz DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS one_turn ON runs(conversation) WHERE status IN ('queued','running','review');
CREATE TABLE IF NOT EXISTS events(seq serial PRIMARY KEY,run uuid REFERENCES runs ON DELETE CASCADE,kind text NOT NULL,value text NOT NULL);
CREATE TABLE IF NOT EXISTS notes(run uuid PRIMARY KEY REFERENCES runs ON DELETE CASCADE,body text NOT NULL);
