-- ============================================================
--  TrackU — v2 fixes: "No priority" + comment activity (30 Nov 2026)
--  Run once in Supabase → SQL Editor. Safe to re-run; all-or-nothing.
--  The live tasks table only allows urgent/high/medium/low, so saving
--  "No priority" (priority = 'none') is rejected. This replaces whatever
--  priority check exists with one that also allows 'none'.
--  Also: adding / editing / deleting a comment is written to the task's
--  activity log (by the database, like the other entries).
-- ============================================================

BEGIN;

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.tasks'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%priority%'
  LOOP
    EXECUTE format('ALTER TABLE public.tasks DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.tasks ADD CONSTRAINT tasks_priority_check
  CHECK (priority IN ('none', 'urgent', 'high', 'medium', 'low'));

-- Comment activity: comment_added / comment_edited / comment_deleted.
CREATE OR REPLACE FUNCTION task_comments_log_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO task_activity (task_id, user_id, kind, to_value) VALUES (NEW.task_id, NEW.user_id, 'comment_added', left(NEW.body, 140));
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.body IS DISTINCT FROM OLD.body THEN
      INSERT INTO task_activity (task_id, user_id, kind, from_value, to_value) VALUES (NEW.task_id, NEW.user_id, 'comment_edited', left(OLD.body, 140), left(NEW.body, 140));
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    -- The task may be gone too (cascade); only log while it still exists.
    IF EXISTS (SELECT 1 FROM tasks WHERE id = OLD.task_id) THEN
      INSERT INTO task_activity (task_id, user_id, kind, from_value) VALUES (OLD.task_id, OLD.user_id, 'comment_deleted', left(OLD.body, 140));
    END IF;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS task_comments_z_log_activity ON task_comments;
CREATE TRIGGER task_comments_z_log_activity AFTER INSERT OR UPDATE OR DELETE ON task_comments
  FOR EACH ROW EXECUTE FUNCTION task_comments_log_activity();

COMMIT;

-- Check (read-only): expect one row listing 'none'.
-- SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
-- WHERE conrelid = 'public.tasks'::regclass AND pg_get_constraintdef(oid) ILIKE '%priority%';
