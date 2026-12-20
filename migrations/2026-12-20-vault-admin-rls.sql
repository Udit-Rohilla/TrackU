-- Applied as the final step of the initial Vault transaction.
-- Only the security-definer routines operate on these private tables.
BEGIN;
ALTER TABLE admin_private.admin_allowlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.admin_access_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.support_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.support_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.sync_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.vault_recovery_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.vault_recovery_events ENABLE ROW LEVEL SECURITY;
COMMIT;
