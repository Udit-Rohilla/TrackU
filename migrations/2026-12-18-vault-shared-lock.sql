-- Apply after vault-device-role and owner-sync-control. No user credentials or logins created.
BEGIN;
CREATE ROLE tracku_vault_lock NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
ALTER TABLE vault_private.vaults ADD COLUMN lock_version uuid;
ALTER TABLE vault_private.sessions
  DROP CONSTRAINT sessions_proof_type_check,
  ADD CONSTRAINT sessions_proof_type_check CHECK(proof_type IN ('device','recovery','shared')),
  ADD COLUMN lock_version uuid,
  ADD COLUMN refresh_hash bytea CHECK(octet_length(refresh_hash)=32);
CREATE TABLE vault_private.shared_locks (
  owner_id uuid PRIMARY KEY REFERENCES vault_private.vaults(owner_id) ON DELETE CASCADE,
  box bytea NOT NULL CHECK(octet_length(box)=92),
  version uuid NOT NULL,
  failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 100),
  retry_at bigint NOT NULL DEFAULT 0
);
ALTER TABLE vault_private.shared_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vault_private.shared_locks FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA vault_private TO tracku_vault_lock;
CREATE OR REPLACE FUNCTION vault_private.device_session_live() RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
 SELECT EXISTS (
   SELECT FROM auth.sessions
   WHERE user_id=nullif(current_setting('tracku.account',true),'')::uuid
     AND id=nullif(current_setting('tracku.session',true),'')::uuid
     AND (not_after IS NULL OR not_after>clock_timestamp())
 )
$$;
GRANT EXECUTE ON FUNCTION vault_private.device_session_live() TO tracku_vault_lock;
GRANT SELECT,INSERT,UPDATE ON vault_private.shared_locks TO tracku_vault_lock;
GRANT SELECT(owner_id,vault_id,key_revision,sync_paused,lock_version), INSERT(owner_id,vault_id),
  UPDATE(lock_version) ON vault_private.vaults TO tracku_vault_lock;
GRANT SELECT(lock_version) ON vault_private.vaults TO tracku_vault_device;
GRANT SELECT,INSERT,DELETE,UPDATE(proof_type,device_id,key_revision,verified_at,expires_at,refresh_hash,lock_version)
  ON vault_private.sessions TO tracku_vault_lock;
GRANT SELECT(owner_id,device_id,revoked_at) ON vault_private.devices TO tracku_vault_lock;
GRANT SELECT(owner_id,item_id,item_revision,envelope) ON vault_private.items TO tracku_vault_lock;
GRANT SELECT(owner_id),DELETE ON vault_private.requests TO tracku_vault_lock;
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['vaults','shared_locks','sessions','devices','items','requests'] LOOP
    EXECUTE format(
      'CREATE POLICY shared_scope ON vault_private.%I FOR ALL TO tracku_vault_lock
       USING (owner_id = nullif(current_setting(''tracku.account'',true),'''')::uuid)
       WITH CHECK (owner_id = nullif(current_setting(''tracku.account'',true),'''')::uuid)',relation);
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION vault_private.require_grant(p_vault uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $grant$
DECLARE caller uuid := auth.uid(); sid text := auth.jwt()->>'session_id';
  checked_at timestamptz := clock_timestamp();
BEGIN
  IF caller IS NULL OR sid IS NULL OR COALESCE(auth.jwt()->>'aal','') NOT IN ('aal1','aal2') THEN
    RAISE EXCEPTION 'Vault access denied' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM vault_private.vaults v
  JOIN vault_private.sessions s ON s.owner_id=v.owner_id AND s.key_revision=v.key_revision
  JOIN auth.sessions a ON a.id=s.session_id AND a.user_id=s.owner_id
  WHERE v.owner_id=caller AND v.vault_id=p_vault AND NOT v.sync_paused AND s.session_id::text=sid
    AND (a.not_after IS NULL OR a.not_after>checked_at)
    AND s.verified_at<=checked_at AND s.verified_at>checked_at-interval '15 minutes'
    AND s.expires_at>checked_at AND s.revoked_at IS NULL
    AND ((v.lock_version IS NOT NULL AND s.proof_type='shared' AND s.device_id IS NULL
          AND s.lock_version=v.lock_version AND s.refresh_hash IS NOT NULL)
      OR (v.lock_version IS NULL AND s.proof_type IN ('device','recovery') AND EXISTS (
        SELECT 1 FROM vault_private.devices d WHERE d.owner_id=caller AND d.device_id=s.device_id
          AND d.revoked_at IS NULL FOR SHARE)))
  FOR SHARE OF v,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Vault access denied' USING ERRCODE='42501'; END IF;
END;
$grant$;
REVOKE ALL ON FUNCTION vault_private.require_grant(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
