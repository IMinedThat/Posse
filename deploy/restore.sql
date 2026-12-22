BEGIN;
UPDATE conversations SET handle=NULL,files_enabled=false,file_revision=nextval('events_seq_seq');
UPDATE integrations SET enabled=false;
DO $$ BEGIN
 IF to_regclass('public.client_grants') IS NOT NULL THEN DELETE FROM client_grants; END IF;
 IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='routines' AND column_name='calendar_digest') THEN UPDATE routines SET calendar_digest=NULL; END IF;
 IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='roster_settings' AND column_name='workspace_id') THEN UPDATE roster_settings SET workspace_id=gen_random_uuid(); END IF;
 IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='bots' AND column_name='auth') THEN UPDATE bots SET auth='none',remote_model=NULL; END IF;
 IF to_regclass('public.sources') IS NOT NULL THEN DELETE FROM sources; END IF;
 IF to_regclass('public.followups') IS NOT NULL THEN UPDATE followups SET blocked=true; END IF;
 IF to_regclass('public.uploads') IS NOT NULL THEN DELETE FROM uploads WHERE turn IS NULL; END IF;
 IF to_regclass('public.tool_reviews') IS NOT NULL THEN DELETE FROM tool_reviews; END IF;
 IF to_regclass('public.schedule_drafts') IS NOT NULL THEN DELETE FROM schedule_drafts; END IF;
 IF to_regclass('public.devices') IS NOT NULL THEN DELETE FROM devices; END IF;
 IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='bots' AND column_name='auto_team') THEN UPDATE bots SET auto_team=false; END IF;
 IF to_regclass('public.team_plans') IS NOT NULL THEN UPDATE team_plans SET state='paused' WHERE state='active'; END IF;
 IF to_regclass('public.routines') IS NOT NULL THEN UPDATE routines SET enabled=false,revision=gen_random_uuid(); END IF;
END $$;
COMMIT;
