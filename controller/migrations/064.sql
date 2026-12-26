-- When a bot has to ask, beyond the access it has to an app. Without a row nothing
-- changes. No rule gives access to anything. An older version of Posse ignores this.
CREATE TABLE permission_modes (
 conversation text PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
 mode text NOT NULL CHECK (mode IN ('changes','everything'))
);
CREATE TABLE permission_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 conversation text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 -- The connected account it is about. None for something on this computer.
 account uuid,
 -- One action, * for a whole account, or one of the parts of this computer.
 subject text NOT NULL,
 effect text NOT NULL CHECK (effect IN ('ask','never','block')),
 -- “Never ask” is tied to one exact list or folder.
 box text,
 value text,
 expires timestamptz,
 created timestamptz NOT NULL DEFAULT now(),
 CHECK ((box IS NULL) = (value IS NULL)),
 -- Never for a whole account or for this computer.
 CHECK (effect<>'never' OR (account IS NOT NULL AND subject<>'*' AND box IS NOT NULL AND length(value)>0 AND expires IS NOT NULL)),
 CHECK (effect='never' OR (box IS NULL AND expires IS NULL)),
 UNIQUE NULLS NOT DISTINCT (conversation,account,subject,box,value)
);
-- What was asked, allowed and changed. Never what a change said or who it went to.
CREATE TABLE permission_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 conversation text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 at timestamptz NOT NULL DEFAULT now(),
 result text NOT NULL CHECK (result IN ('allowed','unasked','declined','late','over','blocked','setting')),
 service text NOT NULL DEFAULT '',
 title text NOT NULL
);
CREATE INDEX permission_log_recent ON permission_log(conversation,id DESC);
-- “Never ask” ends with the access it was made for, however that ends. It can't
-- come back by itself when the bot gets access again.
CREATE FUNCTION end_exceptions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM permission_rules WHERE conversation=OLD.conversation AND account=OLD.account AND effect='never';
 RETURN OLD;
END $$;
CREATE TRIGGER access_ended AFTER DELETE OR UPDATE ON app_grants FOR EACH ROW EXECUTE FUNCTION end_exceptions();
