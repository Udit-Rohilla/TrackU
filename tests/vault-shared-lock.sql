\set ON_ERROR_STOP on
\ir ../migrations/2026-12-18-vault-shared-lock.sql
BEGIN;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000081');
INSERT INTO auth.sessions(id,user_id) VALUES ('00000000-0000-4000-8000-000000000082','00000000-0000-4000-8000-000000000081');
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('aal','aal1','session_id',current_setting('tracku.session',true))
$$;
SELECT set_config('tracku.account','00000000-0000-4000-8000-000000000081',true),
       set_config('tracku.session','00000000-0000-4000-8000-000000000082',true),
       set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000081',true);
SET LOCAL ROLE tracku_vault_lock;
DO $$
DECLARE a uuid:=current_setting('tracku.account')::uuid;
 v uuid:=gen_random_uuid(); ver uuid:=gen_random_uuid();
BEGIN
 ASSERT vault_private.device_session_live();
 ASSERT NOT has_table_privilege('authenticated','vault_private.shared_locks','SELECT');
 ASSERT NOT has_table_privilege('tracku_vault_device','vault_private.shared_locks','SELECT');
 INSERT INTO vault_private.vaults(owner_id,vault_id) VALUES(a,v);
 INSERT INTO vault_private.shared_locks(owner_id,box,version) VALUES(a,decode(repeat('00',92),'hex'),ver);
 UPDATE vault_private.vaults SET lock_version=ver WHERE owner_id=a;
 INSERT INTO vault_private.sessions(owner_id,session_id,proof_type,key_revision,verified_at,expires_at,refresh_hash,lock_version)
 VALUES(a,current_setting('tracku.session')::uuid,'shared',1,clock_timestamp(),now()+interval '15 minutes',decode(repeat('00',32),'hex'),ver);
 PERFORM set_config('test.vault',v::text,true);
END $$;
SET LOCAL ROLE authenticated;
SELECT * FROM public.vault_pull(current_setting('test.vault')::uuid,0,1);
RESET ROLE;
UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id=current_setting('tracku.session')::uuid;
SET LOCAL ROLE tracku_vault_lock;
DO $$ BEGIN ASSERT NOT vault_private.device_session_live(); END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.vault_pull(current_setting('test.vault')::uuid,0,1);
 RAISE EXCEPTION 'expired session retained access';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
UPDATE auth.sessions SET not_after=NULL WHERE id=current_setting('tracku.session')::uuid;
UPDATE vault_private.vaults SET lock_version=gen_random_uuid();
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.vault_pull(current_setting('test.vault')::uuid,0,1);
 RAISE EXCEPTION 'stale shared lock access';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
ROLLBACK;
