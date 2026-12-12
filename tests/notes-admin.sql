-- Disposable PostgreSQL cluster only. Run after SCHEMA.sql and auth shims.
\set ON_ERROR_STOP on
\ir ../migrations/2026-11-27-phase6-notes.sql
\ir ../migrations/2026-11-27-phase6-notes-edited.sql
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('aal',current_setting('test.aal',true))
$$;
INSERT INTO auth.users(id) VALUES ('00000000-0000-0000-0000-000000000010'), ('00000000-0000-0000-0000-000000000011');
INSERT INTO public.notes(id,user_id,title) VALUES
('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','sample'),
('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000011','other');
\ir ../migrations/2026-12-12-notes-incremental-sync.sql
\ir ../migrations/2026-12-12-notes-incremental-sync.sql
\ir ../migrations/2026-12-12-admin-foundation.sql
BEGIN;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000010',true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
 ASSERT auth.uid() = '00000000-0000-0000-0000-000000000010'::uuid;
 ASSERT public.notes_sync_revision(auth.uid()) = 1;
 ASSERT (SELECT count(*) FROM public.notes_sync_changes(auth.uid(),0)) = 1;
 ASSERT (SELECT count(*) FROM public.notes_sync_changes(auth.uid(),1)) = 0;
 BEGIN
  PERFORM public.notes_sync_changes('00000000-0000-0000-0000-000000000011',0);
  RAISE EXCEPTION 'wrong owner permitted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> 'account mismatch' THEN RAISE; END IF;
 END;
 ASSERT NOT has_table_privilege(current_user,'public.notes_sync_changes','SELECT');
 ASSERT NOT has_function_privilege('anon','public.check_my_admin_status()','EXECUTE');
 PERFORM set_config('test.aal','aal2',true);
 ASSERT NOT public.check_my_admin_status();
END $$;
RESET ROLE;
INSERT INTO admin_private.admin_allowlist(user_id) VALUES (auth.uid());
UPDATE notes SET pinned=true WHERE user_id=auth.uid();
UPDATE notes SET deleted_at=now() WHERE user_id=auth.uid();
UPDATE notes SET deleted_at=NULL WHERE user_id=auth.uid();
DO $$
BEGIN
 ASSERT public.notes_sync_revision(auth.uid()) = 4;
 ASSERT (SELECT count(*) FROM public.notes_sync_changes(auth.uid(),1)) = 1;
END $$;
UPDATE notes SET kind='secret',title='' WHERE user_id=auth.uid();
DO $$
BEGIN
 ASSERT (SELECT present FROM public.notes_sync_changes(auth.uid(),4)) IS FALSE;
END $$;
DELETE FROM notes WHERE user_id=auth.uid();
INSERT INTO notes(user_id,title) VALUES (auth.uid(),'delete me');
DELETE FROM notes WHERE user_id=auth.uid();
DO $$
BEGIN
 ASSERT (SELECT present FROM public.notes_sync_changes(auth.uid(),6)) IS FALSE;
 ASSERT NOT has_table_privilege('authenticated','admin_private.admin_allowlist','INSERT');
 ASSERT NOT has_table_privilege('authenticated','admin_private.admin_access_audit','UPDATE');
END $$;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
 PERFORM set_config('test.aal','aal1',true);
 ASSERT NOT public.check_my_admin_status();
 PERFORM set_config('test.aal','aal2',true);
 ASSERT public.check_my_admin_status();
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT (SELECT count(*) FROM admin_private.admin_access_audit) = 1; END $$;
ALTER TABLE admin_private.admin_access_audit ADD CONSTRAINT simulate_unwritable CHECK (false) NOT VALID;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
 BEGIN
  PERFORM public.check_my_admin_status();
  RAISE EXCEPTION 'audit failure accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
RESET ROLE;
DELETE FROM admin_private.admin_allowlist;
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT NOT public.check_my_admin_status(); END $$;
ROLLBACK;
