import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomBytes,randomUUID as id} from 'node:crypto'
import {sharedLock,lockHandler} from '../server/vaultLock.mjs'
import {openShared} from '../src/lib/vaultShared.js'
import {editDocument,backupPacket,unlockPassword} from '../src/lib/vaultPortable.js'
import {sealVault} from '../src/lib/vaultEnvelope.js'

function fixture(t) {
  let now=1700000000
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`ATTACH ':memory:' AS vault_private;
    CREATE TABLE vault_private.vaults(owner_id text primary key,vault_id text unique,key_revision integer default 1,sync_paused int default 0,lock_version text);
    CREATE TABLE vault_private.shared_locks(owner_id text primary key,box blob,recovery_box blob,version text,failures int default 0,retry_at int default 0);
    CREATE TABLE vault_private.sessions(owner_id text,session_id text,device_id text,proof_type text,key_revision int,verified_at text,expires_at text,refresh_hash blob,lock_version text,revoked_at text,primary key(owner_id,session_id));
    CREATE TABLE approvals(ref text,hash blob,session text);
    CREATE TABLE vault_private.requests(owner_id text);
    CREATE TABLE vault_private.devices(owner_id text,device_id text,revoked_at text);
    CREATE TABLE vault_private.items(owner_id text,item_id text,item_revision int,envelope blob);`)
  const login=new Map(),account=id(),pepper=randomBytes(32).toString('base64')
  function signIn(user=account){
    const token=id()
    login.set(token,{account:user,session:id(),aal:'aal1',expires:now+7200})
    return token
  }
  let session
  const pool={connect:()=>({release(){},query:(sql,params=[])=>{
    if(sql.startsWith('SELECT set_config')) session=params[1]
    if(sql.includes('consume_recovery')) {
      const consumed=db.prepare('DELETE FROM approvals WHERE ref=? AND hash=? AND session=?').run(...params,session).changes===1
      return {rows:[{consumed}]}
    }
    if(sql.startsWith('SET LOCAL ROLE') || sql.startsWith('SELECT set_config')) return {rows:[]}
    if(sql.includes('device_session_live()')) return {rows:[{ok:true}]}
    const args=[]
    const q=sql.replace(' FOR UPDATE','').replace(/\$(\d+)/g,(_,n)=>{args.push(params[n-1]);return '?'})
    return {rows:db.prepare(q).all(...args)}
  }})}
  const service=sharedLock(pool,token=>login.get(token),pepper,()=>now,randomBytes(32).toString("base64"))
  return {db,pool,account,signIn,service,login,tick:n=>{now+=n}}
}
test('same PIN across devices, persistent cooldown, change and stale grants',async t=>{
  const {db,signIn,service,tick}=fixture(t)
  const phone=signIn(),web=signIn(),other=signIn(id())
  const args={action:'create',kind:'pin6',secret:'012345'}
  const first=await service(phone,args)
  await assert.rejects(service(web,args))
  await assert.rejects(service(other,{action:'unlock',secret:args.secret}))
  const unlock=(who,secret)=>service(who,{action:'unlock',secret})
  const second=await unlock(web,args.secret)
  assert.equal(second.key,first.key)
  for(const who of [web,phone,web]) assert.equal((await unlock(who,'wrong')).retryAfter,0)
  assert.equal((await unlock(phone,'wrong')).retryAfter,5)
  assert.equal((await unlock(web,args.secret)).retryAfter,5)
  tick(6)
  const updated=await service(phone,{action:'change',current:args.secret,kind:'pin4',secret:'0007'})
  assert.equal(updated.key,first.key)
  await assert.rejects(service(web,{action:'refresh',refresh:second.refresh}))
  await assert.rejects(service(phone,{action:'refresh',refresh:first.refresh}))
  assert.equal((await unlock(web,args.secret)).retryAfter,0)
  const renewed=await unlock(web,'0007')
  assert.equal(renewed.key,first.key)
  const refresh=await service(web,{action:'refresh',refresh:renewed.refresh})
  assert.equal(refresh.key,undefined)
  const lock=db.prepare('SELECT * FROM vault_private.shared_locks').get()
  assert.equal(lock.box.length,92)
  assert.equal(lock.failures,0)
  assert(!Buffer.from(lock.box).includes(Buffer.from(first.key,'base64')))
  db.exec('UPDATE vault_private.vaults SET sync_paused=1')
  await assert.rejects(unlock(web,'0007'))
  db.exec("UPDATE vault_private.vaults SET sync_paused=0; UPDATE vault_private.sessions SET revoked_at='now'")
  await assert.rejects(unlock(web,'0007'))
})
test('lost setup receipt, browser restart and normalized password keep the same key',async t=>{
  const {account,service,signIn}=fixture(t)
  const token=signIn(),secret='synthetic-test-café'
  const first=await service(token,{action:'create',kind:'password',secret})
  const client={auth:{getSession:async()=>({data:{session:{user:{id:account},access_token:token}}})},
    functions:{invoke:async(name,{body})=>{assert.equal(name,'vault-lock');return {data:await service(token,body)}}}}
  let saved
  const store=async(_,row)=>{saved={packet:row.packet,stamp:id()};return saved}
  const result=await openShared(client,account,null,'unlock',{secret:secret.normalize('NFD')},()=>true,store)
  assert.equal(saved.packet.vault,first.vault)
  assert.equal(result.opened.doc.entries.length,0)
  assert.deepEqual(Object.keys(saved.packet).sort(),['account','ciphertext','vault','version'])
  await assert.rejects(openShared(client,account,saved,'unlock',{secret:'wrong'},()=>true,store))
  assert.equal((await openShared(client,account,saved,'unlock',{secret},()=>true,store)).opened.doc.revision,result.opened.doc.revision)
})
test('legacy migration retains UUID, item bytes and queue, rejects replacement',async t=>{
  const {account,service,signIn}=fixture(t)
  const token=signIn(),vault=id(),current=id()
  const raw=randomBytes(32),salt=randomBytes(32)
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
  const base=await crypto.subtle.importKey('raw',Buffer.from(current),'PBKDF2',false,['deriveKey'])
  const kek=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt'])
  const wrapped=await sealVault(kek,{account,vault,item:vault,revision:2},raw)
  const {packet}=await editDocument({version:1,account,vault,salt:salt.toString('base64'),wrapped:Buffer.from(wrapped).toString('base64'),recovery:''},key,
    {folders:[],entries:[],ancestors:[],revision:id()})
  const saved={packet,stamp:id(),replica:randomBytes(32)}
  const client={auth:{getSession:async()=>({data:{session:{user:{id:account},access_token:token}}})},
    functions:{invoke:async(_, {body})=>({data:await service(token,body)})}}
  const store=async(_,row)=>{assert.equal(row.expected,saved.stamp);return {...saved,packet:row.packet}}
  const input={secret:'0037',kind:'pin4',current}
  await assert.rejects(openShared(client,account,saved,'migrate',{...input,current:'wrong'},()=>true,store))
  const result=await openShared(client,account,saved,'migrate',input,()=>true,store)
  assert.equal(result.row.packet.ciphertext,packet.ciphertext)
  assert.equal(result.row.replica,saved.replica)
  const restored=await service(signIn(),{action:'unlock',secret:input.secret})
  assert.equal(restored.key,raw.toString('base64'))
  assert.equal(restored.vault,vault)
  const backupPassword=id()
  const backup=await backupPacket(result.row.packet,raw,backupPassword)
  assert.equal(backup.version,1)
  await assert.rejects(unlockPassword(backup,input.secret))
  assert.deepEqual((await unlockPassword(backup,backupPassword)).doc,result.opened.doc)
  await assert.rejects(openShared(client,account,saved,'migrate',input,()=>true,store))
})

test('invalid PIN choices and short passwords are rejected without provisioning',async t=>{
  const {signIn,service,db}=fixture(t)
  const token=signIn()
  for (const [kind,secret] of [['pin6','1234'],['pin4','00a1'],['pin6','1234567'],['password','short'],['pin','1234']]) {
    await assert.rejects(service(token,{action:'create',kind,secret}))
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM vault_private.vaults').get().n,0)
})
test('a failed commit leaves the previous lock and grants usable',async t=>{
  const {db,signIn,service}=fixture(t)
  const phone=signIn()
  const old=await service(phone,{action:'create',kind:'pin4',secret:'1000'})
  db.exec("CREATE TRIGGER vault_private.fail BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'fail'); END")
  await assert.rejects(service(phone,{action:'change',current:'1000',kind:'pin6',secret:'123456'}))
  db.exec('DROP TRIGGER vault_private.fail')
  assert.equal((await service(phone,{action:'refresh',refresh:old.refresh})).vault,old.vault)
  assert.equal((await service(phone,{action:'unlock',secret:'1000'})).key,old.key)
})
test('server refuses pairing and registration on the legacy production handler',async()=>{
  const {vaultDeviceHandler}=await import('../server/vaultDevice.mjs')
  const handler=vaultDeviceHandler({origin:'https://test.invalid',pool:{},auth:{}})
  for(const action of ['locate','pair','review','approve','collect','register','registerFinish']){
    const result=await handler(new Request('https://test.invalid',{method:'POST',headers:{
      Authorization:'Bearer example','Content-Type':'application/json'},body:JSON.stringify({action,code:'123456789abc'})}))
    assert.equal(result.status,403)
  }
})
test('recovery requires the requester proof, preserves the key and invalidates prior online access',async t=>{
  const {db,service,signIn,login}=fixture(t)
  const phone=signIn(),web=signIn()
  const initial=await service(phone,{action:'create',kind:'pin6',secret:'004981'})
  const proof=randomBytes(32)
  const args={action:'recover',request:id(),proof:proof.toString('base64'),kind:'pin4',secret:'0301'}
  await assert.rejects(service(web,args))
  db.prepare('INSERT INTO approvals VALUES(?,?,?)').run(args.request,createHash('sha256').update(proof).digest(),login.get(web).session)
  await assert.rejects(service(phone,args))
  await assert.rejects(service(web,{...args,proof:randomBytes(32).toString('base64')}))
  const original=db.prepare('SELECT recovery_box FROM vault_private.shared_locks').get().recovery_box
  db.prepare('UPDATE vault_private.shared_locks SET recovery_box=?').run(randomBytes(60))
  await assert.rejects(service(web,args))
  db.prepare('UPDATE vault_private.shared_locks SET recovery_box=?').run(original)
  const result=await service(web,args)
  assert.equal(result.key,initial.key)
  assert.equal(result.vault,initial.vault)
  await assert.rejects(service(web,args))
  await assert.rejects(service(phone,{action:'refresh',refresh:initial.refresh}))
  assert.equal((await service(phone,{action:'unlock',secret:'004981'})).retryAfter,0)
  assert.equal((await service(phone,{action:'unlock',secret:args.secret})).key,initial.key)
})
test('existing locks enroll only after a correct credential',async t=>{
  const {db,service,signIn}=fixture(t)
  const token=signIn(),secret='011217'
  await service(token,{action:'create',kind:'pin6',secret})
  db.exec('UPDATE vault_private.shared_locks SET recovery_box=NULL')
  const box=()=>db.prepare('SELECT recovery_box FROM vault_private.shared_locks').get().recovery_box
  await service(token,{action:'unlock',secret:'011218'})
  assert.equal(box(),null)
  await service(token,{action:'unlock',secret})
  assert.equal(box().length,60)
})

test('HTTP recovery uses verified account and original session, with no cacheable secrets',async t=>{
  const {db,pool,account,signIn,login}=fixture(t)
  const phone=signIn(), browser=signIn(), anotherLogin=signIn()
  const origin='https://web.example.test',issuer='https://auth.example.test/auth/v1'
  const auth={getClaims:async token=>{
    const user=login.get(token)
    if(!user) return {error:true}
    return {data:{claims:{sub:user.account,session_id:user.session,iss:issuer,aal:user.aal,
      role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+1200}}}
  }}
  const handler=lockHandler({pool,auth,origin,issuer,pepper:randomBytes(32).toString('base64'),
    recoverySecret:randomBytes(32).toString('base64')})
  async function post(token,body,from=origin) {
    const headers={'Content-Type':'application/json; charset=utf-8',Authorization:'Bearer '+token}
    if(from) headers.Origin=from
    const response=await handler(new Request('https://api.example.test/vault-lock',{
      method:'POST',headers,body:JSON.stringify(body)}))
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.equal(response.headers.get('access-control-allow-origin'),origin)
    const result=await response.json()
    if(!response.ok) assert.deepEqual(result,{error:'Vault unavailable'})
    return {status:response.status,result}
  }
  const setup={action:'create',kind:'pin6',secret:'008301'}
  const first=await post(phone,setup,null)
  assert.equal(first.status,200)
  assert.equal(first.result.account,account)
  const proof=randomBytes(32),ref=id()
  db.prepare('INSERT INTO approvals VALUES(?,?,?)').run(ref,createHash('sha256').update(proof).digest(),login.get(browser).session)
  const reset={action:'recover',proof:proof.toString('base64'),request:ref,kind:'pin6',secret:'004726'}
  assert.equal((await post(browser,reset,'https://other.example.test')).status,403)
  assert.equal((await post(id(),reset)).status,403)
  assert.equal((await post(anotherLogin,{...reset,session_id:login.get(browser).session,account})).status,403)
  const recovery=await post(browser,reset)
  assert.equal(recovery.status,200)
  assert.equal(recovery.result.vault,first.result.vault)
  assert.equal(recovery.result.key,first.result.key)
  assert.equal((await post(browser,reset)).status,403)
  const reopened=await post(phone,{action:'unlock',secret:reset.secret},null)
  assert.equal(reopened.status,200)
  assert.equal(reopened.result.key,first.result.key)
})

test('only creation seeds Personal, Work and Travel before replica sync',async t=>{
  const {account,service,signIn}=fixture(t)
  const token=signIn(),secret='0007'
  const client={auth:{getSession:async()=>({data:{session:{user:{id:account},access_token:token}}})},
    functions:{invoke:async(_, {body})=>({data:await service(token,body)})}}
  const store=async(_,row)=>({packet:row.packet,stamp:id()})
  const created=await openShared(client,account,null,'create',{kind:'pin4',secret},()=>true,store)
  assert.deepEqual(created.opened.doc.folders.map(f=>f.name),['Personal','Work','Travel'])
  const second=await openShared(client,account,null,'unlock',{secret},()=>true,store)
  assert.deepEqual(second.opened.doc.folders,[])
})
