// Isolated first-device flow. The protection key must come from a verified
// device unlock, never directly from a PIN or from the local record.
import { newRecoveryKey, wrapRecovery, unwrapRecovery, publicBytes } from './vaultAccess.js'
import { createRecoveryProof, signRecoveryProof, signRecipientProof } from './vaultProof.js'

const encoder = new TextEncoder()
const { subtle } = globalThis.crypto
const curve = { name: 'ECDSA', namedCurve: 'P-256' }
const id = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function check(value) {
  if (!value) throw new Error('Vault setup or unlock failed')
}
function scope({ account, vault }) { return { account, vault, revision: 1 } }
function aad({ account, vault, device, pub }) {
  check([account,vault,device].every(value => typeof value === 'string' && id.test(value)))
  check(pub instanceof Uint8Array && pub.length === 65)
  const label = encoder.encode(`tracku:local:v1:${account}:${vault}:${device}:1:`)
  const result = new Uint8Array(label.length + pub.length)
  result.set(label)
  result.set(pub, label.length)
  return result
}
function encodeCode(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
}
function decodeCode(code) {
  check(typeof code === 'string' && /^[A-Za-z0-9_-]{43}$/.test(code))
  const bytes = Uint8Array.from(atob(code.replaceAll('-','+').replaceAll('_','/')+'='), c => c.charCodeAt(0))
  check(encodeCode(bytes) === code)
  return bytes
}
function checkKey(key) {
  check(key instanceof CryptoKey && key.algorithm.name === 'AES-GCM' &&
    key.algorithm.length === 256 && !key.extractable && key.usages.includes('decrypt'))
}

// Only this encrypted record may be persisted locally. Never serialize the
// returned Draft as it includes the recovery code for one-time presentation.
export async function makeSetup(account, protection, device = crypto.randomUUID()) {
  checkKey(protection)
  const identity = { account, vault: crypto.randomUUID(), device }
  const key = crypto.getRandomValues(new Uint8Array(32))
  const recovery = newRecoveryKey()
  let payload
  try {
    const signer = await subtle.generateKey(curve, true, ['sign','verify'])
    const pub = await publicBytes(signer)
    const der = new Uint8Array(await subtle.exportKey('pkcs8', signer.privateKey))
    payload = new Uint8Array(32 + der.length)
    payload.set(key)
    payload.set(der, 32)
    der.fill(0)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const sealed = await subtle.encrypt({ name:'AES-GCM', iv,
      additionalData:aad({...identity,pub}) }, protection, payload)
    const local = new Uint8Array(12 + sealed.byteLength)
    local.set(iv)
    local.set(new Uint8Array(sealed), 12)
    const wrapped = await wrapRecovery(key, recovery, scope(identity))
    const proof = await createRecoveryProof(recovery, scope(identity))
    return { code: encodeCode(recovery), record: { ...identity, pub, wrapped, proof, local } }
  } finally {
    payload?.fill(0)
    key.fill(0)
    recovery.fill(0)
  }
}

async function openLocal(record, account, protection, recovery) {
  checkKey(protection)
  const { local, pub } = record
  check(record.account === account && local instanceof Uint8Array && local.length > 60 && local.length <= 600)
  const raw = new Uint8Array(await subtle.decrypt({name:'AES-GCM', iv:local.subarray(0,12),
    additionalData:aad(record)}, protection, local.subarray(12)))
  try {
    if (recovery) {
      const restored = await unwrapRecovery(record.wrapped,recovery,scope(record))
      try { check(restored.every((b,i) => raw[i] === b)) } finally { restored.fill(0) }
    }
    const key = await subtle.importKey('raw',raw.subarray(0,32),'AES-GCM',false,['encrypt','decrypt'])
    const privateKey = await subtle.importKey('pkcs8',raw.subarray(32),curve,false,['sign'])
    const publicKey = await subtle.importKey('raw',pub,curve,true,['verify'])
    const test = crypto.getRandomValues(new Uint8Array(32))
    const algorithm = {name:'ECDSA',hash:'SHA-256'}
    check(await subtle.verify(algorithm,publicKey,await subtle.sign(algorithm,privateKey,test),test))
    return { key, signer:{privateKey,publicKey} }
  } finally { raw.fill(0) }
}

// Whitelist server fields. The local packet and recovery code stay off the network.
export function registration({ vault,device,pub,wrapped,proof }) {
  return { vault,device,pub,wrapped,recoveryPub:proof.publicKey,recoveryWrapped:proof.wrapped }
}
export async function confirmSetup(record, code, account, protection, challenge) {
  const snapshot = structuredClone(record)
  const nonce = new Uint8Array(challenge)
  check(nonce.length === 32)
  const recovery = decodeCode(code)
  try {
    const { signer } = await openLocal(snapshot,account,protection,recovery)
    const approval = await signRecoveryProof(recovery,scope(snapshot),snapshot.proof,nonce)
    const proof = await signRecipientProof(signer,nonce)
    return {proof,approval}
  } finally { recovery.fill(0) }
}

// Releasing a local key is not a sync grant. Require a separate signed renewal.
// Lock invalidates pending work even if the same account unlocks again.
export function localVault(record, account, isCurrent) {
  const snapshot = structuredClone(record)
  let generation = 0, keys
  function lock() { generation++; keys = undefined }
  function current(epoch) { return epoch === generation && isCurrent() }
  return {
    lock,
    get unlocked() { return !!keys && isCurrent() },
    async unlock(getProtection) {
      lock()
      const epoch = generation
      check(current(epoch))
      const protection = await getProtection()
      check(current(epoch))
      const candidate = await openLocal(snapshot,account,protection)
      check(current(epoch))
      keys = candidate
    },
    async withKeys(operation) {
      const epoch = generation
      check(keys && current(epoch))
      const result = await operation(keys, () => current(epoch))
      check(current(epoch))
      return result
    },
  }
}

// Store only encrypted material and public identifiers. Structured cloning
// keeps byte arrays intact. A duplicate account fails rather than overwriting.
function storedRecord({account,vault,device,pub,local,wrapped,proof}) {
  aad({account,vault,device,pub})
  check(local instanceof Uint8Array && local.length > 60 && local.length <= 600)
  check(wrapped instanceof Uint8Array && wrapped.length === 60)
  check(proof.publicKey instanceof Uint8Array && proof.publicKey.length === 65)
  check(proof.wrapped instanceof Uint8Array && proof.wrapped.length >= 29 && proof.wrapped.length <= 512)
  return {account,vault,device,pub,local,wrapped,
    proof:{publicKey:proof.publicKey,wrapped:proof.wrapped}}
}

// Project only the opaque credential ID and a browser-bound CryptoKey. Do not
// retain the PRF output, passkey response, draft or any derived AES key.
function storedDevice(record) {
  const copy = storedRecord(record)
  if (record.passkey !== undefined) {
    const {credentialId, profileKey} = record.passkey
    check(credentialId instanceof Uint8Array && credentialId.length > 0 && credentialId.length <= 1023)
    check(profileKey instanceof CryptoKey && !profileKey.extractable &&
      profileKey.algorithm.name === 'HMAC' && profileKey.algorithm.hash.name === 'SHA-256' &&
      profileKey.algorithm.length === 256 && profileKey.usages.includes('sign'))
    copy.passkey = {credentialId,profileKey}
  }
  return structuredClone(copy)
}

export async function openDeviceStore(factory = indexedDB) {
  const db = await new Promise((resolve,reject) => {
    const opening = factory.open('tracku-vault-device-v1',1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('devices',{keyPath:'account'})
    opening.onerror = () => reject(new Error('Device storage unavailable'))
    opening.onsuccess = () => resolve(opening.result)
  })
  db.onversionchange = () => db.close()
  function perform(mode,operation) {
    return new Promise((resolve,reject)=>{
      const tx = db.transaction('devices',mode)
      const req = operation(tx.objectStore('devices'))
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(new Error('Vault device storage transaction failed'))
    })
  }
  return {
    add:record=>perform('readwrite',store=>store.add(storedDevice(record))),
    async read(account) {
      check(typeof account === 'string' && id.test(account))
      const record = await perform('readonly',store=>store.get(account))
      if (!record) return null
      check(record.account === account)
      return storedDevice(record)
    },
    close:()=>db.close(),
  }
}
