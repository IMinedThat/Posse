-- Only the owner's original request and the chosen grant survive a restart.
-- Search arguments are collected at execution. A cancelled draft cannot run.
CREATE TABLE tool_reviews(
  conversation text PRIMARY KEY REFERENCES conversations ON DELETE CASCADE,
  id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK(length(source) BETWEEN 1 AND 4000),
  generation integer NOT NULL,
  identity_revision integer NOT NULL,
  login uuid, target uuid, revision uuid, CHECK ((target IS NULL) = (revision IS NULL)),
  expires timestamptz NOT NULL DEFAULT now()+interval '30 minutes'
);
