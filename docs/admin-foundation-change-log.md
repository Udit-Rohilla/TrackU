# Admin foundation change log

## 2026-12-12

- Added `migrations/2026-12-12-admin-foundation.sql`: an initially empty UUID allowlist in a private schema, a client-inaccessible append-only audit table, and one no-argument RPC that returns only the caller's boolean status after checking `auth.uid()` and AAL2. Successful checks are logged in the same transaction; audit insertion failure aborts the RPC.
- The migration does not assign identities or provide data access, impersonation, or decryption. Application roles cannot read or mutate either table; only `authenticated` can execute the status RPC.
- Added `docs/admin-foundation-rollback.sql` for disabling the status check, plus `scripts/check-admin-foundation.py` for runnable static contract and synthetic authorization checks.

### Risk and rollback

This adds a narrowly scoped authenticated RPC and private tables; a deployment mistake could expose an incorrect boolean status or block a legitimate check if audit insertion fails. The allowlist starts empty, so no user is an administrator by this migration. The paired rollback SQL disables the status RPC and preserves both the audit and membership records.

## 2026-12-15 · Owner review of cloud Vault session requests

Pending migration `migrations/2026-12-15-owner-requests.sql` follows admin-foundation and vault-sync. Owner allowlist is unchanged. No user is elevated. A signed-in cloud Vault user can explicitly request or cancel help for 30 minutes. Listing and deciding require an allowlisted owner, a separate user, AAL2 and a live session created in the past five minutes. Owner actions recheck eligibility in PostgreSQL. The request fixes the target, scope and purpose. A single transaction writes each decision and its audit entry. The in-app history exposes reviews and decisions to the affected user. This does not deliver an external notification.

`src/pages/SettingsPage.jsx` mounts `src/components/settings/VaultSupport.jsx` and `OwnerConsole.jsx` only with VITE_VAULT_SUPPORT=true. This build flag controls visibility only. Default and opt-in builds, scoped ESLint, existing admin foundation checks and shell syntax passed. `tests/owner-requests.sql` runs via `scripts/test-tracku-postgres.sh` in a disposable database. Local initdb failed at shared memory allocation so database behavior is unverified. Leave disabled pending successful DB tests, schema compatibility and real session verification. To roll back, disable the build flag and revoke authenticated execution of the four public request functions, retaining history.

This stage only revokes existing unexpired cloud sync grants after a user request. It cannot prevent re-enrollment, revoke Auth sessions, unlock local files, recover keys or disclose Vault contents. No paid dependencies, deployment, client service key or owner credentials.

## Owner Vault sync control · main base 2a44bdb

Pending migration migrations/2026-12-15-owner-sync-control.sql follows owner-requests. A verified owner can check pause status by exact non-admin account UUID, pause sync, or resume with a matching revision and a reason. Changes lock the Vault row, invalidate grants and pending proofs on pause, and record successful actions in a private append-only history. Resume requires fresh grants. User activity appears under Settings when enabled. No Auth account or offline device changes, plaintext access, owner enrollment or recovery.

Changed server/vaultPostgres.mjs, src/components/settings/{OwnerConsole,OwnerSyncControl,VaultSupport}.jsx, tests/{vaultPostgres.test.mjs,owner-sync-control.sql}, scripts/test-tracku-postgres.sh. Verified SQLite-backed adapter and query checks, scoped ESLint and default and opt-in builds. PostgreSQL initdb blocked by shared memory permissions. SQL privilege, rollback, locking and real session behavior remain unverified. Do not enable the build flag until the database suite passes. To disable, remove the flag and revoke authenticated execution of owner_vault_sync_control, preserving audit history and existing pauses. Do not revert the access predicate with paused accounts.
