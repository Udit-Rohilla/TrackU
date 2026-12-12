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
SQL
