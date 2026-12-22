ALTER TABLE routines ADD COLUMN minutes integer CHECK (minutes IS NULL OR (minutes BETWEEN 1 AND 10080 AND daily AND days IS NULL)),
 ADD COLUMN until_day date CHECK (until_day >= wall::date);
ALTER TABLE routine_checks DROP CONSTRAINT routine_checks_outcome_check;
ALTER TABLE routine_checks ADD CHECK(outcome IN ('unchanged','model unavailable','account changed','waiting for previous reply','team changed','team limit reached','expired','skipped'));

-- Cadences advance on the local wall clock. Jump over downtime without
-- enumerating missed occurrences. A repeated local minute is used once.
CREATE FUNCTION following_wall(previous_wall timestamp,tz text,weekdays smallint[],excluded text[],cadence int,until_day date,after_instant timestamptz)
RETURNS timestamp LANGUAGE plpgsql STABLE AS $$
DECLARE
 local_now timestamp := after_instant AT TIME ZONE tz;
 candidate timestamp;
 step interval := make_interval(mins=>cadence);
 lower_bound timestamp := local_now;
BEGIN
 IF cadence IS NULL THEN
   candidate:=next_routine_wall(greatest(previous_wall+interval '1 day',local_now::date+previous_wall::time),tz,weekdays,excluded,after_instant);
   IF candidate::date>until_day THEN RETURN NULL; END IF;
   RETURN candidate;
 END IF;
 -- At most 32 excluded dates and two clock transitions within a week.
 FOR n IN 1..36 LOOP
   candidate:=previous_wall+greatest(1,ceil(extract(epoch FROM lower_bound-previous_wall)/(60*cadence)))::int*step;
   IF candidate::date>until_day THEN RETURN NULL; END IF;
   IF to_char(candidate,'YYYY-MM-DD')=ANY(excluded) THEN
     lower_bound:=candidate::date+interval '1 day';
   ELSIF routine_instant(candidate,tz)>after_instant THEN
     RETURN candidate;
   ELSE
     lower_bound:=candidate+step;
   END IF;
 END LOOP;
 RAISE EXCEPTION 'No valid recurrence';
END $$;

ALTER TABLE schedule_receipts ADD COLUMN generation integer, ADD COLUMN target_revision uuid;
CREATE INDEX schedule_recent ON schedule_receipts(conversation,confirmed DESC);
