ALTER TABLE routines ADD COLUMN changes_only boolean NOT NULL DEFAULT false, ADD COLUMN local_model text;
ALTER TABLE deliveries ADD COLUMN source_seq integer;
ALTER TABLE runs ADD COLUMN fixed_model boolean NOT NULL DEFAULT false;
CREATE TABLE routine_checks(
 routine uuid REFERENCES routines ON DELETE CASCADE, due timestamptz NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('unchanged','model unavailable','account changed','waiting for previous reply')),
 PRIMARY KEY(routine,due)
);
-- Receipts have no free-form user, provider or tool content.
CREATE TABLE activity_receipts(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 conversation text NOT NULL REFERENCES conversations ON DELETE CASCADE,
 resource text NOT NULL, target text NOT NULL, operation text NOT NULL,
 recorded timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX receipt_owner ON activity_receipts(conversation,seq DESC);
CREATE FUNCTION capture_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 data jsonb;
 owner_id text;
BEGIN
 data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 owner_id:=data->>TG_ARGV[0];
 IF TG_TABLE_NAME='bots' THEN
   SELECT id INTO owner_id FROM conversations WHERE bot=owner_id;
 END IF;
 INSERT INTO activity_receipts(conversation,resource,target,operation)
 SELECT id,TG_TABLE_NAME,data->>'id',TG_OP FROM conversations WHERE id=owner_id;
 RETURN NULL;
END $$;
CREATE TRIGGER record_profile AFTER UPDATE OF instructions,role_label,color,name,avatar,auth,engine ON bots FOR EACH ROW EXECUTE FUNCTION capture_receipt('id');
CREATE TRIGGER record_memory AFTER INSERT OR UPDATE OR DELETE ON knowledge FOR EACH ROW EXECUTE FUNCTION capture_receipt('owner');
CREATE TRIGGER record_client AFTER INSERT OR DELETE ON client_grants FOR EACH ROW EXECUTE FUNCTION capture_receipt('conversation');
CREATE TRIGGER record_integration AFTER INSERT OR UPDATE OF enabled,pin OR DELETE ON integrations FOR EACH ROW EXECUTE FUNCTION capture_receipt('conversation');
CREATE TRIGGER record_task AFTER INSERT OR DELETE ON skill_versions FOR EACH ROW EXECUTE FUNCTION capture_receipt('conversation');
CREATE TRIGGER record_routine AFTER INSERT OR UPDATE OR DELETE ON routines FOR EACH ROW EXECUTE FUNCTION capture_receipt('conversation');
CREATE TRIGGER record_handoff AFTER INSERT OR UPDATE OF result ON handoffs FOR EACH ROW EXECUTE FUNCTION capture_receipt('source');
ALTER TABLE schedule_receipts ADD COLUMN fingerprint text;
ALTER TABLE routines ADD COLUMN baseline_seq integer NOT NULL DEFAULT 0;
CREATE FUNCTION routine_baseline() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.changes_only AND (TG_OP='INSERT' OR NOT OLD.changes_only) THEN
   SELECT coalesce(max(seq),0) INTO NEW.baseline_seq FROM events;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER start_cursor BEFORE INSERT OR UPDATE OF changes_only ON routines FOR EACH ROW EXECUTE FUNCTION routine_baseline();
