-- ============================================================
--  TrackU — Phase 1 migration (27 Nov 2026)
--  Run once in Supabase → SQL Editor, BEFORE deploying the new app build.
--  Safe to re-run. All-or-nothing: if any step fails, nothing is changed.
-- ============================================================

BEGIN;

-- Pause the "last edited" trigger during the backfills (if this database has
-- one), so existing tasks don't all look edited today.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger
             WHERE tgrelid = 'public.tasks'::regclass AND tgname = 'tasks_set_updated_at') THEN
    ALTER TABLE tasks DISABLE TRIGGER tasks_set_updated_at;
  END IF;
END $$;

-- 1. completed_at — when a task was last moved to Done.
--    Replaces updated_at for "Done today", the Done column's 7-day window and
--    the "Done MMM d" label (updated_at changes on every edit/reorder).
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

UPDATE tasks SET completed_at = updated_at
WHERE status = 'done' AND completed_at IS NULL;

-- 2. last_due_at — which occurrence a recurring completion was for.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS last_due_at DATE;

-- 3. Recurring tasks saved with an empty schedule (weekly/monthly/yearly with
--    no day picked) run on the weekday / date they were created (India time).
UPDATE tasks
SET recurrence_config = CASE recurrence_type
  WHEN 'weekly'  THEN jsonb_build_object('days', jsonb_build_array(EXTRACT(DOW FROM created_at AT TIME ZONE 'Asia/Kolkata')::int))
  WHEN 'monthly' THEN jsonb_build_object('day', EXTRACT(DAY FROM created_at AT TIME ZONE 'Asia/Kolkata')::int)
  WHEN 'yearly'  THEN jsonb_build_object('month', EXTRACT(MONTH FROM created_at AT TIME ZONE 'Asia/Kolkata')::int, 'day', EXTRACT(DAY FROM created_at AT TIME ZONE 'Asia/Kolkata')::int)
END
WHERE is_recurring
  AND recurrence_type IN ('weekly', 'monthly', 'yearly')
  AND (recurrence_config IS NULL OR recurrence_config = '{}'::jsonb
       OR (recurrence_type = 'weekly' AND jsonb_array_length(COALESCE(recurrence_config->'days', '[]'::jsonb)) = 0));

-- Turn the "last edited" trigger back on (if it exists).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger
             WHERE tgrelid = 'public.tasks'::regclass AND tgname = 'tasks_set_updated_at') THEN
    ALTER TABLE tasks ENABLE TRIGGER tasks_set_updated_at;
  END IF;
END $$;

-- 4. Keep completed_at correct automatically, whichever device/page changes the status.
CREATE OR REPLACE FUNCTION set_completed_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'done' THEN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'done' THEN
      NEW.completed_at = now();
    END IF;
  ELSE
    NEW.completed_at = NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tasks_set_completed_at ON tasks;
CREATE TRIGGER tasks_set_completed_at
  BEFORE INSERT OR UPDATE OF status ON tasks
  FOR EACH ROW EXECUTE FUNCTION set_completed_at();

CREATE INDEX IF NOT EXISTS idx_tasks_completed_at
  ON tasks (user_id, completed_at) WHERE completed_at IS NOT NULL;

COMMIT;
