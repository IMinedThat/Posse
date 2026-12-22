ALTER TABLE routines ADD COLUMN team_binding jsonb;
ALTER TABLE routine_checks DROP CONSTRAINT routine_checks_outcome_check;
ALTER TABLE routine_checks ADD CHECK(outcome IN ('unchanged','model unavailable','account changed','waiting for previous reply','team changed','team limit reached'));
