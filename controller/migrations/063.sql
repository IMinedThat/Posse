-- Preserve existing automatic choices. -1 is unlimited and 0 is Never.
ALTER TABLE bots DROP CONSTRAINT bots_auto_handoff_check,
 ALTER COLUMN auto_handoff SET DEFAULT -1,
 ADD CONSTRAINT bots_auto_handoff_check CHECK (auto_handoff BETWEEN -1 AND 10),
 ADD COLUMN delegation_limit integer CHECK (delegation_limit > 0);
ALTER TABLE delegation_usage DROP CONSTRAINT delegation_usage_used_check,
 ADD CONSTRAINT delegation_usage_used_check CHECK (used > 0);
