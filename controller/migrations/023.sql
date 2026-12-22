ALTER TABLE routines ADD COLUMN exceptions text[] NOT NULL DEFAULT '{}'
 CHECK (cardinality(exceptions)<=32);

-- At most 32 excluded weekly occurrences plus one spring-forward gap.
-- PostgreSQL resolves ambiguous wall times to the later standard-time instant.
CREATE FUNCTION next_routine_wall(first_day timestamp, tz text, weekdays smallint[], excluded text[], after_instant timestamptz)
RETURNS timestamp LANGUAGE sql STABLE AS $$
 SELECT dt FROM generate_series(first_day,first_day+interval '245 days',interval '1 day') dates(dt)
 WHERE (weekdays IS NULL OR extract(dow FROM dt)::int=ANY(weekdays))
 AND NOT (to_char(dt,'YYYY-MM-DD')=ANY(excluded))
 AND ((dt AT TIME ZONE tz) AT TIME ZONE tz)=dt
 AND (dt AT TIME ZONE tz)>after_instant
 ORDER BY dt LIMIT 1
$$;
