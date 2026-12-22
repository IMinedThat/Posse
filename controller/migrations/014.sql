-- Keep task metadata on its run so existing history deletion also erases it.
ALTER TABLE runs ADD COLUMN pinned boolean NOT NULL DEFAULT false,
 ADD COLUMN seen_status text, ADD COLUMN changed timestamptz;
UPDATE runs SET seen_status=status,changed=created;
ALTER TABLE runs ALTER COLUMN changed SET DEFAULT clock_timestamp(), ALTER COLUMN changed SET NOT NULL;
CREATE FUNCTION task_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.changed := clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER task_update BEFORE UPDATE OF status ON runs
 FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION task_changed();
CREATE INDEX task_history ON runs(changed DESC,id DESC);
CREATE INDEX handoff_child ON handoffs(child);
CREATE INDEX handoff_result ON handoffs(result);
CREATE INDEX task_attention ON runs(status) WHERE status IN ('queued','running','writing','review') OR seen_status IS DISTINCT FROM status;
