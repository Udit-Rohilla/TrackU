import { Buffer } from 'node:buffer'
// Local server model only. No HTTP route or credentials. The host supplies
// a verified, live Auth session resolver and provisions the initial trust roots.
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'

const id = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function requireValid(ok) {
  if (!ok) throw new Error('Vault authorization denied')
}
function bytes(value, size) {
  requireValid(value instanceof Uint8Array && value.length === size)
  return Buffer.from(value)
}
function publicKey(raw) {
  const key = bytes(raw, 65)
  requireValid(key[0] === 4)
  return createPublicKey({ format: 'jwk', key: {
    kty: 'EC', crv: 'P-256', x: key.subarray(1, 33).toString('base64url'),
    y: key.subarray(33).toString('base64url'),
  } })
}
function signed(key, message, signature) {
  requireValid(verify('sha256', message,
    { key: publicKey(key), dsaEncoding: 'ieee-p1363' }, bytes(signature, 64)))
}
function verifyDelivery(r, signer, packet) {
  const p = bytes(packet, 189)
  publicKey(p.subarray(0, 65))
  const prefix = Buffer.from(`tracku:device:v1:${r.account}:${r.vault}:${r.revision}:${r.expires}:`)
  signed(signer, Buffer.concat([prefix, r.challenge, signer, r.recipient, p.subarray(0, 125)]), p.subarray(125))
}

// Signature-only verifier shared by the SQLite and PostgreSQL authorities.
// Callers remain responsible for checking request/root freshness and committing
// one-time recovery use in their own transaction.
export function verifyVaultProof(r, root, approverPub, proof, approval) {
  signed(r.pub, Buffer.concat([Buffer.from('tracku:recipient-proof:v1:'), r.challenge]), proof)
  if (r.approver === null) {
    requireValid(root.recovery_used === false || root.recovery_used === 0)
    signed(root.recovery, Buffer.concat([Buffer.from('tracku:recover-proof:v1:'), r.challenge]), approval)
  } else {
    requireValid(approverPub instanceof Uint8Array)
    verifyDelivery(r, approverPub, approval)
  }
  return true
}

export function vaultAuthority(db, resolveSession, clock = () => Math.floor(Date.now() / 1000)) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roots(
      account TEXT PRIMARY KEY, vault TEXT UNIQUE NOT NULL, revision INTEGER NOT NULL,
      recovery BLOB NOT NULL, recovery_used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS devices(
      account TEXT NOT NULL, device TEXT NOT NULL, pub BLOB UNIQUE NOT NULL, revoked INTEGER,
      PRIMARY KEY(account,device));
    CREATE TABLE IF NOT EXISTS requests(
      ref TEXT PRIMARY KEY, account TEXT NOT NULL, vault TEXT NOT NULL, revision INTEGER NOT NULL,
      session TEXT NOT NULL, pub BLOB NOT NULL, recipient BLOB, approver TEXT,
      challenge BLOB UNIQUE NOT NULL, expires INTEGER NOT NULL, consumed INTEGER);
    CREATE TABLE IF NOT EXISTS grants(
      account TEXT NOT NULL, session TEXT PRIMARY KEY, device TEXT NOT NULL, expires INTEGER NOT NULL,
      proof_type TEXT, key_revision INTEGER);
    CREATE TABLE IF NOT EXISTS revoked_sessions(session TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS events(
      account TEXT NOT NULL, action TEXT NOT NULL, device TEXT NOT NULL, at INTEGER NOT NULL);
  `)
  // Existing rows are intentionally left NULL and fail closed until re-enrolled.
  const grantColumns = new Set(db.prepare('PRAGMA table_info(grants)').all().map(c => c.name))
  if (!grantColumns.has('proof_type')) db.exec('ALTER TABLE grants ADD COLUMN proof_type TEXT')
  if (!grantColumns.has('key_revision')) db.exec('ALTER TABLE grants ADD COLUMN key_revision INTEGER')
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  function atomic(token, fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const now = clock()
      // Never populate these fields from request JSON or unverified token contents.
      const s = resolveSession(token)
      requireValid((s?.aal === 'aal1' || s?.aal === 'aal2') && id.test(s.account) && id.test(s.session) &&
        Number.isSafeInteger(s.expires) && s.expires > now)
      requireValid(!one('SELECT 1 FROM revoked_sessions WHERE session=?', s.session))
      const root = one('SELECT * FROM roots WHERE account=?', s.account)
      requireValid(root && id.test(root.vault) && Number.isSafeInteger(root.revision) && root.revision > 0)
      const result = fn(s, root, now)
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function trusted(account, device) {
    const d = one('SELECT pub FROM devices WHERE account=? AND device=? AND revoked IS NULL', account, device)
    requireValid(d)
    return d.pub
  }
  function grant(s, now) {
    const g = one('SELECT device,proof_type,key_revision FROM grants WHERE account=? AND session=? AND expires>?', s.account, s.session, now)
    requireValid(g)
    requireValid((g.proof_type === 'device' || g.proof_type === 'recovery') && g.key_revision === one('SELECT revision FROM roots WHERE account=?', s.account).revision)
    trusted(s.account, g.device)
    return g.device
  }
  function begin(token, { vault, revision, pub, approver = null, recipient = null }) {
    return atomic(token, (s, root, now) => {
      requireValid(vault === root.vault && revision === root.revision)
      const signing = bytes(pub, 65)
      publicKey(signing)
      requireValid(!one('SELECT 1 FROM devices WHERE pub=?', signing))
      const target = recipient === null ? null : bytes(recipient, 65)
      if (approver === null) {
        requireValid(target === null && !root.recovery_used)
      } else {
        requireValid(id.test(approver) && target && !target.equals(signing))
        trusted(s.account, approver)
        publicKey(target)
      }
      run('DELETE FROM requests WHERE account=? AND (expires<=? OR consumed IS NOT NULL)', s.account, now)
      requireValid(one('SELECT count(*) AS n FROM requests WHERE account=?', s.account).n < 10)
      const expires = Math.min(now + 300, s.expires)
      const ref = randomUUID()
      // Bind the signature challenge to the whole request, including the
      // recipient signing key, not just its ephemeral transport key.
      const challenge = createHash('sha256').update('tracku:enroll:v1:').update(randomBytes(32))
        .update(JSON.stringify([ref, s.account, vault, revision, s.session, approver, expires]))
        .update(signing).update(target ?? Buffer.alloc(0)).digest()
      run('INSERT INTO requests VALUES(?,?,?,?,?,?,?,?,?,?,NULL)',
        ref, s.account, vault, revision, s.session, signing, target, approver, challenge, expires)
      return { ref, challenge, expires }
    })
  }
  function finish(token, { ref, proof, approval }) {
    return atomic(token, (s, root, now) => {
      const r = one('SELECT * FROM requests WHERE ref=? AND account=? AND session=? AND consumed IS NULL AND expires>?',
        ref, s.account, s.session, now)
      requireValid(r && root.vault === r.vault && root.revision === r.revision)
      let proofType
      if (r.approver === null) {
        verifyVaultProof(r, root, null, proof, approval)
        proofType = 'recovery'
        run('UPDATE roots SET recovery_used=1 WHERE account=?', s.account)
      } else {
        verifyVaultProof(r, root, trusted(s.account, r.approver), proof, approval)
        proofType = 'device'
      }
      const device = randomUUID()
      requireValid(run('UPDATE requests SET consumed=? WHERE ref=? AND consumed IS NULL', now, ref).changes === 1)
      run('INSERT INTO devices VALUES(?,?,?,NULL)', s.account, device, r.pub)
      run('INSERT INTO grants(account,session,device,expires,proof_type,key_revision) VALUES(?,?,?,?,?,?)',
        s.account, s.session, device, Math.min(s.expires, now + 900), proofType, root.revision)
      run('INSERT INTO events VALUES(?,?,?,?)', s.account, r.approver ? 'enroll' : 'recover', device, now)
      return device
    })
  }
  function revoke(token, device) {
    return atomic(token, (s, root, now) => {
      grant(s, now)
      trusted(s.account, device)
      run('UPDATE devices SET revoked=? WHERE account=? AND device=?', now, s.account, device)
      // Cancel all outstanding requests for this account, including recovery.
      run('UPDATE requests SET consumed=? WHERE account=? AND consumed IS NULL', now, s.account)
      run('INSERT INTO revoked_sessions SELECT session FROM grants WHERE account=? AND device=?', s.account, device)
      run('DELETE FROM grants WHERE account=? AND device=?', s.account, device)
      run('INSERT INTO events VALUES(?,?,?,?)', s.account, 'revoke', device, now)
    })
  }
  // No admin override. An admin status flag never serves as a signature.
  return { begin, finish, revoke, authorized: token => atomic(token, (s, root, now) => grant(s, now)) }
}
