CREATE TABLE team_plans (
 id uuid PRIMARY KEY,
 source text NOT NULL REFERENCES conversations,
 goal text NOT NULL,
 members text[] NOT NULL,
 steps jsonb NOT NULL,
 state text NOT NULL CHECK(state IN ('active','paused','done','stopped')),
 created timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_team_plan ON team_plans(source) WHERE state IN ('active','paused');
CREATE INDEX team_history ON team_plans(source,created DESC);
-- Keep the readable label on past attempts after a retry or a sibling chat clear.
ALTER TABLE runs ADD COLUMN team_task text;
