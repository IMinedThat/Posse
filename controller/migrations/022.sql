ALTER TABLE bots ADD COLUMN color text CHECK (color ~ '^#[0-9a-fA-F]{6}$');
ALTER TABLE conversations ADD COLUMN placement bigint,
 ADD COLUMN lifecycle text NOT NULL DEFAULT 'active' CHECK(lifecycle IN ('active','paused','archived','deleted')),
 ADD COLUMN private_display text UNIQUE CHECK(private_display=id);
UPDATE conversations SET placement=CASE id WHEN 'main' THEN -2 WHEN 'scout' THEN -1 ELSE position END,
 private_display=id;
CREATE TABLE roster_settings(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 revision integer NOT NULL DEFAULT 0, featured text REFERENCES conversations ON DELETE SET NULL);
INSERT INTO roster_settings(featured) SELECT (SELECT id FROM conversations WHERE id='main');
CREATE FUNCTION roster_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE roster_settings SET revision=revision+1;
 RETURN NULL;
END $$;
CREATE TRIGGER roster_changes AFTER INSERT OR DELETE OR UPDATE OF lifecycle,placement ON conversations
 FOR EACH STATEMENT EXECUTE FUNCTION roster_changed();
CREATE TRIGGER category_changes AFTER UPDATE OF category ON bots FOR EACH STATEMENT EXECUTE FUNCTION roster_changed();
CREATE FUNCTION require_active_bot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM conversations WHERE id=NEW.conversation AND lifecycle='active' FOR SHARE)
 THEN RAISE EXCEPTION 'Inactive bot' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER active_run BEFORE INSERT ON runs FOR EACH ROW EXECUTE FUNCTION require_active_bot();
CREATE TRIGGER active_schedule BEFORE INSERT OR UPDATE ON routines FOR EACH ROW WHEN(NEW.enabled) EXECUTE FUNCTION require_active_bot();
ALTER TABLE routines ADD COLUMN days smallint[] CHECK (days <@ ARRAY[0,1,2,3,4,5,6]::smallint[] AND cardinality(days)>0);
CREATE TABLE skill_versions(
 conversation text REFERENCES conversations ON DELETE CASCADE,
 id uuid NOT NULL, version integer NOT NULL, name text NOT NULL, steps text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(conversation,id,version));
CREATE TABLE followups(
 id uuid PRIMARY KEY, conversation text REFERENCES conversations ON DELETE CASCADE,
 generation integer NOT NULL, revision integer NOT NULL, prompt text NOT NULL CHECK(length(prompt) BETWEEN 1 AND 4000),
 created timestamptz NOT NULL DEFAULT clock_timestamp(), blocked boolean NOT NULL DEFAULT false
);
CREATE INDEX followups_order ON followups(conversation,created);
CREATE TABLE side_threads (
 id uuid PRIMARY KEY, conversation text NOT NULL REFERENCES conversations ON DELETE CASCADE,
 anchor uuid REFERENCES runs ON DELETE CASCADE, name text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 UNIQUE(conversation,id)
);
ALTER TABLE runs ADD COLUMN side_id uuid, ADD FOREIGN KEY(conversation,side_id) REFERENCES side_threads(conversation,id) ON DELETE CASCADE;
CREATE INDEX side_history ON runs(side_id,created) WHERE side_id IS NOT NULL;
ALTER TABLE roster_settings ADD COLUMN last_move jsonb;
CREATE TRIGGER active_device BEFORE INSERT OR UPDATE ON devices FOR EACH ROW EXECUTE FUNCTION require_active_bot();
CREATE TRIGGER active_source BEFORE INSERT OR UPDATE ON sources FOR EACH ROW EXECUTE FUNCTION require_active_bot();
ALTER TABLE retired_bots ALTER COLUMN id TYPE text USING id::text,
 ADD CONSTRAINT safe_retirement CHECK(id IN ('main','scout') OR id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$');
CREATE TABLE uploads (
 id uuid PRIMARY KEY,conversation text NOT NULL REFERENCES conversations ON DELETE CASCADE,
 name text NOT NULL,original bytea NOT NULL,created timestamptz NOT NULL DEFAULT now(),
 turn uuid REFERENCES runs ON DELETE CASCADE
);
CREATE INDEX uploads_owner ON uploads(conversation,created DESC);
ALTER TABLE bots ADD COLUMN role_label text NOT NULL DEFAULT '' CHECK (length(role_label)<=120);
CREATE TABLE schedule_drafts(
 conversation text PRIMARY KEY REFERENCES conversations ON DELETE CASCADE,
 id uuid UNIQUE NOT NULL, proposal jsonb NOT NULL,
 generation integer NOT NULL, revision integer NOT NULL,
 expires timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE TABLE schedule_receipts(
 id uuid PRIMARY KEY, conversation text REFERENCES conversations ON DELETE CASCADE,
 confirmed timestamptz NOT NULL DEFAULT now()
);
