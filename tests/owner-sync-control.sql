-- Run only in the isolated suite following owner-requests.sql.
\set ON_ERROR_STOP on
\ir ../migrations/2026-12-15-owner-sync-control.sql
BEGIN;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('aal',current_setting('test.aal',true),'session_id',auth.uid()::text)
$$;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000091'),('00000000-0000-4000-8000-000000000092');
INSERT INTO auth.sessions(id,user_id) SELECT id,id FROM auth.users WHERE id IN
 ('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000092');
INSERT INTO admin_private.admin_allowlist(user_id) VALUES ('00000000-0000-4000-8000-000000000092');
INSERT INTO vault_private.vaults(owner_id,vault_id) SELECT user_id,user_id FROM auth.sessions;
INSERT INTO vault_private.sessions(owner_id,session_id,expires_at) SELECT user_id,id,now()+interval '1 hour' FROM auth.sessions;
SET LOCAL ROLE authenticated;
DO $$
DECLARE target uuid:='00000000-0000-4000-8000-000000000091'; actor uuid:='00000000-0000-4000-8000-000000000092';
BEGIN
 ASSERT NOT has_function_privilege('anon','public.owner_vault_sync_control(uuid,text,text,bigint)','EXECUTE');
 PERFORM set_config('request.jwt.claim.sub',target::text,true);
 PERFORM set_config('test.aal','aal2',true);
 BEGIN PERFORM public.owner_vault_sync_control(actor,'inspect','security_review',NULL); RAISE EXCEPTION 'ordinary caller';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM set_config('test.aal','aal1',true);
 BEGIN PERFORM public.owner_vault_sync_control(target,'inspect','security_review',NULL); RAISE EXCEPTION 'AAL1';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.aal','aal2',true);
 BEGIN PERFORM public.owner_vault_sync_control(actor,'pause','security_review',0); RAISE EXCEPTION 'self';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT public.owner_vault_sync_control(target,'inspect','security_review',NULL)='{"paused":false,"revision":0}'::jsonb;
 ASSERT public.owner_vault_sync_control(target,'pause','lost_device',0)='{"paused":true,"revision":1}'::jsonb;
 BEGIN PERFORM public.owner_vault_sync_control(target,'resume','user_request',0); RAISE EXCEPTION 'stale revision accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Refresh the account status first' THEN RAISE; END IF; END;
 ASSERT public.owner_vault_sync_control(target,'resume','user_request',1)='{"paused":false,"revision":2}'::jsonb;
 ASSERT (SELECT count(*) FROM public.my_vault_sync_activity())=0;
 PERFORM set_config('request.jwt.claim.sub',target::text,true);
 ASSERT (SELECT count(*) FROM public.my_vault_sync_activity())=3;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
END $$;
RESET ROLE;
-- A failed audit insert must roll back the pause.
CREATE TRIGGER fail_audit BEFORE INSERT ON admin_private.sync_audit
FOR EACH ROW EXECUTE FUNCTION admin_private.reject_audit_mutation();
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.owner_vault_sync_control('00000000-0000-4000-8000-000000000091','pause','security_review',2);
 RAISE EXCEPTION 'audit failure ignored';
EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'admin audit is append-only' THEN RAISE; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM vault_private.vaults WHERE sync_paused);
 ASSERT (SELECT count(*) FROM vault_private.sessions WHERE revoked_at IS NOT NULL)=1;
 ASSERT (SELECT count(*) FROM admin_private.sync_audit)=3;
END $$;
ROLLBACK;
