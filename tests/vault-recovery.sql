\set ON_ERROR_STOP on
\ir ../migrations/2026-12-19-vault-recovery.sql
BEGIN;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('aal',current_setting('test.aal',true),'session_id',auth.uid()::text)
$$;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000091'),('00000000-0000-4000-8000-000000000092');
INSERT INTO auth.sessions(id,user_id) SELECT id,id FROM auth.users WHERE id::text LIKE '00000000-0000-4000-8000-00000000009_';
-- A second live login to the same account must not be able to use the approved request.
INSERT INTO auth.sessions(id,user_id) VALUES
 ('00000000-0000-4000-8000-000000000093','00000000-0000-4000-8000-000000000091');
INSERT INTO admin_private.admin_allowlist(user_id) SELECT id FROM auth.users WHERE id::text LIKE '00000000-0000-4000-8000-00000000009_';
INSERT INTO vault_private.vaults(owner_id,vault_id,lock_version) VALUES
 ('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000091',gen_random_uuid());
INSERT INTO vault_private.shared_locks(owner_id,version,box,recovery_box)
 SELECT owner_id,lock_version,decode(repeat('01',92),'hex'),decode(repeat('02',60),'hex')
 FROM vault_private.vaults WHERE owner_id='00000000-0000-4000-8000-000000000091';
SELECT set_config('test.user','00000000-0000-4000-8000-000000000091',true),
 set_config('test.owner','00000000-0000-4000-8000-000000000092',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE ref uuid; u text:=current_setting('test.user'); o text:=current_setting('test.owner');
BEGIN
 PERFORM set_config('request.jwt.claim.sub',u,true),set_config('test.aal','aal2',true);
 ref:=public.request_vault_recovery(repeat('ab',32));
 ASSERT EXISTS(SELECT FROM public.my_vault_recovery() WHERE request_id=ref AND status='pending');
 ASSERT NOT EXISTS(SELECT FROM public.owner_vault_recovery_queue() WHERE request_id=ref);
 BEGIN
  PERFORM public.owner_decide_vault_recovery(ref,true,gen_random_uuid());
  RAISE EXCEPTION 'self approval';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',o,true),set_config('test.aal','aal1',true);
 ASSERT NOT EXISTS(SELECT FROM public.my_vault_recovery() WHERE request_id=ref);
 ASSERT NOT EXISTS(SELECT FROM public.my_vault_recovery_events() WHERE request_id=ref);
 BEGIN
  PERFORM public.cancel_vault_recovery(ref);
  RAISE EXCEPTION 'foreign cancellation';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.owner_decide_vault_recovery(ref,true,gen_random_uuid());
  RAISE EXCEPTION 'no second factor';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.aal','aal2',true);
 ASSERT EXISTS(SELECT FROM public.owner_vault_recovery_queue() WHERE request_id=ref);
 BEGIN
  PERFORM public.owner_decide_vault_recovery(ref,true,NULL);
  RAISE EXCEPTION 'no external evidence';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.owner_decide_vault_recovery(ref,true,gen_random_uuid());
 BEGIN
  PERFORM public.owner_decide_vault_recovery(ref,true,gen_random_uuid());
  RAISE EXCEPTION 'approval replay';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',u,true);
 ASSERT EXISTS(SELECT FROM public.my_vault_recovery() WHERE request_id=ref AND status='approved');
 PERFORM public.cancel_vault_recovery(ref);
 PERFORM set_config('test.ref',public.request_vault_recovery(repeat('ab',32))::text,true);
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT FROM vault_private.sessions WHERE owner_id=current_setting('test.user')::uuid);
 ASSERT (SELECT count(*) FROM admin_private.vault_recovery_events WHERE event='approved')=1;
END $$;
UPDATE admin_private.vault_recovery_requests SET expires_at=now()-interval '1 minute' WHERE id=current_setting('test.ref')::uuid;
CREATE FUNCTION pg_temp.reject_stale_review() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 BEGIN
  PERFORM public.owner_decide_vault_recovery(current_setting('test.ref')::uuid,true,gen_random_uuid());
  RAISE EXCEPTION 'stale approval';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',current_setting('test.user'),true);
 PERFORM set_config('test.ref',public.request_vault_recovery(repeat('ab',32))::text,true);
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.reject_stale_review();
RESET ROLE;
UPDATE vault_private.vaults SET lock_version=gen_random_uuid() WHERE owner_id=current_setting('test.user')::uuid;
UPDATE vault_private.shared_locks l SET version=v.lock_version FROM vault_private.vaults v WHERE v.owner_id=l.owner_id;
SET LOCAL ROLE authenticated;
SELECT pg_temp.reject_stale_review();
RESET ROLE;
CREATE FUNCTION pg_temp.block_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'blocked event' USING ERRCODE='PT001'; END $$;
CREATE TRIGGER block_event BEFORE INSERT ON admin_private.vault_recovery_events
 FOR EACH ROW EXECUTE FUNCTION pg_temp.block_event();
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 BEGIN
  PERFORM public.owner_decide_vault_recovery(current_setting('test.ref')::uuid,true,gen_random_uuid());
  RAISE EXCEPTION 'missing audit did not abort';
 EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT EXISTS(SELECT FROM admin_private.vault_recovery_requests WHERE id=current_setting('test.ref')::uuid AND status='pending');
END $$;
DO $$ BEGIN
 ASSERT NOT has_function_privilege('authenticated','vault_private.consume_recovery(uuid,bytea)','EXECUTE');
END $$;
DROP TRIGGER block_event ON admin_private.vault_recovery_events;
SET LOCAL ROLE authenticated;
SELECT public.owner_decide_vault_recovery(current_setting('test.ref')::uuid,true,gen_random_uuid());
SELECT set_config('tracku.account',current_setting('test.user'),true),set_config('tracku.session',current_setting('test.user'),true);
SET LOCAL ROLE tracku_vault_lock;
DO $$ DECLARE ref uuid:=current_setting('test.ref')::uuid; proof bytea:=decode(repeat('ab',32),'hex');
BEGIN
 PERFORM set_config('tracku.session','00000000-0000-4000-8000-000000000093',true);
 ASSERT vault_private.device_session_live();
 BEGIN
  PERFORM vault_private.consume_recovery(ref,proof);
  RAISE EXCEPTION 'another login used the original session approval';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('tracku.session',current_setting('test.user'),true);
 BEGIN
  PERFORM vault_private.consume_recovery(ref,decode(repeat('00',32),'hex'));
  RAISE EXCEPTION 'bad proof';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM vault_private.consume_recovery(ref,proof);
 BEGIN
  PERFORM vault_private.consume_recovery(ref,proof);
  RAISE EXCEPTION 'duplicate redemption';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('test.user'),true);
DO $$ BEGIN
 ASSERT EXISTS(SELECT FROM public.my_vault_recovery_events() WHERE event='recovery_redeemed');

END $$;
RESET ROLE;
ROLLBACK;
