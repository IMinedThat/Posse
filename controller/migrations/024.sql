ALTER TABLE routines ADD COLUMN calendar_digest text UNIQUE;
ALTER TABLE deliveries ADD COLUMN late boolean NOT NULL DEFAULT false;

-- Preserve the requested wall clock for the following recurrence. If it
-- falls in a gap, advance only that occurrence to the first real minute.
CREATE FUNCTION routine_instant(dt timestamp,tz text)
RETURNS timestamptz LANGUAGE sql STABLE STRICT AS $$
 SELECT CASE WHEN ((dt AT TIME ZONE tz) AT TIME ZONE tz)=dt THEN dt AT TIME ZONE tz
 ELSE (SELECT candidate AT TIME ZONE tz FROM generate_series(dt+interval '1 minute',dt+interval '1 day',interval '1 minute') m(candidate)
 WHERE ((candidate AT TIME ZONE tz) AT TIME ZONE tz)=candidate ORDER BY candidate LIMIT 1) END
$$;

CREATE OR REPLACE FUNCTION next_routine_wall(first_day timestamp, tz text, weekdays smallint[], excluded text[], after_instant timestamptz)
RETURNS timestamp LANGUAGE sql STABLE AS $$
 SELECT dt FROM generate_series(first_day,first_day+interval '245 days',interval '1 day') dates(dt)
 WHERE (weekdays IS NULL OR extract(dow FROM dt)::int=ANY(weekdays))
 AND NOT (to_char(dt,'YYYY-MM-DD')=ANY(excluded))
 AND routine_instant(dt,tz)>after_instant
 ORDER BY dt LIMIT 1
$$;
