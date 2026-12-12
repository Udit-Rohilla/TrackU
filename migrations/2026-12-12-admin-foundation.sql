-- Minimal admin foundation. The allowlist intentionally starts empty.
-- No admin data access, impersonation, or decryption capability is provided.
BEGIN;

CREATE SCHEMA IF NOT EXISTS admin_private;
REVOKE ALL ON SCHEMA admin_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE admin_private.admin_allowlist (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_private.admin_access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  event text NOT NULL CHECK (event = 'admin_status_checked'),
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE admin_private.admin_allowlist FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE admin_private.admin_access_audit FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE admin_private.admin_access_audit_id_seq FROM PUBLIC, anon, authenticated, service_role;

-- Audit rows are append-only even for privileged application roles.
CREATE FUNCTION admin_private.reject_audit_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'admin audit is append-only';
END;
$$;

CREATE TRIGGER admin_access_audit_append_only
BEFORE UPDATE OR DELETE ON admin_private.admin_access_audit
FOR EACH ROW EXECUTE FUNCTION admin_private.reject_audit_mutation();

CREATE FUNCTION public.check_my_admin_status()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller_id uuid := auth.uid();
  is_admin boolean := false;
BEGIN
  IF caller_id IS NULL OR auth.jwt() ->> 'aal' IS DISTINCT FROM 'aal2' THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM admin_private.admin_allowlist a WHERE a.user_id = caller_id
  ) INTO is_admin;

  IF is_admin THEN
    -- The result is not returned if audit insertion fails; transaction is atomic.
    INSERT INTO admin_private.admin_access_audit (user_id, event)
    VALUES (caller_id, 'admin_status_checked');
  END IF;

  RETURN is_admin;
END;
$$;

REVOKE ALL ON FUNCTION public.check_my_admin_status() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.check_my_admin_status() TO authenticated;

COMMENT ON FUNCTION public.check_my_admin_status() IS
  'Returns only the caller admin flag after AAL2; logs successful checks atomically.';

COMMIT;
