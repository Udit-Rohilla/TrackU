-- Shared Notes list change feed. Stores note identifiers and revisions only.
-- Apply once in Supabase SQL Editor; safe to rerun.
BEGIN;
LOCK TABLE public.notes IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS public.notes_sync_owner_revision (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE IF NOT EXISTS public.notes_sync_changes (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  note_id uuid NOT NULL,
  revision bigint NOT NULL,
  PRIMARY KEY (owner_id, note_id)
);
CREATE INDEX IF NOT EXISTS notes_sync_changes_page ON public.notes_sync_changes(owner_id, revision);
ALTER TABLE public.notes_sync_owner_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes_sync_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notes_sync_owner_revision, public.notes_sync_changes FROM PUBLIC, anon, authenticated;

-- Backfill each visible note at a unique revision, creating a valid initial baseline.
DO $$
DECLARE r record; next_rev bigint;
BEGIN
  FOR r IN SELECT n.id, n.user_id FROM public.notes n WHERE n.kind <> 'secret'
    AND NOT EXISTS (SELECT 1 FROM public.notes_sync_changes c WHERE c.owner_id=n.user_id AND c.note_id=n.id)
    ORDER BY n.user_id, n.id LOOP
    INSERT INTO public.notes_sync_owner_revision(owner_id, revision) VALUES (r.user_id, 1)
      ON CONFLICT (owner_id) DO UPDATE SET revision = public.notes_sync_owner_revision.revision + 1
      RETURNING revision INTO next_rev;
    INSERT INTO public.notes_sync_changes(owner_id, note_id, revision)
      VALUES (r.user_id, r.id, next_rev)
      ON CONFLICT (owner_id, note_id) DO UPDATE SET revision = EXCLUDED.revision;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.notes_sync_append(p_owner uuid, target_note_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE next_rev bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_owner) THEN RETURN; END IF;
  -- Serialize revisions per owner while allowing different owners to proceed independently.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text, 0));
  INSERT INTO public.notes_sync_owner_revision(owner_id, revision) VALUES (p_owner, 1)
    ON CONFLICT(owner_id) DO UPDATE SET revision = public.notes_sync_owner_revision.revision + 1
    RETURNING revision INTO next_rev;
  INSERT INTO public.notes_sync_changes(owner_id, note_id, revision) VALUES(p_owner, target_note_id, next_rev)
    ON CONFLICT(owner_id, note_id) DO UPDATE SET revision = EXCLUDED.revision;
END $$;

CREATE OR REPLACE FUNCTION public.notes_sync_record_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE before_visible boolean; after_visible boolean; identity_changed boolean; list_changed boolean;
BEGIN
  before_visible := TG_OP <> 'INSERT' AND OLD.kind <> 'secret';
  after_visible := TG_OP <> 'DELETE' AND NEW.kind <> 'secret';
  identity_changed := TG_OP = 'UPDATE' AND (OLD.id IS DISTINCT FROM NEW.id OR OLD.user_id IS DISTINCT FROM NEW.user_id);
  list_changed := TG_OP <> 'UPDATE' OR OLD.folder_id IS DISTINCT FROM NEW.folder_id OR OLD.kind IS DISTINCT FROM NEW.kind
    OR OLD.title IS DISTINCT FROM NEW.title OR OLD.plain_text IS DISTINCT FROM NEW.plain_text
    OR OLD.pinned IS DISTINCT FROM NEW.pinned OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
    OR OLD.created_at IS DISTINCT FROM NEW.created_at OR OLD.updated_at IS DISTINCT FROM NEW.updated_at;
  IF before_visible AND (TG_OP = 'DELETE' OR identity_changed OR NOT after_visible) THEN
    PERFORM public.notes_sync_append(OLD.user_id, OLD.id);
  END IF;
  IF after_visible AND (TG_OP = 'INSERT' OR identity_changed OR NOT before_visible OR list_changed) THEN
    PERFORM public.notes_sync_append(NEW.user_id, NEW.id);
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS notes_sync_record_change ON public.notes;
CREATE TRIGGER notes_sync_record_change AFTER INSERT OR UPDATE OR DELETE ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.notes_sync_record_change();

CREATE OR REPLACE FUNCTION public.notes_sync_revision(p_expected_owner uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE rev bigint;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_expected_owner IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'account mismatch'; END IF;
  SELECT revision INTO rev FROM public.notes_sync_owner_revision WHERE owner_id = auth.uid();
  RETURN COALESCE(rev, 0);
END $$;

CREATE OR REPLACE FUNCTION public.notes_sync_changes(p_expected_owner uuid, p_after_revision bigint, p_limit integer DEFAULT 200)
RETURNS TABLE(revision bigint, note_id uuid, present boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_expected_owner IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'account mismatch'; END IF;
  IF p_after_revision < 0 THEN RAISE EXCEPTION 'invalid revision cursor'; END IF;
  RETURN QUERY
    SELECT c.revision, c.note_id,
      EXISTS (SELECT 1 FROM public.notes n WHERE n.id = c.note_id AND n.user_id = auth.uid() AND n.kind <> 'secret')
    FROM public.notes_sync_changes c
    WHERE c.owner_id = auth.uid() AND c.revision > p_after_revision
    ORDER BY c.revision LIMIT LEAST(GREATEST(p_limit, 1), 200);
END $$;
REVOKE ALL ON FUNCTION public.notes_sync_record_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notes_sync_append(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notes_sync_revision(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.notes_sync_changes(uuid, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notes_sync_revision(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.notes_sync_changes(uuid, bigint, integer) TO authenticated;
COMMIT;
