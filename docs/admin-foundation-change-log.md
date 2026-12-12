# Admin foundation change log

## 2026-12-12

- Added `migrations/2026-12-12-admin-foundation.sql`: an initially empty UUID allowlist in a private schema, a client-inaccessible append-only audit table, and one no-argument RPC that returns only the caller's boolean status after checking `auth.uid()` and AAL2. Successful checks are logged in the same transaction; audit insertion failure aborts the RPC.
- The migration does not assign identities or provide data access, impersonation, or decryption. Application roles cannot read or mutate either table; only `authenticated` can execute the status RPC.
- Added `docs/admin-foundation-rollback.sql` for disabling the status check, plus `scripts/check-admin-foundation.py` for runnable static contract and synthetic authorization checks.

### Risk and rollback

This adds a narrowly scoped authenticated RPC and private tables; a deployment mistake could expose an incorrect boolean status or block a legitimate check if audit insertion fails. The allowlist starts empty, so no user is an administrator by this migration. The paired rollback SQL disables the status RPC and preserves both the audit and membership records.
