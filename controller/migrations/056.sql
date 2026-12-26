-- Emails a bot wrote. Each waits on its card until the person sends or discards
-- it, also after its reply and after a restart. An older version ignores these.
CREATE TABLE IF NOT EXISTS drafts (
 id uuid PRIMARY KEY,
 run uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
 step integer NOT NULL,
 account uuid NOT NULL,
 action text NOT NULL,
 args jsonb NOT NULL,
 state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','sending','sent','discarded','replaced','unsure')),
 created timestamptz NOT NULL DEFAULT now(),
 changed timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS drafts_run ON drafts(run);
