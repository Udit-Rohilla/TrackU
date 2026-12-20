const VERSION = 0x01;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;
const MIN_ENVELOPE_LENGTH = 1 + NONCE_LENGTH + TAG_LENGTH;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();

function validateKey(key, usage) {
  if (typeof CryptoKey === "undefined" || !(key instanceof CryptoKey)) {
    throw new TypeError("key must be a CryptoKey");
  }
  if (
    key.type !== "secret" ||
    key.algorithm.name !== "AES-GCM" ||
    key.algorithm.length !== 256 ||
    !key.usages.includes(usage)
  ) {
    throw new TypeError("key must be a 256-bit AES-GCM key with the required usage");
  }
}

function canonicalUUID(value, name) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new TypeError(`${name} must be a canonical UUID`);
  }
  return value.toLowerCase();
}

function additionalData(context) {
  if (!context || typeof context !== "object") {
    throw new TypeError("context must be an object");
  }
  const account = canonicalUUID(context.account, "account");
  const vault = canonicalUUID(context.vault, "vault");
  const item = canonicalUUID(context.item, "item");
  const { revision } = context;
  if (!Number.isSafeInteger(revision) || revision <= 0) {
    throw new RangeError("revision must be a positive safe integer");
  }
  return encoder.encode(`tracku:v1:${account}:${vault}:${item}:${revision}`);
}

function requireBytes(value, name) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError(`${name} must be a Uint8Array`);
  }
}

function webCrypto() {
  const cryptoAPI = globalThis.crypto;
  if (!cryptoAPI?.subtle || typeof cryptoAPI.getRandomValues !== "function") {
    throw new Error("Web Crypto is unavailable");
  }
  return cryptoAPI;
}

/** Encrypt bytes into version || 12-byte nonce || ciphertext || 16-byte GCM tag. */
export async function sealVault(key, context, plaintext) {
  validateKey(key, "encrypt");
  const aad = additionalData(context);
  requireBytes(plaintext, "plaintext");
  const cryptoAPI = webCrypto();
  const nonce = cryptoAPI.getRandomValues(new Uint8Array(NONCE_LENGTH));
  const ciphertextAndTag = new Uint8Array(
    await cryptoAPI.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: TAG_LENGTH * 8 },
      key,
      new Uint8Array(plaintext),
    ),
  );
  const envelope = new Uint8Array(1 + NONCE_LENGTH + ciphertextAndTag.length);
  envelope[0] = VERSION;
  envelope.set(nonce, 1);
  envelope.set(ciphertextAndTag, 1 + NONCE_LENGTH);
  return envelope;
}

/** Decrypt a version || nonce || ciphertext || tag envelope. */
export async function openVault(key, context, envelope) {
  validateKey(key, "decrypt");
  const aad = additionalData(context);
  requireBytes(envelope, "envelope");
  if (envelope.length < MIN_ENVELOPE_LENGTH) {
    throw new TypeError("envelope is malformed");
  }
  if (envelope[0] !== VERSION) {
    throw new TypeError("unsupported envelope version");
  }
  const nonce = envelope.subarray(1, 1 + NONCE_LENGTH);
  const ciphertextAndTag = envelope.subarray(1 + NONCE_LENGTH);
  const plaintext = await webCrypto().subtle.decrypt(
    { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: TAG_LENGTH * 8 },
    key,
    ciphertextAndTag,
  );
  return new Uint8Array(plaintext);
}
