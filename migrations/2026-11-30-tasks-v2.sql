-- ============================================================
--  TrackU — Tasks v2: your own statuses, comments, activity log (30 Nov 2026)
--  Run once in Supabase → SQL Editor, BEFORE deploying the app build that uses it.
--  Safe to re-run. All-or-nothing: if any step fails, nothing is changed.
--
--  • task_statuses: statuses you name and order yourself. Each has a TYPE
--    (backlog / unstarted / started / completed / canceled) that tells TrackU
--    what it means. The four built-in ones keep a `legacy` key so the old
--    tasks.status text (used by reminders, completed_at, Today, Dashboard)
--    stays correct automatically.
--  • tasks.status_id ↔ tasks.status are kept in sync by a trigger, whichever
--    one a device writes.
--  • task_comments: comments on a task.
--  • task_activity: written ONLY by the database (status, priority, title,
--    due date, archive, created) — the app can't skip or fake an entry.
-- ============================================================

BEGIN;

-- ── 1. Statuses ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS task_statuses (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL,
  type       TEXT        NOT NULL,
  color      TEXT,
  position   DOUBLE PRECISION NOT NULL DEFAULT 0,
  legacy     TEXT,                    -- 'not_started' | 'in_progress' | 'on_hold' | 'done' for the built-ins
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_statuses_type_check') THEN
    ALTER TABLE task_statuses ADD CONSTRAINT task_statuses_type_check
      CHECK (type IN ('backlog', 'unstarted', 'started', 'completed', 'canceled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_statuses_legacy_check') THEN
    ALTER TABLE task_statuses ADD CONSTRAINT task_statuses_legacy_check
      CHECK (legacy IS NULL OR legacy IN ('not_started', 'in_progress', 'on_hold', 'done'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_task_statuses_legacy ON task_statuses (user_id, legacy) WHERE legacy IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_task_statuses_user ON task_statuses (user_id, position);

ALTER TABLE task_statuses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "task_statuses: user owns rows" ON task_statuses;
CREATE POLICY "task_statuses: user owns rows" ON task_statuses FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Default statuses for a user (idempotent).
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

-- ── 2. tasks.status_id + two-way sync with tasks.status ─────
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status_id UUID REFERENCES task_statuses(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_status_id ON tasks (status_id);

CREATE OR REPLACE FUNCTION tasks_sync_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s task_statuses%ROWTYPE;
BEGIN
  PERFORM ensure_task_statuses(NEW.user_id);

  IF NEW.status_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.status_id IS DISTINCT FROM OLD.status_id) THEN
    -- The app picked a status → derive the legacy text from it.
    SELECT * INTO s FROM task_statuses WHERE id = NEW.status_id AND user_id = NEW.user_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'status % does not belong to this user', NEW.status_id; END IF;
    NEW.status := COALESCE(s.legacy, CASE s.type
      WHEN 'started' THEN 'in_progress'
      WHEN 'completed' THEN 'done'
      WHEN 'canceled' THEN 'done'
      ELSE 'not_started' END);
    -- tasks_set_completed_at only fires when the SET list has `status`; a status_id-only
    -- write (e.g. moving tasks off a deleted status) is handled here.
    IF NEW.status = 'done' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'done') THEN
      NEW.completed_at := COALESCE(NEW.completed_at, now());
    ELSIF NEW.status <> 'done' THEN
      NEW.completed_at := NULL;
    END IF;
    -- Leaving a Started status with a timer still running (the app normally stops it
    -- in the same write): bank the time and log the session.
    IF TG_OP = 'UPDATE' AND NEW.status NOT IN ('in_progress') AND NEW.timer_started_at IS NOT NULL
       AND NEW.timer_started_at IS NOT DISTINCT FROM OLD.timer_started_at THEN
      INSERT INTO time_logs (task_id, user_id, started_at, ended_at, duration_seconds)
        VALUES (NEW.id, NEW.user_id, NEW.timer_started_at, now(), GREATEST(0, EXTRACT(EPOCH FROM now() - NEW.timer_started_at))::int);
      NEW.time_spent_seconds := COALESCE(NEW.time_spent_seconds, 0) + GREATEST(0, EXTRACT(EPOCH FROM now() - NEW.timer_started_at))::int;
      NEW.timer_started_at := NULL;
    END IF;
  ELSIF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.status_id IS NULL THEN
    -- An older client (or recurring/hold logic) wrote the text → pick the matching status.
    SELECT * INTO s FROM task_statuses
      WHERE user_id = NEW.user_id AND legacy = NEW.status LIMIT 1;
    IF NOT FOUND THEN
      SELECT * INTO s FROM task_statuses WHERE user_id = NEW.user_id
        AND type = CASE NEW.status WHEN 'done' THEN 'completed' WHEN 'in_progress' THEN 'started'
                                   WHEN 'on_hold' THEN 'started' ELSE 'unstarted' END
        ORDER BY position LIMIT 1;
    END IF;
    IF FOUND THEN NEW.status_id := s.id; END IF;
  END IF;
  RETURN NEW;
END $$;

-- "a_" so it runs before tasks_set_completed_at (same-timing triggers fire alphabetically).
DROP TRIGGER IF EXISTS tasks_a_sync_status ON tasks;
CREATE TRIGGER tasks_a_sync_status BEFORE INSERT OR UPDATE OF status, status_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION tasks_sync_status();

-- Backfill: statuses for every existing task owner, then link every task.
DO $$ DECLARE u UUID; BEGIN
  FOR u IN SELECT DISTINCT user_id FROM tasks LOOP PERFORM ensure_task_statuses(u); END LOOP;
END $$;

-- Don't let the backfill bump "last edited" (if this database has that trigger).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.tasks'::regclass AND tgname = 'tasks_set_updated_at') THEN
    ALTER TABLE tasks DISABLE TRIGGER tasks_set_updated_at;
  END IF;
END $$;
UPDATE tasks t SET status_id = s.id
FROM task_statuses s
WHERE t.status_id IS NULL AND s.user_id = t.user_id AND s.legacy = t.status;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.tasks'::regclass AND tgname = 'tasks_set_updated_at') THEN
    ALTER TABLE tasks ENABLE TRIGGER tasks_set_updated_at;
  END IF;
END $$;

-- ── 3. Comments ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS task_comments (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id    UUID        NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  body       TEXT        NOT NULL CHECK (length(btrim(body)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments (task_id, created_at);
ALTER TABLE task_comments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "task_comments: user owns rows" ON task_comments;
CREATE POLICY "task_comments: user owns rows" ON task_comments FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_id AND t.user_id = auth.uid()));

-- ── 4. Activity log (database-written only) ─────────────────
CREATE TABLE IF NOT EXISTS task_activity (
  id         BIGSERIAL   PRIMARY KEY,
  task_id    UUID        NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL,
  kind       TEXT        NOT NULL,      -- created | status | priority | title | deadline | archived | restored
  from_value TEXT,
  to_value   TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_activity_task ON task_activity (task_id, created_at);
ALTER TABLE task_activity ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "task_activity: read own" ON task_activity;
CREATE POLICY "task_activity: read own" ON task_activity FOR SELECT USING (auth.uid() = user_id);
-- No insert/update/delete policies: only the trigger below (SECURITY DEFINER) writes here.

CREATE OR REPLACE FUNCTION tasks_log_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a TEXT; b TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO task_activity (task_id, user_id, kind, to_value) VALUES (NEW.id, NEW.user_id, 'created', NEW.title);
    RETURN NEW;
  END IF;
  IF NEW.status_id IS DISTINCT FROM OLD.status_id AND OLD.status_id IS NOT NULL THEN
    SELECT name INTO a FROM task_statuses WHERE id = OLD.status_id;
    SELECT name INTO b FROM task_statuses WHERE id = NEW.status_id;
    INSERT INTO task_activity (task_id, user_id, kind, from_value, to_value) VALUES (NEW.id, NEW.user_id, 'status', a, b);
  END IF;
  IF NEW.priority IS DISTINCT FROM OLD.priority THEN
    INSERT INTO task_activity (task_id, user_id, kind, from_value, to_value) VALUES (NEW.id, NEW.user_id, 'priority', OLD.priority, NEW.priority);
  END IF;
  IF NEW.title IS DISTINCT FROM OLD.title THEN
    INSERT INTO task_activity (task_id, user_id, kind, from_value, to_value) VALUES (NEW.id, NEW.user_id, 'title', OLD.title, NEW.title);
  END IF;
  IF NEW.deadline IS DISTINCT FROM OLD.deadline THEN
    INSERT INTO task_activity (task_id, user_id, kind, from_value, to_value) VALUES (NEW.id, NEW.user_id, 'deadline', OLD.deadline::text, NEW.deadline::text);
  END IF;
  IF NEW.archived IS DISTINCT FROM OLD.archived THEN
    INSERT INTO task_activity (task_id, user_id, kind) VALUES (NEW.id, NEW.user_id, CASE WHEN NEW.archived THEN 'archived' ELSE 'restored' END);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS tasks_z_log_activity ON tasks;
CREATE TRIGGER tasks_z_log_activity AFTER INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION tasks_log_activity();

-- Other devices refresh on new comments.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'task_comments') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE task_comments;
  END IF;
END $$;

COMMIT;

-- ============================================================
--  Check it worked (read-only, run separately). Expect:
--  every task linked (unlinked = 0), each user with ≥ 6 statuses,
--  3 new tables with RLS on.
-- ============================================================
-- SELECT
--   (SELECT count(*) FROM tasks WHERE status_id IS NULL)                         AS unlinked_tasks,
--   (SELECT min(c) FROM (SELECT count(*) c FROM task_statuses GROUP BY user_id) x) AS min_statuses_per_user,
--   (SELECT count(*) FROM pg_class WHERE relname IN ('task_statuses','task_comments','task_activity') AND relrowsecurity) AS tables_with_rls;
