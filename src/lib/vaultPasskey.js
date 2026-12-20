// Local unlock only. No WebAuthn assertion or extension results go to the
// server. TrackU sign-in, device approval and a sync grant remain separate.
import { makeSetup, confirmSetup, localVault } from './vaultSetup.js'

const { subtle } = globalThis.crypto
const random = () => crypto.getRandomValues(new Uint8Array(32))
const utf8 = new TextEncoder()
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
function check(valid) {
  if (!valid) throw new Error('Vault passkey unlock unavailable')
}
function browser() {
  check(globalThis.isSecureContext && globalThis.PublicKeyCredential && navigator.credentials)
  return navigator.credentials
}
function credentialBytes(result) {
  check(result?.type === 'public-key' && result.rawId instanceof ArrayBuffer &&
    result.rawId.byteLength > 0 && result.rawId.byteLength <= 1023)
  return new Uint8Array(result.rawId)
}
function active(isCurrent, signal) {
  check(!signal?.aborted && isCurrent())
}

async function protection(credentials, account, device, binding, isCurrent, signal) {
  active(isCurrent, signal)
  check(uuid.test(account) && uuid.test(device))
  const { profileKey, credentialId } = binding
  check(profileKey instanceof CryptoKey && !profileKey.extractable &&
    profileKey.algorithm.name === 'HMAC' && profileKey.algorithm.hash.name === 'SHA-256' &&
    profileKey.algorithm.length === 256 && profileKey.usages.includes('sign'))
  check(credentialId instanceof Uint8Array && credentialId.length > 0 && credentialId.length <= 1023)
  const label = utf8.encode(`tracku:browser:v1:${account}:${device}:`)
  const salt = await subtle.digest('SHA-256', label)
  active(isCurrent, signal)
  const result = await credentials.get({signal,publicKey:{
    challenge:random(), userVerification:'required', timeout:60000,
    allowCredentials:[{type:'public-key',id:credentialId.slice()}],
    extensions:{prf:{eval:{first:salt}}},
  }})
  active(isCurrent, signal)
  const returned = credentialBytes(result)
  check(returned.length === credentialId.length && returned.every((v,i)=>v === credentialId[i]))
  const auth = new Uint8Array(result.response.authenticatorData)
  // WebAuthn authenticator data begins with rpIdHash (32 bytes), then flags.
  check(auth.length >= 37 && (auth[32] & 0x05) === 0x05)
  const first = result.getClientExtensionResults()?.prf?.results?.first
  check(first instanceof ArrayBuffer && first.byteLength === 32)
  const data = new Uint8Array(label.length + 32)
  data.set(label)
  data.set(new Uint8Array(first),label.length)
  try {
    const secret = new Uint8Array(await subtle.sign('HMAC',profileKey,data))
    try {
      const key = await subtle.importKey('raw',secret,'AES-GCM',false,['encrypt','decrypt'])
      active(isCurrent, signal)
      return key
    } finally { secret.fill(0) }
  } finally {
    data.fill(0)
    new Uint8Array(first).fill(0)
  }
}

// Call only from an explicit setup action on the intended production origin.
// If the second prompt is canceled, the authenticator can retain an unused
// passkey. No Vault record has been committed at this stage.
export async function bindPasskey(account, isCurrent, signal, credentials = browser()) {
  active(isCurrent,signal)
  check(uuid.test(account))
  const device = crypto.randomUUID()
  const created = await credentials.create({signal,publicKey:{
    challenge:random(),rp:{name:'TrackU Vault'},
    user:{id:random(),name:'TrackU Vault '+device.slice(0,8),displayName:'TrackU Vault'},
    pubKeyCredParams:[{type:'public-key',alg:-7}],
    authenticatorSelection:{residentKey:'required',userVerification:'required'},
    attestation:'none',extensions:{prf:{}},timeout:60000,
  }})
  active(isCurrent,signal)
  const credentialId = credentialBytes(created).slice()
  check(created.getClientExtensionResults()?.prf?.enabled !== false)
  const profileKey = await subtle.generateKey({name:'HMAC',hash:'SHA-256',length:256},false,['sign'])
  const passkey = {credentialId,profileKey}
  const key = await protection(credentials,account,device,passkey,isCurrent,signal)
  return {key, device, passkey}
}

export function unlockBinding(account, device, passkey, isCurrent, signal, credentials = browser()) {
  return protection(credentials,account,device,passkey,isCurrent,signal)
}

export async function preparePasskeySetup(account, isCurrent, signal, credentials = browser()) {
  const {key,device,passkey} = await bindPasskey(account,isCurrent,signal,credentials)
  const draft = await makeSetup(account,key,device)
  active(isCurrent,signal)
  draft.record.passkey = passkey
  return draft
}

export function passkeyVault(record, account, isCurrent, credentials = browser()) {
  const saved = structuredClone(record)
  check(account === saved.account && saved.passkey)
  const session = localVault(saved,account,isCurrent)
  let generation = 0
  let prompt
  function lock() {
    generation++
    prompt?.abort()
    session.lock()
  }
  function begin() {
    lock()
    const started = generation
    prompt = new AbortController()
    return { live:()=>started === generation && isCurrent(), signal:prompt.signal }
  }
  return {
    lock,
    get unlocked() { return session.unlocked },
    withKeys:session.withKeys,
    async unlock() {
      const {live,signal} = begin()
      return session.unlock(()=>protection(credentials,account,saved.device,saved.passkey,live,signal))
    },
    async confirm(code,challenge) {
      const {live,signal} = begin()
      const nonce = new Uint8Array(challenge)
      const key = await protection(credentials,account,saved.device,saved.passkey,live,signal)
      const signed = await confirmSetup(saved,code,account,key,nonce)
      active(live,signal)
      return signed
    },
  }
}
