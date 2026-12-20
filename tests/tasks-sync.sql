-- scripts/test-tracku-postgres.sh creates the disposable cluster and auth helpers.
\set ON_ERROR_STOP on
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-000000000021'), ('00000000-0000-0000-0000-000000000022');
INSERT INTO public.tasks(id, user_id, title)
SELECT id, id, 'synthetic' FROM auth.users WHERE id IN ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000022');
\ir ../migrations/2026-12-12-tasks-incremental-sync.sql
\ir ../migrations/2026-12-12-tasks-incremental-sync.sql
BEGIN;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000021',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE other uuid := '00000000-0000-0000-0000-000000000022';
BEGIN
 ASSERT (SELECT count(*) FROM public.tasks_sync_changes(auth.uid(), 0)) = 1;
 ASSERT (SELECT task_id FROM public.tasks_sync_changes(auth.uid(), 0)) = auth.uid();
 ASSERT NOT has_table_privilege(current_user,'public.tasks_sync_changes','SELECT');
 ASSERT NOT has_function_privilege('anon','public.tasks_sync_changes(uuid,bigint,integer)','EXECUTE');
 BEGIN
  PERFORM public.tasks_sync_changes(other, 0);
  RAISE EXCEPTION 'account switch accepted' USING ERRCODE='ZX001';
 EXCEPTION WHEN raise_exception OR insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
DO $$
DECLARE
 owner_a uuid := auth.uid();
 t2 uuid := gen_random_uuid();
 sub_id uuid := gen_random_uuid();
 tag uuid := gen_random_uuid();
 last_seen bigint;
BEGIN
 SELECT max(revision) INTO last_seen FROM public.tasks_sync_changes(owner_a,0);
 ASSERT (SELECT count(*) FROM public.tasks_sync_changes(owner_a,last_seen))=0;
 INSERT INTO tasks(id,user_id,title) VALUES(t2,owner_a,'second');
 UPDATE tasks SET title='edited' WHERE id=owner_a;
 ASSERT (SELECT count(*) FROM public.tasks_sync_changes(owner_a,last_seen,1))=1;
 ASSERT (SELECT count(*) FROM public.tasks_sync_changes(owner_a,last_seen))=2;
 SELECT max(revision) INTO last_seen FROM public.tasks_sync_changes(owner_a,last_seen);
 INSERT INTO subtasks(id,user_id,task_id,title) VALUES(sub_id,owner_a,t2,'step');
 ASSERT (SELECT task_id FROM public.tasks_sync_changes(owner_a,last_seen))=t2;
 SELECT max(revision) INTO last_seen FROM public.tasks_sync_changes(owner_a,last_seen);
 UPDATE subtasks SET task_id=owner_a WHERE id=sub_id;
 ASSERT (SELECT count(*) FROM public.tasks_sync_changes(owner_a,last_seen))=2;
 SELECT max(revision) INTO last_seen FROM public.tasks_sync_changes(owner_a,last_seen);
 DELETE FROM subtasks WHERE id=sub_id;
 ASSERT (SELECT task_id FROM public.tasks_sync_changes(owner_a,last_seen))=owner_a;
 INSERT INTO tags(id,user_id,name) VALUES(tag,owner_a,'sample');
 INSERT INTO task_tags(task_id,tag_id) VALUES(t2,tag);
 SELECT max(revision) INTO last_seen FROM public.tasks_sync_changes(owner_a,last_seen);
 UPDATE task_tags SET task_id=owner_a WHERE tag_id=tag;
 ASSERT (SELECT count(*) FROM public.tasks_sync_changes(owner_a,last_seen))=2;
 SELECT max(revision) INTO last_seen FROM public.tasks_sync_changes(owner_a,last_seen);
 UPDATE tags SET color='#111111', name='renamed' WHERE id=tag;
 ASSERT (SELECT task_id FROM public.tasks_sync_changes(owner_a,last_seen))=owner_a;
 SELECT max(revision) INTO last_seen FROM public.tasks_sync_changes(owner_a,last_seen);
 DELETE FROM tags WHERE id=tag;
 ASSERT (SELECT task_id FROM public.tasks_sync_changes(owner_a,last_seen))=owner_a;
 SELECT max(revision) INTO last_seen FROM public.tasks_sync_changes(owner_a,last_seen);
 UPDATE tasks SET archived=true WHERE id=owner_a;
 ASSERT (SELECT present FROM public.tasks_sync_changes(owner_a,last_seen)) IS FALSE;
 UPDATE tasks SET archived=false WHERE id=owner_a;
 ASSERT (SELECT present FROM public.tasks_sync_changes(owner_a,last_seen)) IS TRUE;
 DELETE FROM tasks WHERE id=owner_a;
 ASSERT (SELECT present FROM public.tasks_sync_changes(owner_a,last_seen)) IS FALSE;
 DELETE FROM auth.users WHERE id=owner_a;
 ASSERT NOT EXISTS (SELECT FROM public.tasks_sync_changes WHERE owner_id=owner_a);
END $$;
ROLLBACK;
