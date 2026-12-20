import { Buffer } from 'node:buffer'
// Server-only. Inject a private, least-privilege PostgreSQL pool and a resolver
// which verifies signed Auth tokens and returns {account, session, aal, expires}.
// No public provisioning endpoint or client-supplied identity is accepted here.
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import { verifyVaultProof } from './vaultAuthority.mjs'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const seconds = () => Math.floor(Date.now() / 1000)
const stamp = t => new Date(t * 1000).toISOString()
function check(ok) {
  if (!ok) throw new Error('Vault authorization denied')
}
function p256(data) {
  check(data instanceof Uint8Array && data.length === 65 && data[0] === 4)
  const pub = Buffer.from(data)
  return createPublicKey({ format:'jwk', key:{ kty:'EC', crv:'P-256',
    x:pub.subarray(1,33).toString('base64url'), y:pub.subarray(33).toString('base64url') } })
}

export function postgresVaultAuthority(pool, resolveSession, clock = seconds, deviceRole = false) {
  async function transaction(token, fn, setup = false) {
    const s = await resolveSession(token)
    check(s && ['aal1','aal2'].includes(s.aal) && uuid.test(s.account) && uuid.test(s.session)
      && Number.isSafeInteger(s.expires) && s.expires > clock())
    const db = await pool.connect()
    let discard = false
    try {
      const query = async (sql, ...values) => (await db.query(sql,values)).rows
      const one = async (...args) => (await query(...args))[0]
      await db.query('BEGIN')
      if (deviceRole) await db.query('SET LOCAL ROLE tracku_vault_device')
      await query("SELECT set_config('tracku.account',$1,true),set_config('tracku.session',$2,true)",s.account,s.session)
      check(await one('SELECT 1 WHERE vault_private.device_session_live()'))
      if (setup) {
        // A fresh trusted reauthentication must be attested by the resolver.
        // No request body or ordinary sign-in flag can substitute for it.
        check(Number.isSafeInteger(s.reauthenticatedAt) && s.reauthenticatedAt <= clock()
          && clock() - s.reauthenticatedAt < 300)
        const output = await fn({s,now:clock(),query,one})
        check(s.expires > clock() && clock() - s.reauthenticatedAt < 300)
        await db.query('COMMIT')
        return output
      }
      // One serialization point shared with vault_push. All revocations and
      // proof completions for this Vault follow the same lock order.
      const root = await one(`SELECT vault_id, key_revision, recovery_pub, recovery_used, sync_paused, lock_version
        FROM vault_private.vaults WHERE owner_id=$1 FOR UPDATE`,s.account)
      check(root && !root.lock_version && (root.sync_paused === false || root.sync_paused === 0) && Number.isSafeInteger(Number(root.key_revision)) && Number(root.key_revision)>0)
      const existing = await one(`SELECT device_id, revoked_at, expires_at, proof_type, key_revision, verified_at
        FROM vault_private.sessions WHERE owner_id=$1 AND session_id=$2`,s.account,s.session)
      check(!existing || existing.revoked_at === null)
      const now = clock()
      check(s.expires > now)
      const output = await fn({s,root,existing,now,query,one})
      check(s.expires > clock())
      await db.query('COMMIT')
      return output
    } catch {
      try { await db.query('ROLLBACK') } catch { discard = true }
      throw new Error('Vault authorization denied')
    } finally { db.release(discard) }
  }

  async function device(ctx, deviceId) {
    check(uuid.test(deviceId))
    const row = await ctx.one(`SELECT pub FROM vault_private.devices
      WHERE owner_id=$1 AND device_id=$2 AND revoked_at IS NULL`,ctx.s.account,deviceId)
    check(row)
    return Buffer.from(row.pub)
  }

  // A returning device can renew its short-lived grant with a fresh signature.
  // The signing key is always taken from the enrolled device, never from JSON.
  async function begin(token, input) {
    return transaction(token,async ctx=>{
      const {s,root,existing,now,query,one} = ctx
      const {vault,revision,approver=null,recipient=null,returning=null} = input
      check(vault === root.vault_id && revision === Number(root.key_revision))
      let pub, target = null, signer = approver
      if (returning !== null) {
        check(approver === null && recipient === null && !input.pub)
        pub = await device(ctx,returning)
        signer = returning
        check(!existing?.device_id || existing.device_id === returning)
      } else {
        check(!existing?.device_id)
        p256(input.pub)
        pub = Buffer.from(input.pub)
        check(!await one('SELECT device_id FROM vault_private.devices WHERE pub=$1',pub))
        if (signer === null) {
          check(recipient === null && root.recovery_pub && !root.recovery_used)
        } else {
          await device(ctx,signer)
          p256(recipient)
          target = Buffer.from(recipient)
          check(!target.equals(pub))
        }
      }
      await query('DELETE FROM vault_private.requests WHERE owner_id=$1 AND expires<=$2',s.account,now)
      const outstanding = await one('SELECT count(*) AS n FROM vault_private.requests WHERE owner_id=$1',s.account)
      check(Number(outstanding.n)<10)
      const ref = randomUUID(), challenge = randomBytes(32), expires = Math.min(now+300,s.expires)
      // The private row binds this unpredictable nonce to a single purpose,
      // Auth session, key revision, recipient, signer and expiry.
      await query(`INSERT INTO vault_private.requests
        (ref,owner_id,session_id,key_revision,pub,recipient,approver,challenge,expires)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,ref,s.account,s.session,revision,pub,target,signer,challenge,expires)
      return {ref,challenge,expires}
    })
  }

  async function event({query,s,now},deviceId,action) {
    await query(`INSERT INTO vault_private.access_events
      (event_id,owner_id,device_id,session_id,action,occurred_at) VALUES($1,$2,$3,$4,$5,$6)`,
      randomUUID(),s.account,deviceId,s.session,action,stamp(now))
  }

  async function locate(token,code) {
    return transaction(token,async ({s,root,query,existing})=>{
      check(!existing && /^[0-9a-f]{12}$/.test(code))
      const rows = await query(`SELECT device_id,pub FROM vault_private.devices
        WHERE owner_id=$1 AND revoked_at IS NULL AND replace(CAST(device_id AS text),'-','') LIKE $2`,
        s.account,code+'%')
      check(rows.length===1)
      return {vault:root.vault_id,revision:Number(root.key_revision),approver:rows[0].device_id,
        trusted:Buffer.from(rows[0].pub).toString('base64')}
    })
  }

  async function requireApprover(ctx,session,approver) {
    const {s,root,one,now}=ctx
    const grant=await one(`SELECT * FROM vault_private.sessions WHERE owner_id=$1 AND session_id=$2
      AND device_id=$3 AND revoked_at IS NULL AND vault_private.pair_session_live(session_id)`,
      s.account,session,approver)
    check(grant && Number(grant.key_revision)===Number(root.key_revision) &&
      ['device','recovery'].includes(grant.proof_type) && Date.parse(grant.expires_at)>now*1000 &&
      Date.parse(grant.verified_at)>(now-900)*1000 && Date.parse(grant.verified_at)<=now*1000)
    await device(ctx,approver)
  }

  async function review(token,{code,ref,delivery,credentials}) {
    return transaction(token,async ctx=>{
      const {s,existing,query,one,root,now}=ctx
      check(existing && /^[0-9a-f]{12}$/.test(code))
      await requireApprover(ctx,s.session,existing.device_id)
      const rows=await query(`SELECT * FROM vault_private.requests WHERE owner_id=$1 AND approver=$2
        AND recipient IS NOT NULL AND session_id<>$3 AND key_revision=$4 AND expires>$5
        AND delivery IS NULL AND replace(CAST(ref AS text),'-','') LIKE $6
        AND vault_private.pair_session_live(session_id)`,s.account,existing.device_id,s.session,
        root.key_revision,now,code+'%')
      check(rows.length===1)
      const r=rows[0]
      if (!ref) return {ref:r.ref,vault:root.vault_id,approver:r.approver,revision:Number(r.key_revision),
        pub:Buffer.from(r.pub).toString('base64'),recipient:Buffer.from(r.recipient).toString('base64'),
        challenge:Buffer.from(r.challenge).toString('base64'),expires:Number(r.expires)}
      check(ref===r.ref && delivery.length===189 && [122,182].includes(credentials.length))
      check(await one(`UPDATE vault_private.requests SET delivery=$1,credentials=$2,approval_session=$3
        WHERE ref=$4 AND owner_id=$5 AND delivery IS NULL AND expires>$6 RETURNING ref`,
        delivery,credentials,s.session,ref,s.account,clock()))
      return {ref}
    })
  }

  async function cancelPair(token,ref) {
    return transaction(token,async ({query,s})=>{
      await query(`DELETE FROM vault_private.requests WHERE ref=$1 AND owner_id=$2 AND session_id=$3
        AND recipient IS NOT NULL AND paired_device IS NULL`,ref,s.account,s.session)
      return {cancelled:true}
    })
  }

  async function finish(token,{ref,proof,approval,returning,vault,pair=false}) {
    return transaction(token,async ctx=>{
      const {s,root,existing,now,one,query} = ctx
      const row = await one(pair
        ? `SELECT * FROM vault_private.requests WHERE ref=$1 AND owner_id=$2 AND session_id=$3 AND expires>$4`
        : `DELETE FROM vault_private.requests WHERE ref=$1 AND owner_id=$2 AND session_id=$3 AND expires>$4 RETURNING *`,
        ref,s.account,s.session,now)
      check(row && Number(row.key_revision) === Number(root.key_revision))
      if (pair) {
        check(row.recipient && row.approver && row.delivery && row.credentials && row.approval_session !== s.session)
        await requireApprover(ctx,row.approval_session,row.approver)
        approval=Buffer.from(row.delivery)
      }
      const receipt = device=>({device,delivery:Buffer.from(row.delivery).toString('base64'),
        credentials:Buffer.from(row.credentials).toString('base64')})
      if (pair && row.paired_device) {
        check(existing?.device_id===row.paired_device &&
          createHash('sha256').update(proof).digest().equals(row.receipt))
        await device(ctx,row.paired_device)
        return receipt(row.paired_device)
      }
      const r = {...row, account:s.account, vault:root.vault_id, revision:Number(row.key_revision),
        expires:Number(row.expires), pub:Buffer.from(row.pub), challenge:Buffer.from(row.challenge)}
      const signer = r.approver === null ? null : await device(ctx,r.approver)
      const renew = signer !== null && r.recipient === null
      if (returning !== undefined) check(renew && returning === r.approver && vault === root.vault_id)
      const deviceId = renew ? r.approver : randomUUID()
      if (renew) {
        check((!existing?.device_id || existing.device_id === deviceId) && signer.equals(r.pub))
        check(proof instanceof Uint8Array && proof.length === 64 && verify('sha256',
          Buffer.concat([Buffer.from('tracku:renew-proof:v1:'),r.challenge]),
          {key:p256(signer),dsaEncoding:'ieee-p1363'},proof))
      } else {
        check(!existing?.device_id)
        verifyVaultProof(r,{recovery:root.recovery_pub,recovery_used:root.recovery_used},signer,proof,approval)
        if (!signer) {
          check(root.recovery_pub && !root.recovery_used)
          await query('UPDATE vault_private.vaults SET recovery_used=true WHERE owner_id=$1',s.account)
        }
        await query('INSERT INTO vault_private.devices(owner_id,device_id,pub) VALUES($1,$2,$3)',s.account,deviceId,r.pub)
      }
      const method = signer ? 'device' : 'recovery'
      await event(ctx,deviceId,renew ? 'renew' : method)
      check(r.expires > clock())
      await query(`INSERT INTO vault_private.sessions
        (owner_id,session_id,device_id,proof_type,key_revision,verified_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(owner_id,session_id) DO UPDATE SET
          device_id=excluded.device_id,proof_type=excluded.proof_type,key_revision=excluded.key_revision,
          verified_at=excluded.verified_at,expires_at=excluded.expires_at`,
        s.account,s.session,deviceId,method,r.revision,stamp(now),stamp(Math.min(s.expires,now+900)))
      if (pair) {
        check(await one(`UPDATE vault_private.requests SET paired_device=$1,receipt=$2
          WHERE ref=$3 AND owner_id=$4 AND paired_device IS NULL AND expires>$5 RETURNING ref`,
          deviceId,createHash('sha256').update(proof).digest(),ref,s.account,clock()))
        return receipt(deviceId)
      }
      return deviceId
    })
  }

  async function revoke(token,target) {
    return transaction(token,async ctx=>{
      const {s,root,existing:g,now,query} = ctx
      check(g && ['device','recovery'].includes(g.proof_type) && Number(g.key_revision)===Number(root.key_revision)
        && Date.parse(g.expires_at)>now*1000 && Date.parse(g.verified_at)>(now-900)*1000
        && Date.parse(g.verified_at)<=now*1000)
      await device(ctx,g.device_id)
      await device(ctx,target)
      await query('UPDATE vault_private.devices SET revoked_at=$1 WHERE owner_id=$2 AND device_id=$3',stamp(now),s.account,target)
      await query('UPDATE vault_private.sessions SET revoked_at=$1 WHERE owner_id=$2 AND device_id=$3',stamp(now),s.account,target)
      await query('DELETE FROM vault_private.requests WHERE owner_id=$1',s.account)
      await event(ctx,target,'revoke')
    })
  }
  function registration(input) {
    const {vault,device,pub,wrapped,recoveryPub,recoveryWrapped} = input
    if (input.deviceOnly === true) {
      check(Object.keys(input).length === 4 && uuid.test(vault) && uuid.test(device))
      p256(pub)
      const commitment = createHash('sha256').update('tracku:setup-device-only:v1:')
        .update(vault).update(device).update(pub).digest()
      return {vault,device,pub:Buffer.from(pub),wrapped:null,recoveryPub:null,recoveryWrapped:null,commitment}
    }
    check(uuid.test(vault) && uuid.test(device) && wrapped instanceof Uint8Array && wrapped.length === 60
      && recoveryWrapped instanceof Uint8Array && recoveryWrapped.length >= 29 && recoveryWrapped.length <= 512)
    p256(pub)
    p256(recoveryPub)
    check(!Buffer.from(pub).equals(recoveryPub))
    const commitment = createHash('sha256').update('tracku:setup:v1:').update(vault).update(device)
      .update(pub).update(wrapped).update(recoveryPub).update(recoveryWrapped).digest()
    return {vault,device,pub:Buffer.from(pub),wrapped:Buffer.from(wrapped),
      recoveryPub:Buffer.from(recoveryPub),recoveryWrapped:Buffer.from(recoveryWrapped),commitment}
  }

  async function startSetup(token,input) {
    const {commitment} = registration(input)
    return transaction(token,async ({s,now,one})=>{
      check(!await one('SELECT vault_id FROM vault_private.vaults WHERE owner_id=$1',s.account))
      const ref = randomUUID(), expires = Math.min(now+300,s.expires,s.reauthenticatedAt+300)
      const challenge = createHash('sha256').update('tracku:first-device:v1:').update(randomBytes(32))
        .update(s.account).update(s.session).update(ref).update(commitment).digest()
      const saved = await one(`INSERT INTO vault_private.setup_requests
        (owner_id,ref,session_id,commitment,challenge,expires) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(owner_id) DO UPDATE SET ref=excluded.ref,session_id=excluded.session_id,
          commitment=excluded.commitment,challenge=excluded.challenge,expires=excluded.expires
        WHERE setup_requests.completed=false AND setup_requests.expires<=$7 RETURNING ref`,s.account,ref,s.session,commitment,challenge,expires,now)
      if (saved) return {ref,challenge,expires}
      const prior = await one(`SELECT ref,challenge,expires FROM vault_private.setup_requests
        WHERE owner_id=$1 AND session_id=$2 AND commitment=$3 AND completed=false AND expires>$4`,
        s.account,s.session,commitment,now)
      check(prior)
      return {ref:prior.ref,challenge:prior.challenge,expires:Number(prior.expires)}
    },true)
  }

  async function finishSetup(token,input,{ref,proof,approval}) {
    const r = registration(input)
    return transaction(token,async ctx=>{
      const {s,query,one,now} = ctx
      const request = await one(`SELECT challenge,completed,expires FROM vault_private.setup_requests
        WHERE owner_id=$1 AND session_id=$2 AND ref=$3 AND commitment=$4 AND expires>$5 FOR UPDATE`,
        s.account,s.session,ref,r.commitment,now)
      check(request)
      if (r.recoveryPub === null) {
        check(approval === undefined && proof instanceof Uint8Array && proof.length === 64 &&
          verify('sha256',Buffer.concat([Buffer.from('tracku:first-proof:v1:'),request.challenge]),
            {key:p256(r.pub),dsaEncoding:'ieee-p1363'},proof))
      } else {
        verifyVaultProof({pub:r.pub,approver:null,challenge:request.challenge},
          {recovery:r.recoveryPub,recovery_used:false},null,proof,approval)
      }
      // Exact retry returns a receipt only. Never refresh an expired or revoked grant.
      if (request.completed) return r.device
      await query(`INSERT INTO vault_private.vaults
        (owner_id,vault_id,recovery_pub,wrapped_key,wrapped_proof) VALUES($1,$2,$3,$4,$5)`,
        s.account,r.vault,r.recoveryPub,r.wrapped,r.recoveryWrapped)
      await query('INSERT INTO vault_private.devices(owner_id,device_id,pub) VALUES($1,$2,$3)',s.account,r.device,r.pub)
      await query(`INSERT INTO vault_private.sessions
        (owner_id,session_id,device_id,proof_type,key_revision,verified_at,expires_at)
        VALUES($1,$2,$3,'device',1,$4,$5)`,s.account,s.session,r.device,stamp(now),stamp(Math.min(s.expires,now+900)))
      await event(ctx,r.device,'device')
      await query('UPDATE vault_private.setup_requests SET completed=true WHERE owner_id=$1 AND ref=$2',s.account,ref)
      check(Number(request.expires)>clock())
      return r.device
    },true)
  }
  return {begin,finish,revoke,startSetup,finishSetup,locate,review,cancelPair}
}
