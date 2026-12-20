# Vault website release

18 December 2026 · base 838c94b · TrackU web

The release keeps the single-use tab restoration fix and the deployed task board. AppShell, MobileTabBar and VaultPage provide the Vault route. Vault components and libraries handle the shared lock, recovery requests, encrypted storage and sync. NotesPage, NoteEditor, useNotes, noteSync, noteTables and noteText support safe moves, table content and incremental reads with fallback. The SettingsPage support panel remains gated by VITE_VAULT_SUPPORT. No account is elevated.

The isolated production build and scoped Vault lint passed. The web suite passed 26 checks with two interop checks covered by the separate three-test Swift run. The release uses the existing public Supabase configuration. No backend secrets, migrations or server code ship with this change.

After Vercel deploys, run node scripts/check-live-vault.mjs --wait and verify signed-in unlock with a dummy item on both clients. The public check verifies routing and code delivery only. Roll back by promoting the previous deployment while preserving server data and encrypted client storage.

## 2026-12-18 · Vault browsing and editing

src/components/VaultCollections.jsx groups favourites under Pinned, uses folder filters, keeps secret values out of search and places Save above a scrolling editor. Secure notes can be blank. src/lib/vaultShared.js seeds Personal, Work and Travel only on creation. tests/vaultReplica.test.mjs covers sync of blank and partial pinned notes. The development checkout also tests creation versus subsequent unlock in tests/vaultLock.test.mjs. Local web builds and sync tests passed. Mobile keyboard behaviour still needs device verification. No schema change or deployment.
