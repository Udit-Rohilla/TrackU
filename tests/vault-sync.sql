-- Disposable cluster only. These are synthetic claims and opaque dummy bytes.
\set ON_ERROR_STOP on
-- Like auth.users, this stub is only created in the disposable cluster.
CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id));
\ir ../migrations/2026-12-13-vault-sync.sql
\ir ../migrations/2026-12-13-vault-sync.sql
BEGIN;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('aal',current_setting('test.aal',true),
                           'session_id',current_setting('test.session',true))
$$;
INSERT INTO auth.users(id) VALUES ('00000000-0000-0000-0000-000000000031'),
                                  ('00000000-0000-0000-0000-000000000032');
INSERT INTO vault_private.vaults(owner_id,vault_id)
 SELECT id,id FROM auth.users WHERE id IN ('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000032');
INSERT INTO auth.sessions SELECT owner_id,owner_id FROM vault_private.vaults;
INSERT INTO vault_private.devices(owner_id,device_id,pub)
 SELECT owner_id,owner_id,decode('04'||repeat(md5(owner_id::text),4),'hex') FROM vault_private.vaults;
INSERT INTO vault_private.sessions(owner_id,session_id,expires_at)
 SELECT owner_id,owner_id,now()+interval '1 hour' FROM vault_private.vaults;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000031',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 a uuid := auth.uid();
 b uuid := '00000000-0000-0000-0000-000000000032';
 item uuid := gen_random_uuid();
 mutation uuid := gen_random_uuid();
 blob bytea := decode('01' || repeat('ab', 32), 'hex');
 changed bytea := decode('01' || repeat('cd', 32), 'hex');
 result bigint;
BEGIN
 ASSERT NOT has_schema_privilege(current_user,'vault_private','USAGE');
 ASSERT NOT has_function_privilege('anon','public.vault_pull(uuid,bigint,integer)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','public.vault_push(uuid,uuid,bigint,uuid,bytea)','EXECUTE');
 PERFORM set_config('test.session',a::text,true);
 PERFORM set_config('test.aal','aal1',true);
 BEGIN
  PERFORM public.vault_push(a,item,0,mutation,blob);
  RAISE EXCEPTION 'legacy grant without proof allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('test.aal','aal2',true);
 BEGIN
  PERFORM public.vault_pull(a,0,10);
  RAISE EXCEPTION 'AAL2 alone unlocked Vault';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
UPDATE vault_private.sessions SET device_id=owner_id,key_revision=1,verified_at=clock_timestamp(),
 proof_type=CASE WHEN owner_id=auth.uid() THEN 'device' ELSE 'recovery' END;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 a uuid := auth.uid();
 b uuid := '00000000-0000-0000-0000-000000000032';
 item uuid := gen_random_uuid();
 mutation uuid := gen_random_uuid();
 blob bytea := decode('01' || repeat('ab',32),'hex');
 changed bytea := decode('01' || repeat('cd',32),'hex');
 result bigint;
BEGIN
 PERFORM set_config('test.aal','unknown',true);
 BEGIN
  PERFORM public.vault_pull(a,0,10);
  RAISE EXCEPTION 'invalid assurance accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('test.aal','aal1',true);
 PERFORM set_config('test.session',b::text,true);
 BEGIN
  PERFORM public.vault_pull(a,0,10);
  RAISE EXCEPTION 'foreign session allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 PERFORM set_config('test.session',a::text,true);
 BEGIN
  PERFORM public.vault_push(b,item,0,mutation,blob);
  RAISE EXCEPTION 'foreign write allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM public.vault_push(a,item,0,mutation,set_byte(blob,0,2));
  RAISE EXCEPTION 'unknown version allowed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
 BEGIN
  PERFORM public.vault_pull(a,0,101);
  RAISE EXCEPTION 'oversized page allowed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
 result := public.vault_push(a,item,0,mutation,blob);
 ASSERT result = 1;
 result := public.vault_push(a,item,1,gen_random_uuid(),changed);
 ASSERT result = 2;
 result := public.vault_push(a,item,0,mutation,blob);
 ASSERT result = 1;
 BEGIN
  PERFORM public.vault_push(a,item,0,mutation,changed);
  RAISE EXCEPTION 'mutation reuse allowed';
 EXCEPTION WHEN SQLSTATE 'V0001' THEN NULL;
 END;
 BEGIN
  PERFORM public.vault_push(a,item,1,gen_random_uuid(),blob);
  RAISE EXCEPTION 'stale edit allowed';
 EXCEPTION WHEN SQLSTATE 'V0001' THEN NULL;
 END;
 ASSERT (SELECT count(*) FROM public.vault_pull(a,0,10)) = 1;
 ASSERT (SELECT envelope = changed AND item_revision=2 AND change_seq=2 FROM public.vault_pull(a,1,10));
 ASSERT NOT EXISTS(SELECT FROM public.vault_pull(a,2,10));
 PERFORM set_config('request.jwt.claim.sub',b::text,true);
 PERFORM set_config('test.session',b::text,true);
 BEGIN
  PERFORM public.vault_pull(a,0,10);
  RAISE EXCEPTION 'foreign read allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 ASSERT NOT EXISTS(SELECT FROM public.vault_pull(b,0,10));
 FOR i IN 1..10000 LOOP
  PERFORM public.vault_push(b,md5(i::text)::uuid,0,gen_random_uuid(),blob);
 END LOOP;
 FOR i IN 1..3 LOOP
  PERFORM public.vault_push(b,md5(i::text)::uuid,1,gen_random_uuid(),changed);
 END LOOP;
 ASSERT (SELECT count(*) FROM public.vault_pull(b,0,100)) = 100;
 ASSERT (SELECT array_agg(change_seq ORDER BY change_seq) FROM public.vault_pull(b,10000,2)) = ARRAY[10001,10002]::bigint[];
 ASSERT (SELECT count(*) FROM public.vault_pull(b,10000,100)) = 3;
 ASSERT NOT EXISTS(SELECT FROM public.vault_pull(b,10003,10));
END $$;
RESET ROLE;
UPDATE vault_private.sessions SET expires_at=now()-interval '1 second' WHERE owner_id=auth.uid();
SET LOCAL ROLE authenticated;
DO $$
BEGIN
 BEGIN
  PERFORM public.vault_pull(auth.uid(),0,10);
  RAISE EXCEPTION 'expired session allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
UPDATE vault_private.sessions SET revoked_at=now(),expires_at=now()+interval '1 hour' WHERE owner_id=auth.uid();
SET LOCAL ROLE authenticated;
DO $$
BEGIN
 BEGIN
  PERFORM public.vault_pull(auth.uid(),0,10);
  RAISE EXCEPTION 'revoked session allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
UPDATE vault_private.sessions SET revoked_at=NULL, verified_at=now()-interval '16 minutes';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.vault_pull(auth.uid(),0,10);
 RAISE EXCEPTION 'over-age grant allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
UPDATE vault_private.sessions SET verified_at=clock_timestamp();
UPDATE vault_private.devices SET revoked_at=now();
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.vault_pull(auth.uid(),0,10);
 RAISE EXCEPTION 'revoked device allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
UPDATE vault_private.devices SET revoked_at=NULL;
DELETE FROM auth.sessions;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM public.vault_pull(auth.uid(),0,10);
 RAISE EXCEPTION 'signed out user allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
ROLLBACK;
