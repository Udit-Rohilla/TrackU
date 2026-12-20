import test from 'node:test'
import assert from 'node:assert/strict'
import {syncGrantedVault} from '../src/lib/vaultGrant.js'
import {editDocument} from '../src/lib/vaultPortable.js'

async function fixture(entries=[]) {
  const account=crypto.randomUUID(), vault=crypto.randomUUID()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const scope={account,vault,key,isCurrent:()=>true}
  const session={user:{id:account},access_token:crypto.randomUUID()}
  const {packet}=await editDocument({account,vault},key,{revision:crypto.randomUUID(),ancestors:[],folders:[],entries})
  let row={packet,stamp:crypto.randomUUID()}
  const calls=[]
  const auth={getSession:async()=>({data:{session}}),onAuthStateChange(callback){
    auth.notify=callback
    return {data:{subscription:{unsubscribe(){auth.notify=null}}}}
  }}
  const client={auth,async rpc(name,params){
    calls.push([name,params])
    return client.respond?.(calls.length) ?? {data:[]}
  }}
  const store=async(id,change)=>{
    assert.equal(id,account)
    if(change){
      assert.equal(change.expected,row.stamp)
      assert(change.live())
      row={packet:change.packet,replica:change.replica,stamp:crypto.randomUUID()}
    }
    return row
  }
  return {client,scope,session,calls,row:()=>row,run:()=>syncGrantedVault(client,scope,store)}
}
test('grant probe precedes the first page and never sends credentials as parameters',async()=>{
  const f=await fixture()
  const result=await f.run()
  assert.equal(result.conflict,false)
  assert.deepEqual(f.calls[0],['vault_pull',{p_vault:f.scope.vault,p_after:Number.MAX_SAFE_INTEGER,p_limit:1}])
  assert.equal(f.calls[1][1].p_after,0)
  assert.equal(f.client.auth.notify,null)
})
test('approval denied before sync or revoked during pull stops the run',async()=>{
  for(const deniedAt of [1,2]){
    const f=await fixture()
    f.client.respond=n=>n===deniedAt ? {error:{code:'42501'}} : {data:[]}
    await assert.rejects(f.run(),{code:'42501'})
    assert.equal(f.calls.length,deniedAt)
    assert.equal(f.client.auth.notify,null)
  }
})
test('locked, signed out, changed account or replacement session cannot finish',async()=>{
  for(const mode of ['locked','signed out','changed','replacement']){
    const f=await fixture()
    if(mode==='locked') f.scope.isCurrent=()=>false
    if(mode==='changed') f.session.user.id=crypto.randomUUID()
    f.client.respond=()=>{
      f.client.auth.notify('SIGNED_IN',mode==='signed out'?null:{...f.session,access_token:crypto.randomUUID()})
      return {data:[]}
    }
    await assert.rejects(f.run(),{code:'42501'})
    assert(f.calls.length<=1)
    assert(!f.client.auth.notify)
  }
})

test('revocation on upload preserves the staged mutation for an approved retry',async()=>{
  const note={id:crypto.randomUUID(),title:'test',secret:crypto.randomUUID(),username:'',favourite:false,isNote:true,folder:''}
  const f=await fixture([note])
  f.client.respond=n=>n===3 ? {error:{code:'42501'}} : {data:[]}
  await assert.rejects(f.run(),{code:'42501'})
  assert.equal(f.calls[2][0],'vault_push')
  assert(f.row().replica instanceof Uint8Array)
  assert(!JSON.stringify(f.calls).includes(note.secret))
  f.client.respond=n=>n===5 ? {data:1} : {data:[]}
  const result=await f.run()
  assert.deepEqual(f.calls[4],f.calls[2])
  assert.deepEqual(result.doc.entries,[note])
})
test('failed and malformed grant probes cannot start local publication',async()=>{
  for (const reply of [{data:[{}]}, {data:null}, {error:{code:'offline'}}]){
    const f=await fixture()
    const before=f.row()
    f.client.respond=()=>reply
    await assert.rejects(f.run())
    assert.equal(f.calls.length,1)
    assert.equal(f.row(),before)
    assert.equal(f.client.auth.notify,null)
  }
})
