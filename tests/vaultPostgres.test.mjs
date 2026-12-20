// Exercise the PostgreSQL adapter's queries against disposable SQLite, not a
// substitute for testing row locks, JWT integration or grants on PostgreSQL.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { postgresVaultAuthority } from '../server/vaultPostgres.mjs'
import { newApprover, publicBytes, newRecoveryKey, approveDevice, requestDevice } from '../src/lib/vaultAccess.js'
import { createRecoveryProof, signRecoveryProof, signRecipientProof, signRenewalProof } from '../src/lib/vaultProof.js'

const id = () => crypto.randomUUID()
const migration = readFileSync(new URL('../migrations/2026-12-13-vault-sync.sql',import.meta.url),'utf8')
const control = readFileSync(new URL('../migrations/2026-12-15-owner-sync-control.sql',import.meta.url),'utf8')
async function fixture(t, empty=false) {
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec("PRAGMA foreign_keys=OFF; ATTACH ':memory:' AS auth; ATTACH ':memory:' AS vault_private; CREATE TABLE auth.sessions(user_id text,id text primary key)")
  // Reuse the new private table definitions. SQLite needs unqualified FK targets.
  for (const ddl of migration.matchAll(/CREATE TABLE IF NOT EXISTS vault_private\.(vaults|sessions|devices|requests|setup_requests|access_events) \([\s\S]*?\);/g)) {
    db.exec(ddl[0].replaceAll(/REFERENCES (auth|vault_private)\./g,'REFERENCES ')
      .replaceAll('clock_timestamp()', 'CURRENT_TIMESTAMP').replaceAll('octet_length','length'))
  }
  db.exec(`ALTER TABLE vault_private.vaults ADD COLUMN key_revision integer default 1;
    ALTER TABLE vault_private.vaults ADD COLUMN lock_version text;
    ALTER TABLE vault_private.vaults ADD COLUMN sync_paused integer NOT NULL DEFAULT 0;
    ALTER TABLE vault_private.vaults ADD COLUMN recovery_pub blob;
    ALTER TABLE vault_private.vaults ADD COLUMN wrapped_key blob;
    ALTER TABLE vault_private.vaults ADD COLUMN wrapped_proof blob;
    ALTER TABLE vault_private.vaults ADD COLUMN recovery_used integer default 0;
    ALTER TABLE vault_private.sessions ADD COLUMN device_id text;
    ALTER TABLE vault_private.sessions ADD COLUMN proof_type text;
    ALTER TABLE vault_private.sessions ADD COLUMN key_revision integer;
    ALTER TABLE vault_private.sessions ADD COLUMN verified_at text;`)
  db.exec(`ALTER TABLE vault_private.requests ADD COLUMN delivery blob;
    ALTER TABLE vault_private.requests ADD COLUMN credentials blob;
    ALTER TABLE vault_private.requests ADD COLUMN approval_session text;
    ALTER TABLE vault_private.requests ADD COLUMN paired_device text;
    ALTER TABLE vault_private.requests ADD COLUMN receipt blob;`)
  db.function('pair_session_live',sid=>Number(!!db.prepare('SELECT id FROM auth.sessions WHERE id=? AND user_id=?').get(sid,account)))
  let identity
  const query = (sql,values=[]) => {
    if (sql==="SET LOCAL ROLE tracku_vault_device") return {rows:[]}
    if (sql.startsWith("SELECT set_config(")) { identity=values; return {rows:[]} }
    if (sql==="SELECT 1 WHERE vault_private.device_session_live()") {
      return {rows:db.prepare("SELECT id FROM auth.sessions WHERE user_id=? AND id=?").all(...identity)}
    }
    const args = []
    const q = sql.replace('vault_private.pair_session_live','pair_session_live').replace(' FOR UPDATE','').replace(/\$(\d+)/g,(_,n)=>{args.push(values[n-1]); return '?'})
    return {rows:db.prepare(q).all(...args)}
  }
  const account=id(), vault=id(), revision=1, ctx={account,vault,revision}
  let now = Math.floor(Date.now()/1000)
  const claims = new Map()
  function login(aal='aal1'){
    const token=id(), session=id()
    claims.set(token,{session,account,expires:now+3600,aal})
    db.prepare('INSERT INTO auth.sessions VALUES(?,?)').run(account,session)
    return token
  }
  const api = postgresVaultAuthority({connect:()=>({query,release(){}})},token=>claims.get(token),()=>now)
  if (empty) return {db,account,api,login,claims,now,pool:{connect:()=>({query,release(){}})},tick:n=>{now+=n}}
  const recovery = newRecoveryKey(), backup = await createRecoveryProof(recovery,ctx)
  db.prepare('INSERT INTO vault_private.vaults(owner_id,vault_id,recovery_pub) VALUES(?,?,?)').run(account,vault,backup.publicKey)
  const approver=id(), signer=await newApprover(), pinned=await publicBytes(signer)
  db.prepare('INSERT INTO vault_private.devices VALUES(?,?,?,NULL)').run(account,approver,pinned)
  const pair=await newApprover(), pub=await publicBytes(pair)
  async function enroll(token) {
    let request
    const pending = await requestDevice(ctx,pinned,()=>true,async recipient=>{
      request=await api.begin(token,{vault,revision,pub,recipient,approver})
      return request
    })
    const approval=await approveDevice(newRecoveryKey(),signer,ctx,pending.request)
    await pending.accept(approval)
    return {ref:request.ref,proof:await signRecipientProof(pair,request.challenge),approval}
  }
  async function recover(token){
    const {ref,challenge}=await api.begin(token,{vault,revision,pub})
    return {ref,proof:await signRecipientProof(pair,challenge),
      approval:await signRecoveryProof(recovery,ctx,backup,challenge)}
  }
  function allowed(token){
    const s=claims.get(token)
    const predicate=control.match(/PERFORM 1\s+FROM vault_private.vaults v[\s\S]*?FOR SHARE OF v, s, d;/)[0]
      .replace('PERFORM 1','SELECT 1').replace('FOR SHARE OF v, s, d;','')
      .replace('s.session_id::text','s.session_id').replace('p_vault',':vault')
      .replace('caller',':account').replace('sid',':sid')
      .replace("checked_at - interval '15 minutes'",':cutoff').replaceAll('checked_at',':now')
    return !!db.prepare(predicate).get({account,vault,sid:s.session,now:new Date(now*1000).toISOString(),
      cutoff:new Date((now-900)*1000).toISOString()})
  }
  return {db,api,claims,login,enroll,recover,allowed,pair,ctx,tick:n=>{now+=n}}
}

test('ordinary sessions need proof, renew with the enrolled device, lose access on revocation',async t=>{
  const f=await fixture(t), token=f.login(), other=f.login('aal2')
  assert.ok(!f.allowed(token) && !f.allowed(other))
  const args=await f.enroll(token)
  await assert.rejects(f.api.finish(other,args))
  await assert.rejects(f.api.finish(token,{...args,proof:args.approval}))
  const device=await f.api.finish(token,args)
  assert.ok(f.allowed(token) && !f.allowed(other))
  await assert.rejects(f.api.finish(token,args))
  f.tick(900)
  assert.ok(!f.allowed(token))
  const {ref,challenge}=await f.api.begin(token,{...f.ctx,returning:device})
  await assert.rejects(f.api.finish(token,{ref,proof:await signRecipientProof(f.pair,challenge)}))
  await f.api.finish(token,{ref,proof:await signRenewalProof(f.pair,challenge)})
  assert.ok(f.allowed(token))
  await f.api.revoke(token,device)
  assert.ok(!f.allowed(token))
  await assert.rejects(f.api.begin(other,{...f.ctx,returning:device}))
})

test('recovery grant is atomic with audit, one use, and bound to live Auth session',async t=>{
  const f=await fixture(t), token=f.login(), other=f.login()
  const a=await f.recover(token), b=await f.recover(other)
  f.db.exec("CREATE TRIGGER vault_private.fail BEFORE INSERT ON access_events BEGIN SELECT RAISE(ABORT,'unavailable'); END")
  await assert.rejects(f.api.finish(token,a))
  assert.ok(!f.allowed(token))
  f.db.exec('DROP TRIGGER vault_private.fail')
  await f.api.finish(token,a)
  assert.ok(f.allowed(token))
  await assert.rejects(f.api.finish(other,b))
  f.db.exec('DELETE FROM auth.sessions')
  assert.ok(!f.allowed(token))
})

test('stale or expired proof cannot publish a grant',async t=>{
  const f=await fixture(t), token=f.login()
  const a=await f.enroll(token)
  f.tick(300)
  await assert.rejects(f.api.finish(token,a))
  const b=await f.recover(token)
  f.db.exec('UPDATE vault_private.vaults SET key_revision=2')
  await assert.rejects(f.api.finish(token,b))
  assert.ok(!f.allowed(token))
})

import { makeSetup, confirmSetup, registration, localVault } from '../src/lib/vaultSetup.js'
const protectionKey = () => crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
test('first device requires fresh sign-in, backup confirmation and an atomic initial grant',async t=>{
  const f=await fixture(t,true), token=f.login(), other=f.login()
  const key=await protectionKey()
  const {record,code}=await makeSetup(f.account,key)
  const input=registration(record)
  assert.ok(!('local' in input) && !('code' in input))
  await assert.rejects(f.api.startSetup(token,input))
  for (const auth of f.claims.values()) auth.reauthenticatedAt=f.now
  const request=await f.api.startSetup(token,input)
  const {ref,challenge}=request
  assert.equal((await f.api.startSetup(token,input)).ref,ref)
  await assert.rejects(f.api.startSetup(other,input))
  await assert.rejects(f.api.startSetup(token,registration((await makeSetup(f.account,key)).record)))
  await assert.rejects(confirmSetup(record,'0000',f.account,key,challenge))
  await assert.rejects(confirmSetup(record,(await makeSetup(f.account,key)).code,f.account,key,challenge))
  const args={ref,...await confirmSetup(record,code,f.account,key,challenge)}
  await assert.rejects(f.api.finishSetup(other,input,args))
  await assert.rejects(f.api.finishSetup(token,{...input,wrapped:new Uint8Array(60)},args))
  await assert.rejects(f.api.finishSetup(token,input,{...args,approval:args.proof}))
  f.db.exec("CREATE TRIGGER vault_private.fail BEFORE INSERT ON access_events BEGIN SELECT RAISE(ABORT,'failure'); END")
  await assert.rejects(f.api.finishSetup(token,input,args))
  for (const table of ['vaults','devices','sessions','access_events']) {
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM vault_private.'+table).get().n,0)
  }
  f.db.exec('DROP TRIGGER vault_private.fail')
  assert.equal(await f.api.finishSetup(token,input,args),record.device)
  assert.equal(await f.api.finishSetup(token,input,args),record.device)
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM vault_private.access_events').get().n,1)
  await assert.rejects(f.api.startSetup(token,input))
  await f.api.revoke(token,record.device)
  await f.api.finishSetup(token,input,args)
  assert.ok(f.db.prepare('SELECT revoked_at FROM vault_private.sessions').get().revoked_at)
})

test('setup expires without creating a Vault and can restart after fresh verification',async t=>{
  const f=await fixture(t,true), token=f.login()
  const key=await protectionKey()
  const {record,code}=await makeSetup(f.account,key)
  const input=registration(record)
  f.claims.get(token).reauthenticatedAt=f.now
  const {ref,challenge}=await f.api.startSetup(token,input)
  const signatures=await confirmSetup(record,code,f.account,key,challenge)
  f.tick(301)
  f.claims.get(token).reauthenticatedAt=f.now+301
  await assert.rejects(f.api.finishSetup(token,input,{...signatures,ref}))
  const next=await f.api.startSetup(token,input)
  assert.notEqual(next.ref,ref)
  await assert.rejects(f.api.finishSetup(token,input,{...signatures,ref:next.ref}))
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM vault_private.vaults').get().n,0)
})

test('protected local record rejects wrong device, tampering, account changes and late unlock',async()=>{
  const account=id(), key=await protectionKey()
  const {record}=await makeSetup(account,key)
  let active=true
  const local=localVault(structuredClone(record),account,()=>active)
  await assert.rejects(local.withKeys(()=>true))
  await assert.rejects(local.unlock(protectionKey))
  await assert.rejects(localVault(record,id(),()=>true).unlock(()=>key))
  const altered=structuredClone(record)
  altered.local[20]^=1
  await assert.rejects(localVault(altered,account,()=>true).unlock(()=>key))
  await assert.rejects(local.unlock(()=>{local.lock();return key}))
  await local.unlock(()=>key)
  assert.ok(local.unlocked)
  await local.withKeys(({key,signer})=>assert.ok(!key.extractable && !signer.privateKey.extractable))
  await assert.rejects(local.withKeys(()=>{active=false;return true}))
  assert.ok(!local.unlocked)
  local.lock()
})

test('device storage projection excludes recovery code, refuses replacement and reopens after restart',async()=>{
  const {openDeviceStore}=await import('../src/lib/vaultSetup.js')
  const rows=new Map()
  // Minimal IndexedDB transaction double. Never connects to browser storage.
  const factory={open(){
    const req={result:{close(){},transaction(){
      const tx={objectStore:()=>({
        add(record){
          queueMicrotask(()=>{
            if(rows.has(record.account))return tx.onabort()
            rows.set(record.account,structuredClone(record))
            tx.oncomplete()
          })
          return {result:record.account}
        },
        get(account){queueMicrotask(()=>tx.oncomplete());return {result:structuredClone(rows.get(account))}},
      })}
      return tx
    }}}
    queueMicrotask(()=>req.onsuccess())
    return req
  }}
  const account=id(), key=await protectionKey()
  const {record,code}=await makeSetup(account,key)
  const store=await openDeviceStore(factory)
  const profileKey=await crypto.subtle.generateKey({name:'HMAC',length:256,hash:'SHA-256'},false,['sign'])
  const credentialId=crypto.getRandomValues(new Uint8Array(32))
  await store.add({...record,code,protection:key,proof:{...record.proof,code},
    passkey:{profileKey,credentialId,prf:code}})
  await assert.rejects(store.add((await makeSetup(account,key)).record))
  store.close()
  const reopened=await openDeviceStore(factory)
  assert.equal(await reopened.read(id()),null)
  const saved=await reopened.read(account)
  const {passkey,...base}=saved
  assert.deepEqual(base,record)
  assert.deepEqual(Object.keys(passkey).sort(),['credentialId','profileKey'])
  assert.equal(passkey.profileKey.extractable,false)
  assert.deepEqual(passkey.credentialId,credentialId)
  const probe=new Uint8Array([1])
  assert.deepEqual(await crypto.subtle.sign('HMAC',passkey.profileKey,probe),
    await crypto.subtle.sign('HMAC',profileKey,probe))
  const vault=localVault(saved,account,()=>true)
  await vault.unlock(()=>key)
  assert.ok(vault.unlocked)
})

test('pause blocks pull, proof starts and pending proof completion; resume cannot revive revocations',async t=>{
  const f=await fixture(t), token=f.login()
  const device=await f.api.finish(token,await f.enroll(token))
  const pending=await f.api.begin(token,{...f.ctx,returning:device})
  assert.ok(f.allowed(token))
  f.db.exec('UPDATE vault_private.vaults SET sync_paused=1')
  assert.equal(f.allowed(token),false)
  await assert.rejects(f.api.begin(token,{...f.ctx,returning:device}))
  await assert.rejects(f.api.finish(token,{ref:pending.ref,proof:await signRenewalProof(f.pair,pending.challenge)}))
  f.db.exec("UPDATE vault_private.sessions SET revoked_at=CURRENT_TIMESTAMP; UPDATE vault_private.vaults SET sync_paused=0")
  assert.equal(f.allowed(token),false)
  await assert.rejects(f.api.begin(token,{...f.ctx,returning:device}))
})

test('device-only setup requires fresh sign-in and valid first-device proof',async t=>{
  const f=await fixture(t,true), token=f.login(), other=f.login()
  const signer=await newApprover(), pub=await publicBytes(signer), device=id()
  const input={vault:id(),device,pub,deviceOnly:true}
  await assert.rejects(f.api.startSetup(token,input))
  f.claims.get(token).reauthenticatedAt=f.now
  const request=await f.api.startSetup(token,input)
  const sign=async challenge=>{
    const message=new Uint8Array([...new TextEncoder().encode('tracku:first-proof:v1:'),...challenge])
    return new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},signer.privateKey,message))
  }
  const args={ref:request.ref,proof:await sign(request.challenge)}
  await assert.rejects(f.api.finishSetup(other,input,args))
  await assert.rejects(f.api.finishSetup(token,input,{...args,proof:new Uint8Array(64)}))
  assert.equal(await f.api.finishSetup(token,input,args),device)
  const row=f.db.prepare('SELECT recovery_pub,wrapped_key,wrapped_proof FROM vault_private.vaults').get()
  assert.ok(row && row.recovery_pub===null && row.wrapped_key===null && row.wrapped_proof===null)
  const renewed=await f.api.begin(token,{vault:input.vault,revision:1,returning:device})
  await f.api.finish(token,{ref:renewed.ref,proof:await signRenewalProof(signer,renewed.challenge)})
  await f.api.revoke(token,device)
  await assert.rejects(f.api.begin(token,{vault:input.vault,revision:1,returning:device}))
})

import { vaultDeviceHandler } from '../server/vaultDevice.mjs'
import { authorizeBrowser } from '../src/lib/vaultEnrollment.js'

test('browser registration and renewal through the device handler survive a lost response',async t=>{
  const f=await fixture(t,true), vault=id(), token=f.login(), origin='https://tracku.invalid'
  const issuer='https://auth.invalid/auth/v1'
  const session={access_token:token,user:{id:f.account}}
  const claims={iss:issuer,sub:f.account,aud:'authenticated',role:'authenticated',aal:'aal1',
    exp:f.now+3600,session_id:f.claims.get(token).session,amr:[{method:'password',timestamp:f.now-1}]}
  const auth={getClaims:async value=>value===token?{data:{claims}}:{error:true}}
  const handler=vaultDeviceHandler({legacyFixture:true,pool:f.pool,auth,origin,issuer})
  const call=(body,headers={})=>handler(new Request(origin+'/vault-device',{method:'POST',
    headers:{origin,'content-type':'application/json',authorization:'Bearer '+token,...headers},body:JSON.stringify(body)}))
  let drop=true
  const client={auth:{getSession:async()=>({data:{session}})},functions:{invoke:async(name,options)=>{
    assert.equal(name,'vault-device')
    assert.equal(options.headers.Authorization,'Bearer '+token)
    const response=await call(options.body)
    if (drop && options.body.action==='registerFinish' && response.ok) {
      drop=false
      throw new Error('lost receipt')
    }
    return {data:await response.json(),error:!response.ok}
  }}}
  const scope={account:f.account,vault,key:await protectionKey(),isCurrent:()=>true}
  let row={stamp:id(),packet:{account:f.account,vault}}
  const store=async(account,change)=>{
    assert.equal(account,f.account)
    if(change){
      assert.equal(change.expected,row.stamp)
      row={stamp:id(),packet:change.packet,signer:change.signer}
    }
    return structuredClone(row)
  }
  await assert.rejects(authorizeBrowser(client,scope,false,store))
  await assert.rejects(authorizeBrowser(client,scope,true,store),/lost receipt/)
  const device=row.signer.device
  assert.equal(f.db.prepare('SELECT device_id FROM vault_private.devices').get().device_id,device)
  assert.equal(Object.keys(row.signer).sort().join(','),'box,device,pub')
  await assert.rejects(authorizeBrowser(client,scope,true,store))
  await authorizeBrowser(client,scope,false,store)
  assert.deepEqual(f.db.prepare('SELECT action FROM vault_private.access_events').all().map(x=>x.action),['device','renew'])
  const body={action:'renew',vault,device}
  for(const extra of [{account:id()},{proof:'x'},{reauthenticatedAt:f.now},{action:'revoke'}]){
    assert.equal((await call({...body,...extra})).status,403)
  }
  assert.equal((await call(body,{origin:'https://other.invalid'})).status,403)
  assert.equal((await call(body,{authorization:'Bearer invalid'})).status,403)
  claims.iss='https://other.invalid'
  assert.equal((await call(body)).status,403)
  claims.iss=issuer
  await f.api.revoke(token,device)
  await assert.rejects(authorizeBrowser(client,scope,false,store))
})

import {spawnSync} from 'node:child_process'
import {startPairing,fingerprint} from '../src/lib/vaultPairing.js'
import {prepareVaultEdit} from '../src/lib/vaultSync.js'
import {unlockPassword} from '../src/lib/vaultPortable.js'
import {sealVault} from '../src/lib/vaultEnvelope.js'
import {unwrapRecovery} from '../src/lib/vaultAccess.js'

async function pairingFixture(t) {
  const f=await fixture(t,true), phone=f.login(), laptop=f.login(), other=f.login()
  const raw=newRecoveryKey(), account=f.account, origin='https://test.invalid', issuer=origin+'/auth/v1'
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
  const {record,code}=await makeSetup(account,key)
  const {vault}=record
  f.claims.get(phone).reauthenticatedAt=f.now
  const input=registration(record)
  const pending=await f.api.startSetup(phone,input)
  await f.api.finishSetup(phone,input,{ref:pending.ref,...await confirmSetup(record,code,account,key,pending.challenge)})
  const auth={getClaims:async token=>({data:{claims:{iss:issuer,role:'authenticated',aud:'authenticated',
    sub:account,aal:'aal1',exp:f.now+3600,session_id:f.claims.get(token).session}}})}
  const handler=vaultDeviceHandler({legacyFixture:true,pool:f.pool,auth,origin,issuer})
  async function call(token,body){
    const res=await handler(new Request(origin+'/vault-device',{method:'POST',
      headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)}))
    if(!res.ok) throw new Error('denied')
    return res.json()
  }
  const ctx={account,vault,revision:1}
  const secret=await unwrapRecovery(record.wrapped,Buffer.from(code,'base64url'),ctx)
  const master=await crypto.subtle.importKey('raw',secret,'AES-GCM',false,['encrypt','decrypt'])
  const note={id:id(),secret:id(),username:'',folder:'',title:'Synthetic',isNote:true,favourite:true}
  const edit=await prepareVaultEdit(master,{...ctx,item:note.id,base:0},{v:1,type:'note',entry:note})
  let stored,drop=false,lastCollect
  const client={
    auth:{getSession:async()=>({data:{session:{user:{id:account},access_token:laptop}}}),
      onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},
    functions:{invoke:async(name,{body})=>{
      assert.equal(name,'vault-device')
      if(body.action==='collect') lastCollect=body
      const data=await call(laptop,body)
      if(drop && body.action==='collect'){drop=false; throw new Error('offline')}
      return {data}
    }},
    rpc:async(name,p)=>{
      assert.equal(name,'vault_pull')
      return {data:p.p_after===0?[{item_id:note.id,item_revision:1,change_seq:1,envelope:edit.envelope}]:[]}
    },
  }
  const store=async(user,change)=>{
    assert.equal(user,account)
    if(change){assert(change.live());assert(!stored);stored={...change,stamp:id()}}
    return stored
  }
  const attempt=await startPairing(client,account,record.device.replaceAll('-','').slice(0,12),()=>true,store)
  const reviewBody={action:'review',code:attempt.display.code}
  const review=await call(phone,reviewBody)
  const decode=value=>Buffer.from(value,'base64')
  const request={...review,recipient:decode(review.recipient),challenge:decode(review.challenge),pub:decode(review.pub)}
  const comparison=await fingerprint({...request,account,trusted:record.pub})
  assert.equal(comparison,attempt.display.comparison)
  const password=id()
  let packets
  if(process.env.TRACKU_PAIR_SWIFT){
    const input=JSON.stringify({record,review,raw,password,comparison},(_,v)=>v instanceof Uint8Array?Buffer.from(v).toString('base64'):v)
    const run=spawnSync(process.env.TRACKU_PAIR_SWIFT,[],{input,timeout:15000})
    assert.equal(run.status,0,'Swift approval failed')
    packets=JSON.parse(run.stdout)
  } else {
    const local=localVault(record,account,()=>true)
    await local.unlock(async()=>key)
    const delivery=await local.withKeys(({signer})=>approveDevice(secret,signer,ctx,request))
    const salt=newRecoveryKey()
    const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey'])
    const passwordKey=await crypto.subtle.deriveKey({name:'PBKDF2',salt,hash:'SHA-256',iterations:600000},
      base,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const wrapped=await sealVault(passwordKey,{account,vault,item:vault,revision:2},secret)
    const credentials=await sealVault(master,{account,vault,item:review.ref,revision:7},Buffer.concat([salt,wrapped,record.wrapped]))
    packets={delivery:Buffer.from(delivery).toString('base64'),credentials:Buffer.from(credentials).toString('base64')}
  }
  const approval={...reviewBody,action:'approve',ref:review.ref,...packets}
  return {f,phone,laptop,other,attempt,reviewBody,approval,call,password,note,client,store,
    stored:()=>stored,drop:()=>{drop=true},collect:()=>lastCollect}
}

test('pairing binds both sessions and installs an encrypted first pull only after approval',async t=>{
  const x=await pairingFixture(t)
  const finish=pass=>x.attempt.finish(pass,()=>true)
  await assert.rejects(finish(x.password))
  await assert.rejects(x.call(x.other,x.reviewBody))
  await assert.rejects(x.call(x.other,x.approval))
  await assert.rejects(x.call(x.phone,{...x.approval,ref:id()}))
  await x.call(x.phone,x.approval)
  await assert.rejects(x.call(x.phone,x.approval))
  x.drop()
  await assert.rejects(finish(x.password),/offline/)
  await assert.rejects(x.call(x.other,x.collect()))
  await assert.rejects(finish('incorrect'))
  assert.equal(x.stored(),undefined)
  const result=await finish(x.password)
  assert.deepEqual(result.doc.entries,[x.note])
  assert.deepEqual((await unlockPassword(x.stored().packet,x.password)).doc,result.doc)
  assert.equal(x.f.db.prepare('SELECT count(*) AS n FROM vault_private.devices').get().n,2)
  await assert.rejects(finish(x.password))
  const {account,vault}=x.stored().packet
  await authorizeBrowser(x.client,{account,vault,key:result.key,isCurrent:()=>true},false,x.store)
  assert.equal(x.f.db.prepare("SELECT count(*) AS n FROM vault_private.access_events WHERE action='renew'").get().n,1)
})
test('cancelled and expired pairing requests cannot be approved',async t=>{
  const x=await pairingFixture(t)
  await x.attempt.cancel()
  await assert.rejects(x.call(x.phone,x.approval))
  const y=await pairingFixture(t)
  y.f.db.exec('UPDATE vault_private.requests SET expires=0')
  await assert.rejects(y.call(y.phone,y.approval))
})
test('a revoked phone session prevents collecting even after approval',async t=>{
  const x=await pairingFixture(t)
  await x.call(x.phone,x.approval)
  x.f.db.prepare('DELETE FROM auth.sessions WHERE id=?').run(x.f.claims.get(x.phone).session)
  await assert.rejects(x.attempt.finish(x.password,()=>true))
  assert.equal(x.stored(),undefined)
})
