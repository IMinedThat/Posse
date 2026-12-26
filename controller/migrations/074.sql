-- What was asked for on a call and is done by the bot in its own chat: an email,
-- any other task, or going over the call once it has ended. Without it the work
-- stays beside the call as before.
ALTER TABLE call_jobs ADD COLUMN handoff text;
-- The question on screen that the call has mentioned already.
ALTER TABLE call_jobs ADD COLUMN asked text;
