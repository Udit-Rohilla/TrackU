// Local primitives only. Enrollment, trusted public keys and the current key
// revision must come from independently verified state, never the relay packet.
const { subtle } = globalThis.crypto
const utf8 = new TextEncoder()
const curve = { name: 'ECDH', namedCurve: 'P-256' }
const signature = { name: 'ECDSA', hash: 'SHA-256' }
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const random = size => crypto.getRandomValues(new Uint8Array(size))

function check(ok) {
  if (!ok) throw new Error('Invalid Vault access request')
}
function copy(value, size) {
  check(value instanceof Uint8Array && value.length === size)
  return new Uint8Array(value)
}
function join(...parts) {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    result.set(p, offset)
    offset += p.length
  }
  return result
}
function scope({ account, vault, revision }) {
  check(typeof account === 'string' && uuid.test(account) && typeof vault === 'string' && uuid.test(vault))
  check(Number.isSafeInteger(revision) && revision > 0)
  return [account.toLowerCase(), vault.toLowerCase(), revision].join(':')
}

async function seal(secret, key, aad) {
  const nonce = random(12)
  const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, key, secret)
  return join(nonce, new Uint8Array(ciphertext))
}
async function open(box, key, aad) {
  const data = await subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12), additionalData: aad },
    key, box.subarray(12))
  return new Uint8Array(data)
}
function recoveryKey(raw) {
  return subtle.importKey('raw', copy(raw, 32), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

// Keep recovery material separate from the packet. Never persist it in the
// sync queue. Callers must discard temporary raw keys on lock.
export function newRecoveryKey() { return random(32) }

export async function wrapRecovery(secret, recovery, context) {
  const aad = utf8.encode('tracku:recovery:v1:' + scope(context))
  const bytes = copy(secret, 32)
  try { return await seal(bytes, await recoveryKey(recovery), aad) }
  finally { bytes.fill(0) }
}
export async function unwrapRecovery(packet, recovery, context) {
  const aad = utf8.encode('tracku:recovery:v1:' + scope(context))
  return open(copy(packet, 60), await recoveryKey(recovery), aad)
}

// Stage only. Caller must confirm backup and compare-and-swap the revision
// before retiring the old packet. Raw recovery keys must never reach the server.
export async function stageRotation(packet, recovery, context) {
  const current = { ...context }
  const next = { ...current, revision: current.revision + 1 }
  const secret = await unwrapRecovery(packet, recovery, current)
  try {
    const replacement = newRecoveryKey()
    const wrapped = await wrapRecovery(secret, replacement, next)
    const verified = await unwrapRecovery(wrapped, replacement, next)
    try { check(verified.every((b, i) => b === secret[i])) }
    finally { verified.fill(0) }
    return { revision: next.revision, packet: wrapped, recovery: replacement }
  } finally { secret.fill(0) }
}

export function newApprover() {
  return subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
}
export async function publicBytes(pair) {
  return new Uint8Array(await subtle.exportKey('raw', pair.publicKey))
}

const seconds = () => Math.floor(Date.now() / 1000)
function validTime(expires, now) {
  check(Number.isSafeInteger(now) && now > 0 && Number.isSafeInteger(expires) &&
    expires > now && expires - now <= 300)
}
function deviceAAD(context, request, trusted, ephemeral) {
  return join(utf8.encode('tracku:device:v1:' + scope(context) + ':' + request.expires + ':'),
    request.challenge, trusted, request.recipient, ephemeral)
}
async function deliveryKey(privateKey, peer, salt, info) {
  const publicKey = await subtle.importKey('raw', peer, curve, false, [])
  const shared = await subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256)
  try {
    const material = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
    return await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info }, material,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  } finally { new Uint8Array(shared).fill(0) }
}

// Use only after the user has verified the recipient request out of band
// (e.g. directly scanning the new device). A relay alone cannot establish trust.
export async function approveDevice(secret, approver, context, request) {
  const bound = { ...context }
  const target = { recipient: copy(request.recipient, 65), challenge: copy(request.challenge, 32),
    expires: request.expires }
  validTime(target.expires, seconds())
  const ephemeral = await subtle.generateKey(curve, false, ['deriveBits'])
  const pub = await publicBytes(ephemeral)
  const aad = deviceAAD(bound, target, await publicBytes(approver), pub)
  const key = await deliveryKey(ephemeral.privateKey, target.recipient, target.challenge, aad)
  const bytes = copy(secret, 32)
  try {
    const box = await seal(bytes, key, aad)
    const sig = await subtle.sign(signature, approver.privateKey, join(aad, box))
    validTime(target.expires, seconds())
    return join(pub, box, new Uint8Array(sig))
  } finally { bytes.fill(0) }
}

export async function requestDevice(context, pinnedPublic, isCurrent, issueChallenge) {
  const bound = { ...context }
  scope(bound)
  const trusted = copy(pinnedPublic, 65)
  check(isCurrent())
  const signer = await subtle.importKey('raw', trusted, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  const pair = await subtle.generateKey(curve, false, ['deriveBits'])
  const recipient = await publicBytes(pair)
  // Local-only requests cannot produce a server grant. When enrolling, bind
  // the service's one-time challenge to the fresh recipient key.
  check(isCurrent())
  const issued = issueChallenge ? await issueChallenge(recipient.slice())
    : { challenge: random(32), expires: seconds() + 300 }
  check(isCurrent())
  validTime(issued.expires, seconds())
  const target = { recipient, challenge: copy(issued.challenge, 32), expires: issued.expires }
  let used = false
  return {
    request: { ...target, recipient: target.recipient.slice(), challenge: target.challenge.slice() },
    cancel() { used = true },
    async accept(packet) {
      check(!used && isCurrent())
      validTime(target.expires, seconds())
      const bytes = copy(packet, 189)
      const pub = bytes.subarray(0, 65)
      const box = bytes.subarray(65, 125)
      const aad = deviceAAD(bound, target, trusted, pub)
      check(await subtle.verify(signature, signer, bytes.subarray(125), join(aad, box)))
      const key = await deliveryKey(pair.privateKey, pub, target.challenge, aad)
      const secret = await open(box, key, aad)
      try {
        validTime(target.expires, seconds())
        check(!used && isCurrent())
        used = true
        return secret
      } catch (error) {
        secret.fill(0)
        throw error
      }
    },
  }
}
