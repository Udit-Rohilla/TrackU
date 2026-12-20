#!/bin/bash
# Only creates a new temporary database, never uses an existing cluster.
set -euo pipefail
cd "$(dirname "$0")/.."
unset PGDATABASE PGUSER PGHOST PGHOSTADDR PGPORT PGSERVICE PGSERVICEFILE PGOPTIONS
tmp=$(mktemp -d /tmp/tracku-test.XXXXXXXX)
cleanup() {
  if [ -f "$tmp/db/postmaster.pid" ]; then pg_ctl -D "$tmp/db" -m fast -w stop || return; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
initdb --no-locale -E UTF8 -A trust -U postgres -D "$tmp/db" >/dev/null
pg_ctl -D "$tmp/db" -l "$tmp/log" -o "-k $tmp -c listen_addresses='' -c wal_level=logical" -w start
psql -X -h "$tmp" -d postgres -U postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE PUBLICATION supabase_realtime;
\i SCHEMA.sql
\i migrations/2026-12-12-child-row-ownership.sql
\i migrations/2026-12-12-child-row-ownership.sql
\i tests/linked-ownership.sql
\i tests/notes-admin.sql
\i tests/tasks-sync.sql
\i tests/vault-sync.sql
\i tests/owner-requests.sql
\i tests/owner-sync-control.sql
\i tests/vault-device-role.sql
\i tests/vault-shared-lock.sql
\i tests/vault-recovery.sql
\i migrations/2026-12-20-vault-admin-rls.sql
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT FROM pg_class WHERE relnamespace IN ('admin_private'::regnamespace,'vault_private'::regnamespace)
   AND relkind='r' AND NOT relrowsecurity);
END $$;
SQL
