import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preparePasskeySetup, passkeyVault } from '../src/lib/vaultPasskey.js'
import { registration } from '../src/lib/vaultSetup.js'
import { verifyVaultProof } from '../server/vaultAuthority.mjs'

const random = () => crypto.getRandomValues(new Uint8Array(32))
const live = () => true

// Model a user-verified credential, without creating a passkey on the host.
function authenticator() {
  const id = random()
  const output = random()
  const fake = {
    flags:5, supported:true, wrong:false, rawId:id,
    async create({publicKey}) {
      assert.equal(publicKey.authenticatorSelection.userVerification,'required')
      assert.ok(publicKey.extensions.prf)
      return { type:'public-key',rawId:id.slice().buffer,
        getClientExtensionResults:()=>({prf:{enabled:fake.supported}}) }
    },
    async get({publicKey,signal}) {
      assert.equal(publicKey.userVerification,'required')
      assert.deepEqual(publicKey.allowCredentials[0].id,id)
      assert.equal(publicKey.extensions.prf.eval.first.byteLength,32)
      await fake.beforeReturn?.(signal)
      const auth = new Uint8Array(37)
      auth[32]=fake.flags
      const first=(fake.wrong?random():output.slice()).buffer
      return {type:'public-key',rawId:fake.rawId.slice().buffer,response:{authenticatorData:auth.buffer},
        getClientExtensionResults:()=>fake.supported?{prf:{results:{first}}}:{}}
    },
  }
  return fake
}

test('verified browser unlock, confirmation and lock work after a structured clone',async()=>{
  const auth=authenticator(), account=crypto.randomUUID()
  const {code,record}=await preparePasskeySetup(account,live,undefined,auth)
  assert.ok(!record.passkey.profileKey.extractable)
  await assert.rejects(crypto.subtle.exportKey('raw',record.passkey.profileKey))
  assert.ok(!('passkey' in registration(record)))
  const session=passkeyVault(structuredClone(record),account,live,auth)
  const challenge=random()
  const {proof,approval}=await session.confirm(code,challenge)
  assert.ok(verifyVaultProof({pub:record.pub,approver:null,challenge},
    {recovery:record.proof.publicKey,recovery_used:false},null,proof,approval))
  assert.ok(!session.unlocked)
  await session.unlock()
  await session.withKeys(({key})=>assert.ok(!key.extractable))
  session.lock()
  await assert.rejects(session.withKeys(()=>true))
})

test('profile key, credential, PRF and user verification are all required',async()=>{
  const auth=authenticator(), account=crypto.randomUUID()
  const {record}=await preparePasskeySetup(account,live,undefined,auth)
  const session=passkeyVault(record,account,live,auth)
  const copy=structuredClone(record)
  copy.passkey.profileKey=await crypto.subtle.generateKey({name:'HMAC',length:256,hash:'SHA-256'},false,['sign'])
  await assert.rejects(passkeyVault(copy,account,live,auth).unlock())
  assert.throws(()=>passkeyVault(record,crypto.randomUUID(),live,auth))
  for (const flags of [0,1,4]) {
    auth.flags=flags
    await assert.rejects(session.unlock())
  }
  auth.flags=5
  auth.wrong=true
  await assert.rejects(session.unlock())
  auth.wrong=false
  auth.rawId=random()
  await assert.rejects(session.unlock())
  auth.rawId=record.passkey.credentialId
  auth.supported=false
  await assert.rejects(session.unlock())
  await assert.rejects(preparePasskeySetup(account,live,undefined,auth))
  assert.ok(!session.unlocked)
})

test('cancellation, account change and background lock discard pending results',async()=>{
  const auth=authenticator(),account=crypto.randomUUID()
  let current=true
  const {record,code}=await preparePasskeySetup(account,live,undefined,auth)
  const session=passkeyVault(record,account,()=>current,auth)
  auth.beforeReturn=()=>{throw new DOMException('cancel','NotAllowedError')}
  await assert.rejects(session.unlock(),{name:'NotAllowedError'})
  auth.beforeReturn=signal=>{session.lock();assert.ok(signal.aborted)}
  await assert.rejects(session.unlock())
  await assert.rejects(session.confirm(code,random()))
  auth.beforeReturn=()=>{current=false}
  await assert.rejects(session.unlock())
  assert.ok(!session.unlocked)
})
