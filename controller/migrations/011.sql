CREATE TABLE sources (
 conversation text REFERENCES conversations, kind text CHECK(kind IN ('mail','webhook')),
 revision uuid NOT NULL DEFAULT gen_random_uuid(), address text UNIQUE, sender text,
 PRIMARY KEY(conversation,kind)
);
CREATE TABLE inbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation text NOT NULL REFERENCES conversations,
 kind text NOT NULL, external_id text NOT NULL, body text NOT NULL, received timestamptz NOT NULL DEFAULT now(),
 decision text NOT NULL DEFAULT 'pending', UNIQUE(conversation,kind,external_id)
);
CREATE TABLE handoffs (
 id uuid PRIMARY KEY, source text NOT NULL REFERENCES conversations,
 target text NOT NULL REFERENCES conversations, child uuid REFERENCES runs ON DELETE CASCADE,
 result uuid REFERENCES runs ON DELETE CASCADE, created timestamptz NOT NULL DEFAULT now(),
 CHECK(source<>target)
);
CREATE TABLE delegation_usage (
 source text REFERENCES conversations, day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
 used integer NOT NULL CHECK(used BETWEEN 1 AND 10), PRIMARY KEY(source,day)
);
ALTER TABLE runs ADD COLUMN restricted boolean NOT NULL DEFAULT false;
