-- Follows vault-device-role. Store only short-lived encrypted deliveries.
BEGIN;
ALTER TABLE vault_private.requests
  ADD COLUMN IF NOT EXISTS delivery bytea CHECK (octet_length(delivery)=189),
  ADD COLUMN IF NOT EXISTS credentials bytea CHECK (octet_length(credentials) IN (122,182)),
  ADD COLUMN IF NOT EXISTS approval_session uuid,
  ADD COLUMN IF NOT EXISTS paired_device uuid,
  ADD COLUMN IF NOT EXISTS receipt bytea CHECK (octet_length(receipt)=32);
GRANT UPDATE(delivery,credentials,approval_session,paired_device,receipt)
  ON vault_private.requests TO tracku_vault_device;
CREATE OR REPLACE FUNCTION vault_private.pair_session_live(target uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM auth.sessions
    WHERE user_id = nullif(current_setting('tracku.account',true),'')::uuid AND id=target)
$$;
REVOKE ALL ON FUNCTION vault_private.pair_session_live(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION vault_private.pair_session_live(uuid) TO tracku_vault_device;
COMMIT;
