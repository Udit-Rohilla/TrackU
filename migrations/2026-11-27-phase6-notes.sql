-- ============================================================
--  TrackU — Phase 6a migration: Notes (27 Nov 2026)
--  Run once in Supabase → SQL Editor, BEFORE using the Notes page.
--  Safe to re-run. All-or-nothing: if any step fails, nothing is changed.
--  Creates note_folders, notes, note_tags. List and vault columns are included
--  now so phases 6b/6c need no schema change. vault_keys and the image bucket
--  come later (6c / 6d).
-- ============================================================

BEGIN;

-- ── 1. Folders ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS note_folders (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  parent_id  UUID        REFERENCES note_folders(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL DEFAULT 'Untitled folder',
  icon       TEXT,                               -- emoji, e.g. '📁'
  color      TEXT,                               -- hex, e.g. '#7C3AED'
  kind       TEXT        NOT NULL DEFAULT 'docs',
  fields     JSONB       NOT NULL DEFAULT '[]'::jsonb,   -- list schema (6b)
  view       JSONB       NOT NULL DEFAULT '{}'::jsonb,   -- layout / sort / filters (6b)
  position   DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'note_folders_kind_check') THEN
    ALTER TABLE note_folders ADD CONSTRAINT note_folders_kind_check CHECK (kind IN ('docs', 'list', 'vault'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'note_folders_not_own_parent') THEN
    ALTER TABLE note_folders ADD CONSTRAINT note_folders_not_own_parent CHECK (parent_id IS NULL OR parent_id <> id);
  END IF;
END $$;

-- ── 2. Notes ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notes (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  folder_id   UUID        REFERENCES note_folders(id) ON DELETE SET NULL,
  kind        TEXT        NOT NULL DEFAULT 'doc',
  title       TEXT        NOT NULL DEFAULT '',
  content     JSONB,                              -- Tiptap JSON (docs / entry bodies)
  plain_text  TEXT        NOT NULL DEFAULT '',    -- for previews and search
  props       JSONB       NOT NULL DEFAULT '{}'::jsonb,  -- list field values (6b)
  pinned      BOOLEAN     NOT NULL DEFAULT false,
  task_id     UUID        REFERENCES tasks(id) ON DELETE SET NULL,
  -- Vault (6c): only these are filled for secrets, never title/content/plain_text.
  ciphertext  TEXT,
  iv          TEXT,
  enc_version SMALLINT,
  deleted_at  TIMESTAMPTZ,                        -- soft delete (Trash)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notes_kind_check') THEN
    ALTER TABLE notes ADD CONSTRAINT notes_kind_check CHECK (kind IN ('doc', 'entry', 'secret'));
  END IF;
  -- A secret never carries readable text.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notes_secret_no_plaintext') THEN
    ALTER TABLE notes ADD CONSTRAINT notes_secret_no_plaintext CHECK (
      kind <> 'secret' OR (title = '' AND content IS NULL AND plain_text = '' AND props = '{}'::jsonb)
    );
  END IF;
END $$;

-- Full-text search over docs and entries only (secrets stay empty).
ALTER TABLE notes ADD COLUMN IF NOT EXISTS search_vector tsvector
  GENERATED ALWAYS AS (
    CASE WHEN kind = 'secret' THEN NULL
         ELSE setweight(to_tsvector('simple', coalesce(title, '')), 'A')
           || setweight(to_tsvector('simple', coalesce(plain_text, '')), 'B')
    END
  ) STORED;

-- ── 3. Note ↔ tag junction (reuses the tasks' tags table) ──
CREATE TABLE IF NOT EXISTS note_tags (
  note_id UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag_id  UUID NOT NULL REFERENCES tags(id)  ON DELETE CASCADE,
  PRIMARY KEY (note_id, tag_id)
);

-- ── 4. Indexes ─────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_note_folders_user   ON note_folders (user_id, parent_id, position);
CREATE INDEX IF NOT EXISTS idx_notes_user_folder   ON notes (user_id, folder_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notes_user_updated  ON notes (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_user_pinned   ON notes (user_id) WHERE pinned AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notes_user_deleted  ON notes (user_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notes_search        ON notes USING gin (search_vector);
CREATE INDEX IF NOT EXISTS idx_note_tags_tag       ON note_tags (tag_id);

-- ── 5. updated_at triggers ─────────────────────────────────
CREATE OR REPLACE FUNCTION notes_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS note_folders_set_updated_at ON note_folders;
CREATE TRIGGER note_folders_set_updated_at BEFORE UPDATE ON note_folders
  FOR EACH ROW EXECUTE FUNCTION notes_touch_updated_at();

DROP TRIGGER IF EXISTS notes_set_updated_at ON notes;
CREATE TRIGGER notes_set_updated_at BEFORE UPDATE ON notes
  FOR EACH ROW EXECUTE FUNCTION notes_touch_updated_at();

-- ── 6. Row Level Security: each user touches only their own rows ──
ALTER TABLE note_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE notes        ENABLE ROW LEVEL SECURITY;
ALTER TABLE note_tags    ENABLE ROW LEVEL SECURITY;

-- "Is this folder mine?" — SECURITY DEFINER so the folders policy can check a
-- parent folder without re-entering its own policy (infinite recursion).
CREATE OR REPLACE FUNCTION notes_owns_folder(fid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.note_folders WHERE id = fid AND user_id = auth.uid())
$$;
REVOKE ALL ON FUNCTION notes_owns_folder(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notes_owns_folder(uuid) TO authenticated;

DROP POLICY IF EXISTS "note_folders: user owns rows" ON note_folders;
CREATE POLICY "note_folders: user owns rows" ON note_folders FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (parent_id IS NULL OR notes_owns_folder(parent_id))
  );

DROP POLICY IF EXISTS "notes: user owns rows" ON notes;
CREATE POLICY "notes: user owns rows" ON notes FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (folder_id IS NULL OR notes_owns_folder(folder_id))
    AND (task_id IS NULL OR EXISTS (
      SELECT 1 FROM tasks t WHERE t.id = notes.task_id AND t.user_id = auth.uid()))
  );

DROP POLICY IF EXISTS "note_tags: user owns rows" ON note_tags;
CREATE POLICY "note_tags: user owns rows" ON note_tags FOR ALL
  USING (
    EXISTS (SELECT 1 FROM notes n WHERE n.id = note_tags.note_id AND n.user_id = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM notes n WHERE n.id = note_tags.note_id AND n.user_id = auth.uid())
    AND EXISTS (SELECT 1 FROM tags t WHERE t.id = note_tags.tag_id AND t.user_id = auth.uid())
  );

-- ── 7. Realtime (other devices refresh) ────────────────────
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'notes') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE notes;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'note_folders') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE note_folders;
    END IF;
  END IF;
END $$;

COMMIT;

-- ============================================================
--  Check it worked (read-only — run separately after the above).
--  Expect: 3 rows, rls = true and 1 policy each; 1 trigger on note_folders
--  and on notes; has_search = true for notes.
-- ============================================================
-- SELECT c.relname AS table_name, c.relrowsecurity AS rls,
--        (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname) AS policies,
--        (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal) AS triggers,
--        EXISTS (SELECT 1 FROM information_schema.columns
--                WHERE table_name = c.relname AND column_name = 'search_vector') AS has_search
-- FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public' AND c.relname IN ('note_folders', 'notes', 'note_tags')
-- ORDER BY 1;
