CREATE TABLE routines(
 id uuid PRIMARY KEY, conversation text NOT NULL REFERENCES conversations,
 name text NOT NULL, prompt text NOT NULL, zone text NOT NULL, wall timestamp NOT NULL,
 daily boolean NOT NULL, enabled boolean NOT NULL, due timestamptz NOT NULL,
 revision uuid NOT NULL DEFAULT gen_random_uuid()
);
CREATE INDEX next_routine ON routines(due) WHERE enabled;
CREATE TABLE deliveries(
 routine uuid NOT NULL, due timestamptz NOT NULL, name text NOT NULL,
 run uuid UNIQUE NOT NULL REFERENCES runs ON DELETE CASCADE,
 seen boolean NOT NULL DEFAULT false, PRIMARY KEY(routine,due)
);
CREATE TABLE devices(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation text NOT NULL REFERENCES conversations,
 digest text UNIQUE NOT NULL, paired boolean NOT NULL DEFAULT false,
 expires timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
