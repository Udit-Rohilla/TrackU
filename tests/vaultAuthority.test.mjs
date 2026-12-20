import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { vaultAuthority, verifyVaultProof } from '../server/vaultAuthority.mjs'
import { newApprover, publicBytes, requestDevice, approveDevice, newRecoveryKey } from '../src/lib/vaultAccess.js'
import { createRecoveryProof, signRecoveryProof, signRecipientProof } from '../src/lib/vaultProof.js'

const id = () => crypto.randomUUID()
async function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  let now = Math.floor(Date.now() / 1000)
  const account = id(), vault = id(), approver = id(), revision = 1
  const context = { account, vault, revision }
  const sessions = new Map()
  function login(fields = {}) {
    const token = id()
    sessions.set(token, { account, session:id(), expires:now+3600, aal:'aal2', ...fields })
    return token
  }
  const api = vaultAuthority(db, token => sessions.get(token), () => now)
  const old = login(), signer = await newApprover(), pinned = await publicBytes(signer)
  const recovery = newRecoveryKey(), backup = await createRecoveryProof(recovery, context)
  const secret = crypto.getRandomValues(new Uint8Array(32))
  db.prepare('INSERT INTO roots VALUES(?,?,?,?,0)').run(account,vault,revision,backup.publicKey)
  db.prepare('INSERT INTO devices VALUES(?,?,?,NULL)').run(account,approver,pinned)
  db.prepare("INSERT INTO grants(account,session,device,expires,proof_type,key_revision) VALUES(?,?,?,?,'device',?)")
    .run(account,sessions.get(old).session,approver,now+3600,revision)
  async function enroll(token = login()) {
    const pair = await newApprover(), pub = await publicBytes(pair)
    let challenge
    const pending = await requestDevice(context,pinned,()=>true, recipient => {
      challenge = api.begin(token,{ vault,revision,pub,approver,recipient })
      return challenge
    })
    const approval = await approveDevice(secret,signer,context,pending.request)
    const proof = await signRecipientProof(pair,challenge.challenge)
    return { token, pending, args:{ref:challenge.ref,proof,approval} }
  }
  async function recover(token = login()) {
    const pair = await newApprover()
    const {ref,challenge} = api.begin(token,{vault,revision,pub:await publicBytes(pair)})
    const proof = await signRecipientProof(pair,challenge)
    const approval = await signRecoveryProof(recovery,context,backup,challenge)
    return {token,args:{ref,proof,approval}}
  }
  return {api,db,old,login,sessions,secret,approver,enroll,recover,recovery,context,backup,
    tick: n => { now += n }}
}

test('device receives the original key, grants bind to one session and replay fails', async t => {
  const f = await fixture(t)
  const {token,pending,args} = await f.enroll()
  assert.throws(()=>f.api.authorized(token))
  const granted = f.api.finish(token,args)
  assert.ok(Buffer.from(await pending.accept(args.approval)).equals(f.secret))
  assert.equal(f.api.authorized(token),granted)
  assert.throws(()=>f.api.authorized(f.login()))
  assert.throws(()=>f.api.finish(token,args))
  f.sessions.delete(token)
  assert.throws(()=>f.api.authorized(token))
})

test('missing grants, foreign account, altered approval and wrong recipient fail', async t => {
  const f = await fixture(t)
  const aal1 = f.login({aal:'aal1'})
  assert.throws(()=>f.api.authorized(aal1))
  const aal2 = f.login({aal:'aal2'})
  assert.throws(()=>f.api.authorized(aal2))
  await assert.rejects(f.enroll(f.login({account:id()})))
  const {token,args} = await f.enroll()
  const other = await f.enroll()
  assert.throws(()=>f.api.finish(other.token,args))
  for (const change of [{proof:other.args.proof},{approval:other.args.approval},
    {approval:args.approval.slice(1)}, {approval:new Uint8Array(189)}]) {
    assert.throws(()=>f.api.finish(token,{...args,...change}))
  }
  assert.throws(()=>f.api.authorized(token))
  f.db.exec('UPDATE roots SET revision=2')
  assert.throws(()=>f.api.finish(token,args))
})

test('aal1 can enroll with device or recovery proof and receives a bounded provenance grant', async t => {
  const f = await fixture(t)
  const deviceFlow = await f.enroll(f.login({aal:'aal1'}))
  const device = f.api.finish(deviceFlow.token, deviceFlow.args)
  assert.equal(f.api.authorized(deviceFlow.token), device)
  const grant = f.db.prepare('SELECT proof_type,key_revision,expires FROM grants WHERE session=?')
    .get(f.sessions.get(deviceFlow.token).session)
  assert.equal(grant.proof_type, 'device')
  assert.equal(grant.key_revision, f.context.revision)
  assert.ok(grant.expires <= Math.floor(Date.now()/1000) + 900)

  const recoveryFlow = await f.recover(f.login({aal:'aal1'}))
  const recovered = f.api.finish(recoveryFlow.token, recoveryFlow.args)
  assert.equal(f.api.authorized(recoveryFlow.token), recovered)
  assert.equal(f.db.prepare('SELECT proof_type FROM grants WHERE session=?')
    .get(f.sessions.get(recoveryFlow.token).session).proof_type, 'recovery')
})

test('legacy and malformed grants fail closed; revision must match root', async t => {
  const f = await fixture(t)
  f.db.exec('UPDATE grants SET proof_type=NULL,key_revision=NULL')
  assert.throws(()=>f.api.authorized(f.old))
  f.db.prepare("UPDATE grants SET proof_type='device',key_revision=999 WHERE session=?")
    .run(f.sessions.get(f.old).session)
  assert.throws(()=>f.api.authorized(f.old))
  f.db.prepare("UPDATE grants SET proof_type='admin',key_revision=1 WHERE session=?")
    .run(f.sessions.get(f.old).session)
  assert.throws(()=>f.api.authorized(f.old))
})

test('old grants table migrates with nullable claims and remains unauthorized', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE roots(account TEXT PRIMARY KEY,vault TEXT UNIQUE NOT NULL,revision INTEGER NOT NULL,
    recovery BLOB NOT NULL,recovery_used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE grants(account TEXT NOT NULL,session TEXT PRIMARY KEY,device TEXT NOT NULL,expires INTEGER NOT NULL);`)
  const account=id(), vault=id(), session=id(), device=id(), now=1000
  db.prepare('INSERT INTO roots VALUES(?,?,?,?,0)').run(account,vault,1,new Uint8Array(65))
  db.prepare('INSERT INTO grants VALUES(?,?,?,?)').run(account,session,device,now+3600)
  const api=vaultAuthority(db, token => token==='live' ? {account,session,expires:now+100,aal:'aal2'} : null,()=>now)
  assert.throws(()=>api.authorized('live'))
  const cols=db.prepare('PRAGMA table_info(grants)').all().map(c=>c.name)
  assert.ok(cols.includes('proof_type') && cols.includes('key_revision'))
  const migrated=db.prepare('SELECT proof_type,key_revision FROM grants').get()
  assert.equal(migrated.proof_type,null)
  assert.equal(migrated.key_revision,null)
})

test('pure proof verifier checks both signatures without consuming recovery state', async t => {
  const f = await fixture(t)
  const request = await f.recover()
  const r = f.db.prepare('SELECT * FROM requests WHERE ref=?').get(request.args.ref)
  const root = f.db.prepare('SELECT * FROM roots WHERE account=?').get(f.context.account)
  assert.equal(verifyVaultProof(r, root, null, request.args.proof, request.args.approval), true)
  assert.equal(f.db.prepare('SELECT recovery_used FROM roots').get().recovery_used, 0)
})

test('revoke blocks all grants of a device and cancels outstanding approvals', async t => {
  const f = await fixture(t)
  const a = await f.enroll(), b = await f.enroll()
  const device = f.api.finish(a.token,a.args)
  assert.throws(()=>f.api.revoke(b.token,device))
  f.api.revoke(a.token,f.approver)
  assert.throws(()=>f.api.authorized(f.old))
  await assert.rejects(f.recover(f.old))
  assert.throws(()=>f.api.finish(b.token,b.args))
  await assert.rejects(f.enroll())
  assert.equal(f.api.authorized(a.token),device)
  f.api.revoke(a.token,device)
  assert.throws(()=>f.api.authorized(a.token))
})

test('expiry checked at finish and on every session access',async t=>{
  const f = await fixture(t)
  const {token,args} = await f.enroll()
  f.tick(300)
  assert.throws(()=>f.api.finish(token,args))
  f.tick(3300)
  assert.throws(()=>f.api.authorized(f.old))
  await assert.rejects(f.recover(f.old))
})

test('recovery verifies separate key proof, rolls back on audit failure, and consumes once',async t=>{
  const f = await fixture(t)
  const a = await f.recover(), b = await f.recover()
  await assert.rejects(signRecoveryProof(newRecoveryKey(),f.context,f.backup,new Uint8Array(32)))
  assert.throws(()=>f.api.finish(a.token,{...a.args,approval:b.args.approval}))
  f.db.exec("CREATE TRIGGER stop BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'audit offline'); END")
  assert.throws(()=>f.api.finish(a.token,a.args),/audit offline/)
  assert.throws(()=>f.api.authorized(a.token))
  assert.equal(f.db.prepare('SELECT recovery_used FROM roots').get().recovery_used,0)
  f.db.exec('DROP TRIGGER stop')
  const device = f.api.finish(a.token,a.args)
  assert.equal(f.api.authorized(a.token),device)
  assert.throws(()=>f.api.finish(b.token,b.args))
  await assert.rejects(f.recover())
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM events').get().n,1)
})

test('wrong context or altered encrypted proof key cannot authorize recovery',async t=>{
  const f = await fixture(t)
  const challenge = crypto.getRandomValues(new Uint8Array(32))
  const altered = structuredClone(f.backup)
  altered.wrapped[12] ^= 1
  await assert.rejects(signRecoveryProof(f.recovery,f.context,altered,challenge))
  await assert.rejects(signRecoveryProof(f.recovery,{...f.context,revision:2},f.backup,challenge))
  await assert.rejects(signRecoveryProof(f.recovery,{...f.context,account:id()},f.backup,challenge))
  const token = f.login()
  const a = await f.recover(token)
  f.sessions.get(token).aal = 'aal0'
  assert.throws(()=>f.api.finish(token,a.args))
  assert.throws(()=>f.api.authorized(token))
})

test('revocation is atomic across all sessions and its audit event',async t=>{
  const f = await fixture(t)
  const second = f.login()
  f.db.prepare("INSERT INTO grants(account,session,device,expires,proof_type,key_revision) VALUES(?,?,?,?,'device',?)").run(f.context.account,
    f.sessions.get(second).session,f.approver,f.sessions.get(second).expires,f.context.revision)
  f.db.exec("CREATE TRIGGER stop BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'audit offline'); END")
  assert.throws(()=>f.api.revoke(f.old,f.approver),/audit offline/)
  assert.equal(f.api.authorized(second),f.approver)
  f.db.exec('DROP TRIGGER stop')
  f.api.revoke(f.old,f.approver)
  assert.throws(()=>f.api.authorized(second))
  assert.throws(()=>f.api.authorized(f.old))
})
