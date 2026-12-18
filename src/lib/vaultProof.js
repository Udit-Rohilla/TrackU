const NONCE_LENGTH = 12;
const RECOVERY_LENGTH = 32;
const CHALLENGE_LENGTH = 32;
const PUBLIC_KEY_LENGTH = 65;
const SIGNATURE_LENGTH = 64;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const WRAP_DOMAIN = "tracku:recovery-proof-wrap:v1:";
const RECOVERY_SIGN_DOMAIN = "tracku:recover-proof:v1:";
const RECIPIENT_SIGN_DOMAIN = "tracku:recipient-proof:v1:";

function cryptoAPI() {
  const api = globalThis.crypto;
  if (!api?.subtle || typeof api.getRandomValues !== "function") {
    throw new Error("Web Crypto is unavailable");
  }
  return api;
}

function bytes(value, name, length) {
  if (!(value instanceof Uint8Array) || (length !== undefined && value.length !== length)) {
    throw new TypeError(`${name} must be a ${length ?? "valid"}-byte Uint8Array`);
  }
}

function canonicalUUID(value, name) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new TypeError(`${name} must be a canonical UUID`);
  }
  return value.toLowerCase();
}

function proofContext(context) {
  if (!context || typeof context !== "object") {
    throw new TypeError("context must be an object");
  }
  const account = canonicalUUID(context.account, "account");
  const vault = canonicalUUID(context.vault, "vault");
  if (!Number.isSafeInteger(context.revision) || context.revision <= 0) {
    throw new RangeError("revision must be a positive safe integer");
  }
  return { account, vault, revision: context.revision };
}

async function wrappingKey(recovery, context, publicKey) {
  bytes(recovery, "recovery", RECOVERY_LENGTH);
  bytes(publicKey, "publicKey", PUBLIC_KEY_LENGTH);
  const recoveryBytes = new Uint8Array(recovery);
  const publicKeyBytes = new Uint8Array(publicKey);
  const binding = proofContext(context);
  const api = cryptoAPI();
  const material = await api.subtle.importKey("raw", recoveryBytes, "HKDF", false, ["deriveKey"]);
  const prefix = encoder.encode(`${WRAP_DOMAIN}${binding.account}:${binding.vault}:${binding.revision}:`);
  const info = new Uint8Array(prefix.length + publicKeyBytes.length);
  info.set(prefix);
  info.set(publicKeyBytes, prefix.length);
  return api.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"],
  );
}

/** Create a recovery-bound proof key pair. `wrapped` is nonce || AES-GCM wrapped PKCS#8. */
export async function createRecoveryProof(recovery, context) {
  bytes(recovery, "recovery", RECOVERY_LENGTH);
  const recoverySnapshot = new Uint8Array(recovery);
  const contextSnapshot = proofContext(context);
  const api = cryptoAPI();
  const pair = await api.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicKey = new Uint8Array(await api.subtle.exportKey("raw", pair.publicKey));
  bytes(publicKey, "publicKey", PUBLIC_KEY_LENGTH);
  const publicKeySnapshot = new Uint8Array(publicKey);
  const key = await wrappingKey(recoverySnapshot, contextSnapshot, publicKeySnapshot);
  const nonce = api.getRandomValues(new Uint8Array(NONCE_LENGTH));
  const ciphertext = new Uint8Array(await api.subtle.wrapKey(
    "pkcs8",
    pair.privateKey,
    key,
    { name: "AES-GCM", iv: nonce, tagLength: 128 },
  ));
  const wrapped = new Uint8Array(NONCE_LENGTH + ciphertext.length);
  wrapped.set(nonce);
  wrapped.set(ciphertext, NONCE_LENGTH);
  return { publicKey, wrapped };
}

/** Unwrap the recovery signing key and sign a 32-byte server challenge. */
export async function signRecoveryProof(recovery, context, record, challenge) {
  bytes(recovery, "recovery", RECOVERY_LENGTH);
  bytes(challenge, "challenge", CHALLENGE_LENGTH);
  if (!record || typeof record !== "object") throw new TypeError("record must be an object");
  bytes(record.publicKey, "record.publicKey", PUBLIC_KEY_LENGTH);
  if (!(record.wrapped instanceof Uint8Array) || record.wrapped.length < 29 || record.wrapped.length > 512) {
    throw new TypeError("record.wrapped must be between 29 and 512 bytes");
  }
  const recoverySnapshot = new Uint8Array(recovery);
  const challengeSnapshot = new Uint8Array(challenge);
  const contextSnapshot = proofContext(context);
  const publicKeySnapshot = new Uint8Array(record.publicKey);
  const wrappedSnapshot = new Uint8Array(record.wrapped);
  const key = await wrappingKey(recoverySnapshot, contextSnapshot, publicKeySnapshot);
  const privateKey = await cryptoAPI().subtle.unwrapKey(
    "pkcs8",
    wrappedSnapshot.subarray(NONCE_LENGTH),
    key,
    { name: "AES-GCM", iv: wrappedSnapshot.subarray(0, NONCE_LENGTH), tagLength: 128 },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const prefix = encoder.encode(RECOVERY_SIGN_DOMAIN);
  const payload = new Uint8Array(prefix.length + CHALLENGE_LENGTH);
  payload.set(prefix);
  payload.set(challengeSnapshot, prefix.length);
  const signature = new Uint8Array(await cryptoAPI().subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, privateKey, payload,
  ));
  bytes(signature, "signature", SIGNATURE_LENGTH);
  return signature;
}

/** Sign a challenge with the new approver's ECDSA P-256 key pair. */
export async function signRecipientProof(pair, challenge) {
  bytes(challenge, "challenge", CHALLENGE_LENGTH);
  const challengeSnapshot = new Uint8Array(challenge);
  if (!pair || typeof pair !== "object" || !pair.privateKey || !pair.publicKey) {
    throw new TypeError("pair must be an ECDSA key pair");
  }
  const privateKey = pair.privateKey;
  if (privateKey.type !== "private" || privateKey.algorithm?.name !== "ECDSA" ||
      privateKey.algorithm?.namedCurve !== "P-256" || !privateKey.usages.includes("sign")) {
    throw new TypeError("pair.privateKey must be a P-256 ECDSA signing key");
  }
  const prefix = encoder.encode(RECIPIENT_SIGN_DOMAIN);
  const payload = new Uint8Array(prefix.length + CHALLENGE_LENGTH);
  payload.set(prefix);
  payload.set(challengeSnapshot, prefix.length);
  const signature = new Uint8Array(await cryptoAPI().subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, privateKey, payload,
  ));
  bytes(signature, "signature", SIGNATURE_LENGTH);
  return signature;
}

// Separate domain prevents a new-device proof from renewing an existing grant.
// Call only after unlocking the enrolled signing key for this device.
export async function signRenewalProof(pair, challenge) {
  bytes(challenge, 'challenge', CHALLENGE_LENGTH)
  const prefix = encoder.encode('tracku:renew-proof:v1:')
  const data = new Uint8Array(prefix.length + challenge.length)
  data.set(prefix)
  data.set(challenge, prefix.length)
  return new Uint8Array(await cryptoAPI().subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, data))
}
