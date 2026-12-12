-- Disposable cluster shims and tables created by scripts/test-tracku-postgres.sh
BEGIN;
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
INSERT INTO tasks(id,user_id,title) SELECT id,id,'sample' FROM auth.users;
INSERT INTO tags(id,user_id,name) SELECT id,id,'sample' FROM auth.users;
GRANT SELECT ON tasks,tags TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON task_tags,subtasks,time_logs,recurring_history TO authenticated;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 a uuid := '00000000-0000-0000-0000-000000000001';
 b uuid := '00000000-0000-0000-0000-000000000002';
 item record;
 count_rows integer;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('task_tags','task_id,tag_id','$1,$2','tag_id'),
 ('subtasks','user_id,task_id,title','$1,$2,''sample''','task_id'),
 ('time_logs','user_id,task_id,started_at,ended_at,duration_seconds','$1,$2,now(),now(),0','task_id'),
 ('recurring_history','user_id,task_id','$1,$2','task_id')
 ) AS specs(tbl,cols,args,linked)
 LOOP
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  EXECUTE format('INSERT INTO %I (%s) VALUES (%s)',item.tbl,item.cols,item.args) USING a,a;
  BEGIN
   EXECUTE format('INSERT INTO %I (%s) VALUES (%s)',item.tbl,item.cols,item.args) USING a,b;
   RAISE EXCEPTION 'cross-owner insert on %',item.tbl;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
   EXECUTE format('UPDATE %I SET %I=$1',item.tbl,item.linked) USING b;
   RAISE EXCEPTION 'cross-owner relink on %',item.tbl;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  EXECUTE format('SELECT count(*) FROM %I',item.tbl) INTO count_rows;
  ASSERT count_rows=0;
  EXECUTE format('DELETE FROM %I',item.tbl);
  GET DIAGNOSTICS count_rows = ROW_COUNT;
  ASSERT count_rows=0;
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  EXECUTE format('UPDATE %I SET %I=$1',item.tbl,item.linked) USING a;
  GET DIAGNOSTICS count_rows = ROW_COUNT;
  ASSERT count_rows=1;
  EXECUTE format('DELETE FROM %I',item.tbl);
  GET DIAGNOSTICS count_rows = ROW_COUNT;
  ASSERT count_rows=1;
 END LOOP;
END $$;
ROLLBACK;
