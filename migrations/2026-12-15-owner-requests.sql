-- Requires admin-foundation and vault-sync. No grants to data tables, no automatic owners.
BEGIN;
CREATE TABLE admin_private.support_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('lost_device','security_review')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 minutes',
  outcome text CHECK (outcome IN ('revoke','decline','cancel','expired'))
);
CREATE UNIQUE INDEX one_pending_request ON admin_private.support_requests(requester) WHERE outcome IS NULL;
CREATE TABLE admin_private.support_history (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL,
  requester uuid NOT NULL,
  actor uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('requested','reviewed','revoke','decline','cancel','expired')),
  affected integer NOT NULL DEFAULT 0,
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_history_requester ON admin_private.support_history(requester,event_id DESC);
CREATE TRIGGER support_history_immutable BEFORE UPDATE OR DELETE ON admin_private.support_history
FOR EACH ROW EXECUTE FUNCTION admin_private.reject_audit_mutation();
REVOKE ALL ON admin_private.support_requests, admin_private.support_history FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE admin_private.support_history_event_id_seq FROM PUBLIC, anon, authenticated, service_role;

-- Bounded by the creation of the actual signed-in session, never by a token refresh.
CREATE FUNCTION admin_private.support_actor(as_owner boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE caller uuid := auth.uid();
BEGIN
  IF caller IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.user_id=caller AND s.id::text=auth.jwt()->>'session_id'
      AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
      AND (NOT as_owner OR s.created_at BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp())
  ) THEN RAISE EXCEPTION 'Live session required' USING ERRCODE='42501'; END IF;
  IF as_owner THEN
    IF auth.jwt()->>'aal' IS DISTINCT FROM 'aal2' THEN
      RAISE EXCEPTION 'Owner verification required' USING ERRCODE='42501';
    END IF;
    PERFORM 1 FROM admin_private.admin_allowlist a WHERE a.user_id=caller FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Owner verification required' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN caller;
END $$;
REVOKE ALL ON FUNCTION admin_private.support_actor(boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.request_vault_revocation(p_purpose text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE caller uuid := admin_private.support_actor(false); ref uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault_private.vaults WHERE owner_id=caller) THEN
    RAISE EXCEPTION 'No cloud Vault registered';
  END IF;
  WITH expired AS (
    UPDATE admin_private.support_requests SET outcome='expired'
    WHERE requester=caller AND outcome IS NULL AND expires_at<=clock_timestamp() RETURNING id
  ) INSERT INTO admin_private.support_history(request_id,requester,actor,event)
    SELECT id,caller,caller,'expired' FROM expired;
  INSERT INTO admin_private.support_requests(requester,purpose) VALUES(caller,p_purpose) RETURNING id INTO ref;
  INSERT INTO admin_private.support_history(request_id,requester,actor,event) VALUES(ref,caller,caller,'requested');
  RETURN ref;
END $$;

CREATE FUNCTION public.owner_vault_requests()
RETURNS TABLE(request_id uuid,requested_at timestamptz,purpose text,active_grants integer,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE caller uuid := admin_private.support_actor(true);
BEGIN
  RETURN QUERY WITH pending AS MATERIALIZED (
    SELECT r.* FROM admin_private.support_requests r
    WHERE r.requester<>caller AND r.outcome IS NULL AND r.expires_at>clock_timestamp()
    ORDER BY r.requested_at LIMIT 50 FOR SHARE
  ), logged AS (
    INSERT INTO admin_private.support_history(request_id,requester,actor,event)
    SELECT p.id,p.requester,caller,'reviewed' FROM pending p RETURNING support_history.request_id
  )
  SELECT p.id,p.requested_at,p.purpose,
    (SELECT count(*)::integer FROM vault_private.sessions s
     WHERE s.owner_id=p.requester AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()),
    p.expires_at FROM pending p JOIN logged l ON l.request_id=p.id ORDER BY p.requested_at;
END $$;

CREATE FUNCTION public.owner_vault_decide(p_request uuid,p_decision text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE caller uuid; target uuid; n integer := 0;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('cancel','revoke','decline') THEN
    RAISE EXCEPTION 'Invalid action';
  END IF;
  caller := admin_private.support_actor(p_decision <> 'cancel');
  SELECT requester INTO target FROM admin_private.support_requests
    WHERE id=p_request AND outcome IS NULL AND ((requester=caller)=(p_decision='cancel')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
  UPDATE admin_private.support_requests SET outcome=p_decision
    WHERE id=p_request AND expires_at>clock_timestamp() AND outcome IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request expired' USING ERRCODE='42501'; END IF;
  IF p_decision='revoke' THEN
    UPDATE vault_private.sessions SET revoked_at=clock_timestamp()
      WHERE owner_id=target AND revoked_at IS NULL AND expires_at>clock_timestamp();
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  INSERT INTO admin_private.support_history(request_id,requester,actor,event,affected)
    VALUES(p_request,target,caller,p_decision,n);
  RETURN n;
END $$;

CREATE FUNCTION public.my_vault_support_history()
RETURNS TABLE(request_id uuid,purpose text,event text,affected integer,happened_at timestamptz,expires_at timestamptz,pending boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE caller uuid := admin_private.support_actor(false);
BEGIN
  RETURN QUERY SELECT h.request_id,r.purpose,h.event,h.affected,h.happened_at,r.expires_at,
    r.outcome IS NULL AND r.expires_at>clock_timestamp()
    FROM admin_private.support_history h JOIN admin_private.support_requests r ON r.id=h.request_id
    WHERE h.requester=caller AND r.requester=caller ORDER BY h.event_id DESC LIMIT 50;
END $$;

REVOKE ALL ON FUNCTION public.request_vault_revocation(text),public.owner_vault_requests(),
  public.owner_vault_decide(uuid,text),public.my_vault_support_history() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.request_vault_revocation(text),public.owner_vault_requests(),
  public.owner_vault_decide(uuid,text),public.my_vault_support_history() TO authenticated;
COMMIT;
