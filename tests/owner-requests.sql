-- Disposable test schema only. The Vault sync test creates the minimal sessions stub.
\set ON_ERROR_STOP on
ALTER TABLE auth.sessions ADD COLUMN created_at timestamptz DEFAULT now(), ADD COLUMN not_after timestamptz;
\ir ../migrations/2026-12-15-owner-requests.sql
BEGIN;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('aal',current_setting('test.aal',true),'session_id',auth.uid()::text)
$$;
INSERT INTO auth.users(id) VALUES ('00000000-0000-0000-0000-000000000081'),('00000000-0000-0000-0000-000000000082');
INSERT INTO auth.sessions(id,user_id) SELECT id,id FROM auth.users WHERE id::text LIKE '%0081' OR id::text LIKE '%0082';
INSERT INTO admin_private.admin_allowlist VALUES ('00000000-0000-0000-0000-000000000082',now());
INSERT INTO vault_private.vaults(owner_id,vault_id) SELECT user_id,user_id FROM auth.sessions;
INSERT INTO vault_private.sessions(owner_id,session_id,expires_at) SELECT user_id,id,now()+interval '1 hour' FROM auth.sessions;
SET LOCAL ROLE authenticated;
DO $$
DECLARE u uuid:='00000000-0000-0000-0000-000000000081'; a uuid:='00000000-0000-0000-0000-000000000082'; ref uuid;
BEGIN
 ASSERT NOT has_function_privilege('anon','public.owner_vault_requests()','EXECUTE');
 ASSERT NOT has_schema_privilege(current_user,'admin_private','USAGE');
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 PERFORM set_config('test.aal','aal2',true);
 ref:=public.request_vault_revocation('lost_device');
 BEGIN PERFORM public.owner_vault_decide(ref,'revoke'); RAISE EXCEPTION 'non-owner allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',a::text,true);
 PERFORM set_config('test.aal','aal1',true);
 BEGIN PERFORM public.owner_vault_requests(); RAISE EXCEPTION 'AAL1 allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.aal','aal2',true);
 ASSERT (SELECT count(*) FROM public.owner_vault_requests())=1;
 ASSERT public.owner_vault_decide(ref,'revoke')=1;
 BEGIN PERFORM public.owner_vault_decide(ref,'revoke'); RAISE EXCEPTION 'replay allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT (SELECT count(*) FROM public.my_vault_support_history())=0;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 ASSERT (SELECT count(*) FROM public.my_vault_support_history())=3;
 ref:=public.request_vault_revocation('security_review');
 ASSERT public.owner_vault_decide(ref,'cancel')=0;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM vault_private.sessions WHERE revoked_at IS NULL)=1;
 BEGIN DELETE FROM admin_private.support_history;
 EXCEPTION WHEN raise_exception THEN NULL; END;
 ASSERT (SELECT count(*) FROM admin_private.support_history)=5;
END $$;
-- Stale session and revoked owner checks must fail even with a valid AAL2 claim.
UPDATE auth.sessions SET created_at=now()-interval '10 minutes' WHERE user_id::text LIKE '%0082';
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000082',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.owner_vault_requests();
 RAISE EXCEPTION 'old session accepted';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
UPDATE auth.sessions SET created_at=now();
DELETE FROM admin_private.admin_allowlist WHERE user_id=auth.uid();
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.owner_vault_requests();
 RAISE EXCEPTION 'removed owner accepted';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
ROLLBACK;
