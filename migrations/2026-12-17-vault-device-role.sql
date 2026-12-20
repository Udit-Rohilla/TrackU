-- Apply once after owner-sync-control. No login, password, membership or client grant.
BEGIN;
CREATE ROLE tracku_vault_device NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA vault_private TO tracku_vault_device;

-- No direct access to Auth tables. The server sets both values locally inside
-- each transaction after verifying the JWT. This role is server-only.
CREATE FUNCTION vault_private.device_session_live() RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM auth.sessions
    WHERE user_id = nullif(current_setting('tracku.account',true),'')::uuid
      AND id = nullif(current_setting('tracku.session',true),'')::uuid
  )
$$;
REVOKE ALL ON FUNCTION vault_private.device_session_live() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION vault_private.device_session_live() TO tracku_vault_device;

GRANT SELECT(owner_id,vault_id,key_revision,recovery_pub,recovery_used,sync_paused),
  INSERT(owner_id,vault_id,recovery_pub,wrapped_key,wrapped_proof),
  UPDATE(recovery_used) ON vault_private.vaults TO tracku_vault_device;
GRANT SELECT, INSERT, UPDATE ON vault_private.setup_requests TO tracku_vault_device;
GRANT SELECT, INSERT, DELETE ON vault_private.requests TO tracku_vault_device;
GRANT SELECT, INSERT ON vault_private.devices TO tracku_vault_device;
GRANT SELECT, INSERT, UPDATE(device_id,proof_type,key_revision,verified_at,expires_at)
  ON vault_private.sessions TO tracku_vault_device;
GRANT INSERT ON vault_private.access_events TO tracku_vault_device;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['vaults','devices','access_events','setup_requests','sessions','requests'] LOOP
    EXECUTE format(
      'CREATE POLICY device_scope ON vault_private.%I FOR ALL TO tracku_vault_device
       USING (owner_id = nullif(current_setting(''tracku.account'',true),'''')::uuid)
       WITH CHECK (owner_id = nullif(current_setting(''tracku.account'',true),'''')::uuid)',relation);
  END LOOP;
END $$;
COMMIT;
