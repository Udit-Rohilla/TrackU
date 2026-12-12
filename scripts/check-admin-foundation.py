#!/usr/bin/env python3
"""Static contract checks and synthetic authorization cases for admin foundation."""
from pathlib import Path

sql = (Path(__file__).resolve().parents[1] / "migrations/2026-12-12-admin-foundation.sql").read_text()
rollback = (Path(__file__).resolve().parents[1] / "docs/admin-foundation-rollback.sql").read_text()

required = [
    "REFERENCES auth.users(id)",
    "REVOKE ALL ON TABLE admin_private.admin_allowlist",
    "REVOKE ALL ON TABLE admin_private.admin_access_audit",
    "BEFORE UPDATE OR DELETE ON admin_private.admin_access_audit",
    "SECURITY DEFINER",
    "SET search_path = ''",
    "auth.uid()",
    "auth.jwt() ->> 'aal' IS DISTINCT FROM 'aal2'",
    "GRANT EXECUTE ON FUNCTION public.check_my_admin_status() TO authenticated",
    "INSERT INTO admin_private.admin_access_audit",
    "RETURNS boolean",
    "BEGIN;",
    "COMMIT;",
]
for fragment in required:
    assert fragment in sql, f"missing SQL contract: {fragment}"
assert "INSERT INTO admin_private.admin_allowlist" not in sql, "migration must not assign admins"
assert "UPDATE admin_private.admin_access_audit" not in sql
assert "DELETE FROM admin_private.admin_access_audit" not in sql
for fragment in ("REVOKE ALL ON FUNCTION public.check_my_admin_status()",
                 "DROP FUNCTION IF EXISTS public.check_my_admin_status()"):
    assert fragment in rollback, f"rollback is missing: {fragment}"
assert "DROP TABLE" not in rollback and "DROP SCHEMA" not in rollback, "rollback must retain admin and audit history"


def check(uid, aal, allowlisted, audit_writable=True):
    """Synthetic model of RPC: exceptions from audit must prevent a true result."""
    if uid is None or aal != "aal2":
        return False
    if allowlisted:
        if not audit_writable:
            raise RuntimeError("audit insert failed")
        return True
    return False


assert check(None, "aal2", True) is False                 # anonymous
assert check("ordinary", "aal2", False) is False          # ordinary user
assert check("listed", "aal1", True) is False             # insufficient assurance
assert check("revoked", "aal2", False) is False            # revoked allowlist membership
assert check("listed", "aal2", True) is True               # allowlisted AAL2
try:
    check("listed", "aal2", True, audit_writable=False)    # fail closed on audit failure
except RuntimeError:
    pass
else:
    raise AssertionError("audit failure must prevent admin result")

print("admin foundation static and synthetic checks passed")
