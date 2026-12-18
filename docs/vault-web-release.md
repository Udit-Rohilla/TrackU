# Vault website release

18 December 2026 · base 838c94b · TrackU web

The release keeps the single-use tab restoration fix and the deployed task board. AppShell, MobileTabBar and VaultPage provide the Vault route. Vault components and libraries handle the shared lock, recovery requests, encrypted storage and sync. NotesPage, NoteEditor, useNotes, noteSync, noteTables and noteText support safe moves, table content and incremental reads with fallback. The SettingsPage support panel remains gated by VITE_VAULT_SUPPORT. No account is elevated.

The isolated production build and scoped Vault lint passed. The web suite passed 26 checks with two interop checks covered by the separate three-test Swift run. The release uses the existing public Supabase configuration. No backend secrets, migrations or server code ship with this change.

After Vercel deploys, run node scripts/check-live-vault.mjs --wait and verify signed-in unlock with a dummy item on both clients. The public check verifies routing and code delivery only. Roll back by promoting the previous deployment while preserving server data and encrypted client storage.
