-- ============================================================
--  TrackU — Phase 3: server-sent reminders (27 Nov 2026)
--  Run once in Supabase → SQL Editor, AFTER deploying the
--  `send-reminders` Edge Function. Safe to re-run.
--
--  Before running, replace the two placeholders near the bottom:
--    __PROJECT_URL__  e.g. https://abcdefgh.supabase.co   (Settings → API)
--    __ANON_KEY__     the anon / public key               (Settings → API)
-- ============================================================

-- Extensions live outside the transaction (Supabase manages their schemas).
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net  WITH SCHEMA extensions;

BEGIN;

-- 1. Your time zone, so "9:30 reminder" means 9:30 where you are.
--    The app keeps this up to date from the device.
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata';

-- 2. Every reminder the server sends is recorded here first, so the same
--    reminder can never go out twice (two devices, overlapping runs, retries).
--    Only the server (service role) can read or write it.
CREATE TABLE IF NOT EXISTS notification_log (
  id       BIGSERIAL   PRIMARY KEY,
  user_id  UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id  UUID        NOT NULL REFERENCES tasks(id)      ON DELETE CASCADE,
  kind     TEXT        NOT NULL,   -- overdue_hourly | recurring
  slot     TEXT        NOT NULL,   -- which reminder in the series
  sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (task_id, kind, slot)
);
ALTER TABLE notification_log ENABLE ROW LEVEL SECURITY;   -- no policies: app users can't see it
CREATE INDEX IF NOT EXISTS idx_notification_log_sent_at ON notification_log (sent_at);

-- 3. A random secret that only the scheduler knows, so nobody else can
--    trigger the reminder function.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS private.tracku_cron (
  id     INT  PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  secret TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
INSERT INTO private.tracku_cron (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.tracku_check_cron_secret(s TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM private.tracku_cron WHERE secret = s AND length(s) > 0);
$$;
REVOKE ALL ON FUNCTION public.tracku_check_cron_secret(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tracku_check_cron_secret(TEXT) TO service_role;

-- 4. Run the reminder function every minute.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'tracku-reminders') THEN
    PERFORM cron.unschedule('tracku-reminders');
  END IF;
END $$;

SELECT cron.schedule(
  'tracku-reminders',
  '* * * * *',
  $cron$
  SELECT net.http_post(
    url     := '__PROJECT_URL__/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer __ANON_KEY__',
      'x-cron-secret', (SELECT secret FROM private.tracku_cron WHERE id = 1)
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $cron$
);

-- 5. The every-minute job leaves 1,440 log rows a day in cron's history —
--    keep only the last 3 days.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'tracku-cron-cleanup') THEN
    PERFORM cron.unschedule('tracku-cron-cleanup');
  END IF;
END $$;

SELECT cron.schedule(
  'tracku-cron-cleanup',
  '17 3 * * *',
  $cron$ DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days' $cron$
);

COMMIT;

-- ── Check it worked (run separately, a couple of minutes later) ──────────────
-- SELECT
--   (SELECT count(*) FROM cron.job WHERE jobname = 'tracku-reminders')                     AS job,          -- expect 1
--   (SELECT count(*) FROM information_schema.columns
--      WHERE table_name = 'user_settings' AND column_name = 'timezone')                    AS tz_column,    -- expect 1
--   (SELECT status_code FROM net._http_response ORDER BY created DESC LIMIT 1)             AS last_call,    -- expect 200
--   (SELECT content     FROM net._http_response ORDER BY created DESC LIMIT 1)             AS last_result;  -- e.g. {"sent":0}
--
-- To stop the server reminders:  SELECT cron.unschedule('tracku-reminders');
-- (If last_call is 401: Edge Functions → send-reminders → turn off "Verify JWT".)
