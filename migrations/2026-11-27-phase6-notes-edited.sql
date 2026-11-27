-- ============================================================
--  TrackU — Notes: "last edited" means a real edit (27 Nov 2026)
--  Run once in Supabase → SQL Editor, after 2026-11-27-phase6-notes.sql.
--  Safe to re-run. Pin / move / trash / restore no longer change a note's
--  updated_at, so notes sorted by "Last edited" stay where they are.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION notes_touch_edited_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.title, NEW.content, NEW.plain_text, NEW.props, NEW.ciphertext)
     IS DISTINCT FROM
     (OLD.title, OLD.content, OLD.plain_text, OLD.props, OLD.ciphertext) THEN
    NEW.updated_at := now();
  ELSE
    NEW.updated_at := OLD.updated_at;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS notes_set_updated_at ON notes;
CREATE TRIGGER notes_set_updated_at BEFORE UPDATE ON notes
  FOR EACH ROW EXECUTE FUNCTION notes_touch_edited_at();

COMMIT;

-- Check (read-only): expect notes_touch_edited_at
-- SELECT tgname, proname FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
-- WHERE tgrelid = 'public.notes'::regclass AND NOT tgisinternal;
