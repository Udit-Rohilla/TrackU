-- Public RPCs handle review only. Only the restricted lock service can consume an approval.
BEGIN;
ALTER TABLE vault_private.shared_locks ADD COLUMN recovery_box bytea CHECK(octet_length(recovery_box)=60);
CREATE TABLE admin_private.vault_recovery_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester uuid NOT NULL,
  requester_session uuid NOT NULL,
  proof_hash bytea NOT NULL CHECK(octet_length(proof_hash)=32),
  vault_id uuid NOT NULL,
  key_revision bigint NOT NULL,
  lock_version uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '30 minutes',
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined','cancelled','expired','redeemed')),
  evidence uuid UNIQUE,
  CHECK (status NOT IN ('approved','redeemed') OR evidence IS NOT NULL)
);
CREATE UNIQUE INDEX vault_one_review ON admin_private.vault_recovery_requests(requester)
  WHERE status IN ('pending','approved');
CREATE TABLE admin_private.vault_recovery_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES admin_private.vault_recovery_requests(id),
  actor uuid NOT NULL,
  event text NOT NULL CHECK(event IN ('requested','reviewed','approved','declined','cancelled','expired','redeemed')),
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_recovery BEFORE UPDATE OR DELETE ON admin_private.vault_recovery_events
 FOR EACH ROW EXECUTE FUNCTION admin_private.reject_audit_mutation();
REVOKE ALL ON admin_private.vault_recovery_requests,admin_private.vault_recovery_events
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE admin_private.vault_recovery_events_id_seq FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.request_vault_recovery(p_proof text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=admin_private.support_actor(false); v vault_private.vaults%ROWTYPE; ref uuid;
BEGIN
 SELECT * INTO v FROM vault_private.vaults WHERE owner_id=u AND lock_version IS NOT NULL AND NOT sync_paused FOR UPDATE;
 IF NOT FOUND OR p_proof IS NULL OR p_proof !~ '^[a-f0-9]{64}$' OR NOT EXISTS (
   SELECT FROM vault_private.shared_locks l WHERE l.owner_id=u AND l.version=v.lock_version AND l.recovery_box IS NOT NULL
 ) THEN RAISE insufficient_privilege; END IF;
 WITH stale AS (
   UPDATE admin_private.vault_recovery_requests r SET status='expired'
   WHERE r.requester=u AND r.status IN ('pending','approved') AND
     (r.expires_at<=clock_timestamp() OR r.lock_version<>v.lock_version OR r.key_revision<>v.key_revision
       OR r.vault_id<>v.vault_id OR NOT EXISTS (SELECT FROM auth.sessions a WHERE a.id=r.requester_session
          AND a.user_id=u AND (a.not_after IS NULL OR a.not_after>clock_timestamp()))) RETURNING id
 ) INSERT INTO admin_private.vault_recovery_events(request_id,actor,event) SELECT id,u,'expired' FROM stale;
 IF EXISTS (SELECT FROM admin_private.vault_recovery_requests WHERE requester=u AND status IN ('pending','approved'))
 THEN RAISE insufficient_privilege; END IF;
 INSERT INTO admin_private.vault_recovery_requests(requester,requester_session,proof_hash,vault_id,key_revision,lock_version)
 VALUES(u,(auth.jwt()->>'session_id')::uuid,decode(p_proof,'hex'),v.vault_id,v.key_revision,v.lock_version) RETURNING id INTO ref;
 INSERT INTO admin_private.vault_recovery_events(request_id,actor,event) VALUES(ref,u,'requested');
 RETURN ref;
END $$;

CREATE FUNCTION public.cancel_vault_recovery(p_request uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=admin_private.support_actor(false);
BEGIN
 UPDATE admin_private.vault_recovery_requests SET status='cancelled'
 WHERE id=p_request AND requester=u AND status IN ('pending','approved') AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 INSERT INTO admin_private.vault_recovery_events(request_id,actor,event) VALUES(p_request,u,'cancelled');
END $$;

CREATE FUNCTION public.my_vault_recovery()
RETURNS TABLE(request_id uuid,status text,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=admin_private.support_actor(false);
BEGIN
 RETURN QUERY SELECT r.id,CASE WHEN r.status IN ('pending','approved') AND
   (r.expires_at<=clock_timestamp() OR NOT EXISTS (SELECT FROM vault_private.vaults v WHERE v.owner_id=u
    AND v.vault_id=r.vault_id AND v.lock_version=r.lock_version AND v.key_revision=r.key_revision)
    OR NOT EXISTS (SELECT FROM auth.sessions a WHERE a.id=r.requester_session AND a.user_id=u
     AND (a.not_after IS NULL OR a.not_after>clock_timestamp()))) THEN 'expired' ELSE r.status END,r.expires_at
 FROM admin_private.vault_recovery_requests r WHERE r.requester=u ORDER BY r.created_at DESC LIMIT 20;
END $$;

CREATE FUNCTION public.owner_vault_recovery_queue()
RETURNS TABLE(request_id uuid,account_id uuid,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=admin_private.support_actor(true);
BEGIN
 RETURN QUERY WITH pending AS MATERIALIZED (
 SELECT r.id,r.requester,r.expires_at FROM admin_private.vault_recovery_requests r
 JOIN vault_private.vaults v ON v.owner_id=r.requester AND v.vault_id=r.vault_id
    AND v.key_revision=r.key_revision AND v.lock_version=r.lock_version AND NOT v.sync_paused
 JOIN auth.sessions a ON a.user_id=r.requester AND a.id=r.requester_session
 WHERE r.requester<>u AND r.status='pending' AND r.expires_at>clock_timestamp()
 AND (a.not_after IS NULL OR a.not_after>clock_timestamp()) ORDER BY r.created_at LIMIT 50 FOR SHARE OF r
 ), logged AS (
 INSERT INTO admin_private.vault_recovery_events AS e(request_id,actor,event)
 SELECT p.id,u,'reviewed' FROM pending p RETURNING e.request_id
 ) SELECT p.id,p.requester,p.expires_at FROM pending p JOIN logged l ON p.id=l.request_id;
END $$;

CREATE FUNCTION public.owner_decide_vault_recovery(p_request uuid,p_approve boolean,p_evidence uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=admin_private.support_actor(true); decision text:=CASE WHEN p_approve THEN 'approved' ELSE 'declined' END;
BEGIN
 -- Evidence is an opaque external case reference. It is never an authorization token.
 IF p_approve IS NULL OR p_approve<>(p_evidence IS NOT NULL) THEN RAISE insufficient_privilege; END IF;
 PERFORM 1 FROM admin_private.vault_recovery_requests r
 JOIN vault_private.vaults v ON v.owner_id=r.requester AND v.vault_id=r.vault_id
  AND v.lock_version=r.lock_version AND v.key_revision=r.key_revision AND NOT v.sync_paused
 JOIN auth.sessions a ON a.user_id=r.requester AND a.id=r.requester_session
 WHERE r.id=p_request AND r.requester<>u AND r.status='pending' AND r.expires_at>clock_timestamp()
 AND (a.not_after IS NULL OR a.not_after>clock_timestamp()) FOR SHARE OF v,a;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 UPDATE admin_private.vault_recovery_requests SET status=decision,evidence=p_evidence
 WHERE id=p_request AND status='pending' AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 INSERT INTO admin_private.vault_recovery_events(request_id,actor,event) VALUES(p_request,u,decision);
END $$;

CREATE FUNCTION public.my_vault_recovery_events()
RETURNS TABLE(request_id uuid,event text,happened_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=admin_private.support_actor(false);
BEGIN
 RETURN QUERY SELECT e.request_id,'recovery_'||e.event,e.happened_at
 FROM admin_private.vault_recovery_events e JOIN admin_private.vault_recovery_requests r ON r.id=e.request_id
 WHERE r.requester=u ORDER BY e.id DESC LIMIT 50;
END $$;
REVOKE ALL ON FUNCTION public.my_vault_recovery_events(),public.request_vault_recovery(text),public.cancel_vault_recovery(uuid),
 public.my_vault_recovery(),public.owner_vault_recovery_queue(),public.owner_decide_vault_recovery(uuid,boolean,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_vault_recovery_events(),public.request_vault_recovery(text),public.cancel_vault_recovery(uuid),
 public.my_vault_recovery(),public.owner_vault_recovery_queue(),public.owner_decide_vault_recovery(uuid,boolean,uuid)
 TO authenticated;
-- Called inside the same transaction as the rewrap. A later failure rolls back the entire redemption.
CREATE FUNCTION vault_private.consume_recovery(p_id uuid,p_hash bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=current_setting('tracku.account')::uuid; sid uuid:=current_setting('tracku.session')::uuid;
BEGIN
 PERFORM 1 FROM admin_private.vault_recovery_requests r
 JOIN vault_private.vaults v ON v.owner_id=r.requester AND v.vault_id=r.vault_id
   AND v.key_revision=r.key_revision AND v.lock_version=r.lock_version AND NOT v.sync_paused
 JOIN auth.sessions a ON a.id=r.requester_session AND a.user_id=r.requester
 JOIN admin_private.vault_recovery_events e ON e.request_id=r.id AND e.event='approved'
 JOIN admin_private.admin_allowlist o ON o.user_id=e.actor AND o.user_id<>u
 WHERE r.id=p_id AND r.requester=u AND r.requester_session=sid AND r.proof_hash=p_hash
   AND r.status='approved' AND r.evidence IS NOT NULL AND r.expires_at>clock_timestamp()
   AND (a.not_after IS NULL OR a.not_after>clock_timestamp())
 FOR SHARE OF v,a,o;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 UPDATE admin_private.vault_recovery_requests SET status='redeemed'
 WHERE id=p_id AND status='approved' AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 INSERT INTO admin_private.vault_recovery_events(request_id,actor,event) VALUES(p_id,u,'redeemed');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vault_private.consume_recovery(uuid,bytea) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION vault_private.consume_recovery(uuid,bytea) TO tracku_vault_lock;
COMMIT;
