-- Apply after owner-requests. No owner provisioned. Cloud Vault sync only.
BEGIN;
ALTER TABLE vault_private.vaults
  ADD COLUMN IF NOT EXISTS sync_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sync_revision bigint NOT NULL DEFAULT 0 CHECK(sync_revision BETWEEN 0 AND 9007199254740991);

CREATE TABLE admin_private.sync_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor uuid NOT NULL, subject uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('inspect','pause','resume')),
  purpose text NOT NULL CHECK (purpose IN ('lost_device','security_review','user_request')),
  paused boolean NOT NULL, revision bigint NOT NULL,
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX sync_audit_subject ON admin_private.sync_audit(subject,id DESC);
REVOKE ALL ON admin_private.sync_audit FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE admin_private.sync_audit_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER sync_audit_immutable BEFORE UPDATE OR DELETE ON admin_private.sync_audit
FOR EACH ROW EXECUTE FUNCTION admin_private.reject_audit_mutation();

CREATE FUNCTION public.owner_vault_sync_control(p_account uuid,p_action text,p_purpose text,p_revision bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE caller uuid := admin_private.support_actor(true); paused boolean; rev bigint;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('inspect','pause','resume')
     OR p_purpose IS NULL OR p_purpose NOT IN ('lost_device','security_review','user_request')
     OR p_account IS NULL OR p_account=caller
     OR EXISTS (SELECT 1 FROM admin_private.admin_allowlist WHERE user_id=p_account)
  THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;

  SELECT v.sync_paused,v.sync_revision INTO paused,rev FROM vault_private.vaults v
    WHERE v.owner_id=p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
  IF p_action <> 'inspect' THEN
    IF p_revision IS DISTINCT FROM rev OR paused=(p_action='pause') THEN
      RAISE EXCEPTION 'Refresh the account status first';
    END IF;
    paused := p_action='pause';
    rev := rev+1;
    UPDATE vault_private.vaults SET sync_paused=paused,sync_revision=rev WHERE owner_id=p_account;
    IF paused THEN
      UPDATE vault_private.sessions SET revoked_at=clock_timestamp()
        WHERE owner_id=p_account AND revoked_at IS NULL;
      DELETE FROM vault_private.requests WHERE owner_id=p_account;
    END IF;
  END IF;
  INSERT INTO admin_private.sync_audit(actor,subject,action,purpose,paused,revision)
    VALUES(caller,p_account,p_action,p_purpose,paused,rev);
  RETURN jsonb_build_object('paused',paused,'revision',rev);
END $$;

CREATE FUNCTION public.my_vault_sync_activity()
RETURNS TABLE(action text,purpose text,paused boolean,happened_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE caller uuid := admin_private.support_actor(false);
BEGIN
  RETURN QUERY SELECT a.action,a.purpose,a.paused,a.happened_at FROM admin_private.sync_audit a
    WHERE a.subject=caller ORDER BY a.id DESC LIMIT 50;
END $$;
REVOKE ALL ON FUNCTION public.owner_vault_sync_control(uuid,text,text,bigint),public.my_vault_sync_activity()
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.owner_vault_sync_control(uuid,text,text,bigint),public.my_vault_sync_activity()
  TO authenticated;

CREATE OR REPLACE FUNCTION vault_private.require_grant(p_vault uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $grant$
DECLARE
  caller uuid := auth.uid();
  sid text := auth.jwt() ->> 'session_id';
  checked_at timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF caller IS NULL OR sid IS NULL OR
     COALESCE(auth.jwt() ->> 'aal', '') NOT IN ('aal1','aal2') THEN
    RAISE EXCEPTION 'Vault access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM 1
  FROM vault_private.vaults v
  JOIN vault_private.sessions s ON s.owner_id = v.owner_id AND s.key_revision = v.key_revision
  JOIN vault_private.devices d ON d.owner_id = s.owner_id AND d.device_id = s.device_id
  JOIN auth.sessions a ON a.id = s.session_id AND a.user_id = s.owner_id
  WHERE NOT v.sync_paused AND v.owner_id = caller AND v.vault_id = p_vault AND s.session_id::text = sid
    AND s.proof_type IN ('device','recovery')
    AND s.verified_at <= checked_at AND s.verified_at > checked_at - interval '15 minutes'
    AND s.expires_at > checked_at AND s.revoked_at IS NULL AND d.revoked_at IS NULL
  FOR SHARE OF v, s, d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vault access denied' USING ERRCODE = '42501';
  END IF;
END;
$grant$;
REVOKE ALL ON FUNCTION vault_private.require_grant(uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
