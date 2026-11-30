-- ============================================================
--  TrackU — Tasks v2 follow-up: keep only Not started, In progress, On hold, Done (30 Nov 2026)
--  Run once in Supabase → SQL Editor, after 2026-11-30-tasks-v2.sql. Safe to re-run.
--  • Removes the extra default statuses "Backlog" and "Canceled" — only where NO task uses them.
--  • New accounts get just the four statuses. You can still add your own in Settings.
-- ============================================================

BEGIN;

DELETE FROM task_statuses s
WHERE s.legacy IS NULL
  AND s.name IN ('Backlog', 'Canceled')
  AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.status_id = s.id);

CREATE OR REPLACE FUNCTION ensure_task_statuses(uid UUID) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF uid IS NULL THEN RETURN; END IF;
  -- Signed-in callers may only seed their own statuses (the server/trigger has no auth.uid()).
  IF auth.uid() IS NOT NULL AND uid <> auth.uid() THEN RAISE EXCEPTION 'not allowed'; END IF;
  -- Two first-time calls at once (app + first task insert) must not seed twice.
  PERFORM pg_advisory_xact_lock(hashtext('task_statuses:' || uid::text));
  IF EXISTS (SELECT 1 FROM task_statuses WHERE user_id = uid) THEN RETURN; END IF;
  INSERT INTO task_statuses (user_id, name, type, color, position, legacy) VALUES
    (uid, 'Not started', 'unstarted', '#8b8b98', 1, 'not_started'),
    (uid, 'In progress', 'started',   '#eab308', 2, 'in_progress'),
    (uid, 'On hold',     'started',   '#f97316', 3, 'on_hold'),
    (uid, 'Done',        'completed', '#6d28d9', 4, 'done');
END $$;
REVOKE ALL ON FUNCTION ensure_task_statuses(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ensure_task_statuses(UUID) TO authenticated;

COMMIT;

-- Check (read-only): expect 4 statuses per account, in order.
-- SELECT u.email, s.name, s.type, s.legacy, s.position
-- FROM task_statuses s JOIN auth.users u ON u.id = s.user_id ORDER BY u.email, s.position;
