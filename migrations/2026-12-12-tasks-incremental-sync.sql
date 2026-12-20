-- Owner-scoped Tasks board feed. Keeps only task IDs and their newest revision.
BEGIN;
LOCK TABLE public.tasks IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS public.tasks_sync_owner_revision (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE IF NOT EXISTS public.tasks_sync_changes (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id uuid NOT NULL,
  revision bigint NOT NULL,
  PRIMARY KEY (owner_id, task_id)
);
CREATE INDEX IF NOT EXISTS tasks_sync_changes_page ON public.tasks_sync_changes(owner_id, revision);
ALTER TABLE public.tasks_sync_owner_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks_sync_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tasks_sync_owner_revision, public.tasks_sync_changes FROM PUBLIC, anon, authenticated;

DO $$
DECLARE r record; next_rev bigint;
BEGIN
  FOR r IN SELECT id, user_id FROM public.tasks WHERE archived IS DISTINCT FROM true
    AND NOT EXISTS (SELECT 1 FROM public.tasks_sync_changes c WHERE c.owner_id=tasks.user_id AND c.task_id=tasks.id)
    ORDER BY user_id, id LOOP
    INSERT INTO public.tasks_sync_owner_revision(owner_id, revision) VALUES (r.user_id, 1)
      ON CONFLICT (owner_id) DO UPDATE SET revision = public.tasks_sync_owner_revision.revision + 1
      RETURNING revision INTO next_rev;
    INSERT INTO public.tasks_sync_changes(owner_id, task_id, revision) VALUES (r.user_id, r.id, next_rev)
      ON CONFLICT (owner_id, task_id) DO UPDATE SET revision = EXCLUDED.revision;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.tasks_sync_append(p_owner uuid, target_task_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE next_rev bigint;
BEGIN
  IF p_owner IS NULL OR target_task_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p_owner) THEN RETURN; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text, 0));
  INSERT INTO public.tasks_sync_owner_revision(owner_id, revision) VALUES (p_owner, 1)
    ON CONFLICT(owner_id) DO UPDATE SET revision=public.tasks_sync_owner_revision.revision+1
    RETURNING revision INTO next_rev;
  INSERT INTO public.tasks_sync_changes(owner_id, task_id, revision) VALUES(p_owner, target_task_id, next_rev)
    ON CONFLICT(owner_id, task_id) DO UPDATE SET revision=EXCLUDED.revision;
END $$;

CREATE OR REPLACE FUNCTION public.tasks_sync_record_task() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    PERFORM public.tasks_sync_append(OLD.user_id, OLD.id);
  ELSIF TG_OP='INSERT' THEN
    PERFORM public.tasks_sync_append(NEW.user_id, NEW.id);
  ELSIF OLD.id IS DISTINCT FROM NEW.id OR OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    PERFORM public.tasks_sync_append(OLD.user_id, OLD.id);
    PERFORM public.tasks_sync_append(NEW.user_id, NEW.id);
  ELSIF OLD IS DISTINCT FROM NEW THEN
    PERFORM public.tasks_sync_append(NEW.user_id, NEW.id);
  END IF;
  IF TG_OP <> 'DELETE' THEN RETURN NEW; END IF;
  RETURN OLD;
END $$;

CREATE OR REPLACE FUNCTION public.tasks_sync_record_child() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE old_parent uuid; new_parent uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_parent := OLD.task_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_parent := NEW.task_id; END IF;
  -- A move affects both cards. A same-parent edit needs one revision.
  IF old_parent IS NOT NULL AND old_parent IS DISTINCT FROM new_parent THEN
    PERFORM public.tasks_sync_append(t.user_id, old_parent) FROM public.tasks t WHERE t.id=old_parent;
  END IF;
  IF new_parent IS NOT NULL THEN
    PERFORM public.tasks_sync_append(t.user_id, new_parent) FROM public.tasks t WHERE t.id=new_parent;
  END IF;
  RETURN NULL; -- AFTER trigger
END $$;

CREATE OR REPLACE FUNCTION public.tasks_sync_record_tag() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD.name IS DISTINCT FROM NEW.name OR OLD.color IS DISTINCT FROM NEW.color) THEN
    PERFORM public.tasks_sync_append(t.user_id, j.task_id)
      FROM public.task_tags j JOIN public.tasks t ON t.id=j.task_id
      WHERE j.tag_id=NEW.id AND t.user_id=NEW.user_id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS tasks_sync_record_task ON public.tasks;
CREATE TRIGGER tasks_sync_record_task AFTER INSERT OR UPDATE OR DELETE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.tasks_sync_record_task();
DROP TRIGGER IF EXISTS tasks_sync_record_subtask ON public.subtasks;
CREATE TRIGGER tasks_sync_record_subtask AFTER INSERT OR UPDATE OR DELETE ON public.subtasks
  FOR EACH ROW EXECUTE FUNCTION public.tasks_sync_record_child();
DROP TRIGGER IF EXISTS tasks_sync_record_task_tag ON public.task_tags;
CREATE TRIGGER tasks_sync_record_task_tag AFTER INSERT OR UPDATE OR DELETE ON public.task_tags
  FOR EACH ROW EXECUTE FUNCTION public.tasks_sync_record_child();
DROP TRIGGER IF EXISTS tasks_sync_record_tag ON public.tags;
CREATE TRIGGER tasks_sync_record_tag AFTER UPDATE OF name, color ON public.tags
  FOR EACH ROW EXECUTE FUNCTION public.tasks_sync_record_tag();

CREATE OR REPLACE FUNCTION public.tasks_sync_changes(p_expected_owner uuid, p_after_revision bigint, p_limit integer DEFAULT 200)
RETURNS TABLE(revision bigint, task_id uuid, present boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_expected_owner IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'account mismatch'; END IF;
  IF p_after_revision < 0 THEN RAISE EXCEPTION 'invalid revision cursor'; END IF;
  RETURN QUERY SELECT c.revision, c.task_id,
    EXISTS (SELECT 1 FROM public.tasks t WHERE t.id=c.task_id AND t.user_id=auth.uid() AND t.archived IS DISTINCT FROM true)
    FROM public.tasks_sync_changes c WHERE c.owner_id=auth.uid() AND c.revision>p_after_revision
    ORDER BY c.revision LIMIT LEAST(GREATEST(p_limit,1),200);
END $$;

REVOKE ALL ON FUNCTION public.tasks_sync_record_task() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tasks_sync_record_child() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tasks_sync_record_tag() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tasks_sync_append(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tasks_sync_changes(uuid, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tasks_sync_changes(uuid, bigint, integer) TO authenticated;
COMMIT;
