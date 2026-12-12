# TrackU changes, 12 December 2026

Web main at 2fc9c9a and iOS test/ios-core at f663d36. Local changes only. Preserve the unrelated table editor work.

## Database ownership

SCHEMA.sql and migrations/2026-12-12-child-row-ownership.sql check both ends of task tags and check the parent task for subtasks, time logs and recurring history. This affects RLS clients. Privileged processes must also maintain valid ownership. scripts/test-child-row-ownership.py exercises the policy expressions from both files using synthetic SQLite fixtures. It also checks the four aggregate mismatch counts returned by migrations/2026-12-12-child-row-ownership-preflight.sql.

## Notes list

migrations/2026-12-12-notes-incremental-sync.sql tracks the latest revision per owner and note, including removals. Each owner has a transactional counter. Pin, move, trash, restore and delete are tracked independently of the edit date. This migration blocks writes to notes during the initial backfill. Measure lock time on a representative staging copy. Deleted IDs are retained for offline devices. A future retention policy must include a cursor reset mechanism.

src/hooks/useNotes.js and src/lib/noteSync.js page through changes and request only visible changed metadata. Web cursors last for the lifetime of the cached list. Reloads bootstrap again. iOS persists cursors with its snapshot. Older deployments fall back to a paged full list. Folders and tasks keep their previous refresh behaviour. No Vault content is transferred.

## Verification and release

- Seven Node tests passed including tests/noteSync.test.mjs. Targeted ESLint and the Vite build passed. The 10,000-note case is simulated and measures rows requested, not live latency.
- See admin-foundation-change-log.md for the empty admin allowlist, MFA and audit checks. scripts/check-admin-foundation.py passed locally.
- scripts/test-tracku-postgres.sh loads SCHEMA.sql, tests/linked-ownership.sql and tests/notes-admin.sql in a disposable cluster. Local initdb was blocked by shared-memory permissions. PostgreSQL RLS, triggers, audit failure handling and PostgREST remain unverified.
- Before deployment run the PostgreSQL suite, compare deployed policies (including other permissive policies), run the read-only preflight with visibility of all rows and investigate nonzero counts. Test with two synthetic users and devices in staging, including account switches, disconnects, stale sessions and hard deletions. Verify backups and restore before a live rollout.
- To roll back clients, restore only these sync edits. The database feed is additive. Keep its trigger active while clients depend on cursors. After a database restore clear outdated cursors and bootstrap again. Preserve previous policy definitions before migrating and review any policy rollback for renewed cross-account risk. The admin rollback disables the check without removing audit records.
