\set ON_ERROR_STOP on
\ir ../migrations/2026-12-17-vault-device-role.sql
\ir ../migrations/2026-12-17-vault-pairing.sql
BEGIN;
INSERT INTO auth.users(id) VALUES ('00000000-0000-4000-8000-000000000071'),('00000000-0000-4000-8000-000000000072');
INSERT INTO auth.sessions(id,user_id) VALUES ('00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000071');
INSERT INTO vault_private.vaults(owner_id,vault_id) SELECT id,id FROM auth.users WHERE id::text LIKE '%007_';
SET LOCAL ROLE tracku_vault_device;
DO $$ BEGIN
  ASSERT NOT has_table_privilege(current_user,'vault_private.items','SELECT');
  ASSERT NOT has_table_privilege(current_user,'vault_private.access_events','DELETE');
  ASSERT NOT has_column_privilege(current_user,'vault_private.sessions','revoked_at','UPDATE');
  ASSERT NOT vault_private.device_session_live();
  ASSERT NOT EXISTS(SELECT owner_id FROM vault_private.vaults);
  PERFORM set_config('tracku.account','00000000-0000-4000-8000-000000000071',true);
  PERFORM set_config('tracku.session','00000000-0000-4000-8000-000000000071',true);
  ASSERT vault_private.device_session_live();
  ASSERT vault_private.pair_session_live('00000000-0000-4000-8000-000000000071');
  ASSERT NOT vault_private.pair_session_live('00000000-0000-4000-8000-000000000072');
  ASSERT has_column_privilege(current_user,'vault_private.requests','delivery','UPDATE');
  ASSERT NOT has_column_privilege(current_user,'vault_private.requests','pub','UPDATE');
  ASSERT NOT has_function_privilege('authenticated','vault_private.pair_session_live(uuid)','EXECUTE');
  ASSERT (SELECT count(owner_id) FROM vault_private.vaults)=1;
  PERFORM vault_id FROM vault_private.vaults FOR UPDATE;
  PERFORM set_config('tracku.session','00000000-0000-4000-8000-000000000072',true);
  ASSERT NOT vault_private.device_session_live();
END $$;
ROLLBACK;
