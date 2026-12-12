-- Disable the public status entrypoint while retaining the allowlist and audit history.
BEGIN;
REVOKE ALL ON FUNCTION public.check_my_admin_status() FROM PUBLIC, anon, authenticated, service_role;
DROP FUNCTION IF EXISTS public.check_my_admin_status();
COMMIT;
