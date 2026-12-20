-- Encrypted Vault sync storage. Clients can only access it through the two
-- authenticated RPCs below; Vault and verified session provisioning stays server-side.
BEGIN;

CREATE SCHEMA IF NOT EXISTS vault_private;
REVOKE ALL ON SCHEMA vault_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS vault_private.vaults (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  vault_id uuid NOT NULL UNIQUE,
  cursor bigint NOT NULL DEFAULT 0 CHECK (cursor BETWEEN 0 AND 9007199254740991),
  UNIQUE (owner_id, vault_id)
);

CREATE TABLE IF NOT EXISTS vault_private.sessions (
  owner_id uuid NOT NULL REFERENCES vault_private.vaults(owner_id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (owner_id, session_id)
);

-- Access belongs to a verified Auth session and a specific Vault key revision.
-- No grant is backfilled. Pre-existing sessions must complete a fresh proof.
ALTER TABLE vault_private.vaults
  ADD COLUMN IF NOT EXISTS key_revision bigint NOT NULL DEFAULT 1
    CHECK (key_revision BETWEEN 1 AND 9007199254740991),
  ADD COLUMN IF NOT EXISTS recovery_pub bytea CHECK (octet_length(recovery_pub) = 65),
  ADD COLUMN IF NOT EXISTS wrapped_key bytea CHECK (octet_length(wrapped_key) = 60),
  ADD COLUMN IF NOT EXISTS wrapped_proof bytea CHECK (octet_length(wrapped_proof) BETWEEN 29 AND 512),
  ADD COLUMN IF NOT EXISTS recovery_used boolean NOT NULL DEFAULT false;
-- A setup request precedes the Vault. Keep only a commitment, never local key material.
CREATE TABLE IF NOT EXISTS vault_private.setup_requests (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  ref uuid UNIQUE NOT NULL,
  session_id uuid NOT NULL,
  commitment bytea NOT NULL CHECK (octet_length(commitment)=32),
  challenge bytea NOT NULL CHECK (octet_length(challenge)=32),
  expires bigint NOT NULL,
  completed boolean NOT NULL DEFAULT false
);
ALTER TABLE vault_private.setup_requests ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS vault_private.devices (
  owner_id uuid NOT NULL REFERENCES vault_private.vaults(owner_id) ON DELETE CASCADE,
  device_id uuid NOT NULL,
  pub bytea NOT NULL UNIQUE CHECK (octet_length(pub) = 65),
  revoked_at timestamptz,
  PRIMARY KEY (owner_id, device_id)
);
ALTER TABLE vault_private.sessions
  ADD COLUMN IF NOT EXISTS device_id uuid,
  ADD COLUMN IF NOT EXISTS proof_type text CHECK (proof_type IN ('device','recovery')),
  ADD COLUMN IF NOT EXISTS key_revision bigint,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;
CREATE TABLE IF NOT EXISTS vault_private.requests (
  ref uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES vault_private.vaults(owner_id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  key_revision bigint NOT NULL,
  pub bytea NOT NULL CHECK (octet_length(pub) = 65),
  recipient bytea CHECK (octet_length(recipient) = 65),
  approver uuid,
  challenge bytea NOT NULL UNIQUE CHECK (octet_length(challenge) = 32),
  expires bigint NOT NULL,
  CHECK (recipient IS NULL OR approver IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS vault_request_owner ON vault_private.requests(owner_id);
CREATE TABLE IF NOT EXISTS vault_private.access_events (
  event_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  device_id uuid NOT NULL,
  session_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('device','recovery','renew','revoke')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE vault_private.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_private.requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_private.access_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS vault_private.items (
  owner_id uuid NOT NULL,
  vault_id uuid NOT NULL,
  FOREIGN KEY (owner_id, vault_id) REFERENCES vault_private.vaults(owner_id, vault_id) ON DELETE CASCADE,
  item_id uuid NOT NULL,
  item_revision bigint NOT NULL CHECK (item_revision BETWEEN 1 AND 9007199254740991),
  change_seq bigint NOT NULL CHECK (change_seq BETWEEN 1 AND 9007199254740991),
  envelope bytea NOT NULL CHECK (octet_length(envelope) BETWEEN 29 AND 65536),
  PRIMARY KEY (vault_id, item_id),
  UNIQUE (vault_id, change_seq)
);


CREATE TABLE IF NOT EXISTS vault_private.mutations (
  owner_id uuid NOT NULL,
  mutation_id uuid NOT NULL,
  vault_id uuid NOT NULL,
  FOREIGN KEY (owner_id, vault_id) REFERENCES vault_private.vaults(owner_id, vault_id) ON DELETE CASCADE,
  item_id uuid NOT NULL,
  base_revision bigint NOT NULL CHECK (base_revision BETWEEN 0 AND 9007199254740991),
  envelope_sha256 bytea NOT NULL CHECK (octet_length(envelope_sha256) = 32),
  result_revision bigint NOT NULL CHECK (result_revision BETWEEN 1 AND 9007199254740991),
  PRIMARY KEY (owner_id, mutation_id)
);

ALTER TABLE vault_private.vaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_private.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_private.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_private.mutations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA vault_private FROM PUBLIC, anon, authenticated, service_role;

-- Never accept a client-supplied proof flag. Only the private verifier writes
-- these rows. A reported AAL2 alone cannot substitute for a Vault grant.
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
  WHERE v.owner_id = caller AND v.vault_id = p_vault AND s.session_id::text = sid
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

CREATE OR REPLACE FUNCTION public.vault_pull(
  p_vault uuid,
  p_after bigint,
  p_limit integer
)
RETURNS TABLE(item_id uuid, item_revision bigint, change_seq bigint, envelope bytea)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_owner uuid;
BEGIN
  IF p_vault IS NULL OR p_after IS NULL OR p_after < 0 OR p_after > 9007199254740991
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid Vault sync arguments' USING ERRCODE = '22023';
  END IF;

  v_owner := auth.uid();
  PERFORM vault_private.require_grant(p_vault);

  RETURN QUERY
    SELECT i.item_id, i.item_revision, i.change_seq, i.envelope
    FROM vault_private.items AS i
    WHERE i.vault_id = p_vault AND i.owner_id = v_owner AND i.change_seq > p_after
    ORDER BY i.change_seq
    LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.vault_push(
  p_vault uuid,
  p_item uuid,
  p_base bigint,
  p_mutation uuid,
  p_envelope bytea
)
RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_owner uuid;
  v_cursor bigint;
  v_current_revision bigint;
  v_new_revision bigint;
  v_new_cursor bigint;
  v_digest bytea;
  v_prior vault_private.mutations%ROWTYPE;
BEGIN
  v_owner := auth.uid();
  -- One Vault per owner. Serialize its writes before checking the base revision.
  SELECT v.cursor INTO v_cursor FROM vault_private.vaults AS v
  WHERE v.owner_id = v_owner AND v.vault_id = p_vault
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vault access denied' USING ERRCODE = '42501';
  END IF;
  -- Validate after locking, so a queued write observes any preceding revocation.
  PERFORM vault_private.require_grant(p_vault);

  IF p_item IS NULL OR p_base IS NULL OR p_base < 0 OR p_base > 9007199254740991
     OR p_mutation IS NULL OR p_envelope IS NULL
     OR pg_catalog.octet_length(p_envelope) < 29
     OR pg_catalog.octet_length(p_envelope) > 65536
     OR pg_catalog.get_byte(p_envelope, 0) <> 1 THEN
    RAISE EXCEPTION 'invalid Vault mutation' USING ERRCODE = '22023';
  END IF;

  v_digest := pg_catalog.sha256(p_envelope);

  SELECT m.* INTO v_prior
  FROM vault_private.mutations AS m
  WHERE m.owner_id = v_owner AND m.mutation_id = p_mutation;
  IF FOUND THEN
    IF v_prior.vault_id IS DISTINCT FROM p_vault
       OR v_prior.item_id IS DISTINCT FROM p_item
       OR v_prior.base_revision IS DISTINCT FROM p_base
       OR v_prior.envelope_sha256 IS DISTINCT FROM v_digest THEN
      RAISE EXCEPTION 'mutation ID reused with different content' USING ERRCODE = 'V0001';
    END IF;
    RETURN v_prior.result_revision;
  END IF;

  SELECT i.item_revision INTO v_current_revision
  FROM vault_private.items AS i
  WHERE i.vault_id = p_vault AND i.item_id = p_item AND i.owner_id = v_owner;
  v_current_revision := COALESCE(v_current_revision, 0);

  IF v_current_revision <> p_base THEN
    RAISE EXCEPTION 'stale Vault item revision' USING ERRCODE = 'V0001';
  END IF;
  IF v_current_revision >= 9007199254740991 OR v_cursor >= 9007199254740991 THEN
    RAISE EXCEPTION 'Vault revision limit reached' USING ERRCODE = '22003';
  END IF;

  v_new_revision := v_current_revision + 1;
  v_new_cursor := v_cursor + 1;

  UPDATE vault_private.vaults AS v
  SET cursor = v_new_cursor
  WHERE v.vault_id = p_vault AND v.owner_id = v_owner;

  INSERT INTO vault_private.items(owner_id, vault_id, item_id, item_revision, change_seq, envelope)
  VALUES (v_owner, p_vault, p_item, v_new_revision, v_new_cursor, p_envelope)
  ON CONFLICT (vault_id, item_id) DO UPDATE
    SET item_revision = EXCLUDED.item_revision,
        change_seq = EXCLUDED.change_seq,
        envelope = EXCLUDED.envelope;

  INSERT INTO vault_private.mutations(
    owner_id, mutation_id, vault_id, item_id, base_revision, envelope_sha256, result_revision
  ) VALUES (
    v_owner, p_mutation, p_vault, p_item, p_base, v_digest, v_new_revision
  );

  RETURN v_new_revision;
END;
$function$;

REVOKE ALL ON FUNCTION public.vault_pull(uuid, bigint, integer) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.vault_push(uuid, uuid, bigint, uuid, bytea) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.vault_pull(uuid, bigint, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vault_push(uuid, uuid, bigint, uuid, bytea) TO authenticated;

COMMIT;
