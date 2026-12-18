import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { sealVault, openVault } from '../src/lib/vaultEnvelope.js'

const uuid = () => webcrypto.randomUUID()
const bytes = value => new TextEncoder().encode(JSON.stringify(value))
const b64 = data => Buffer.from(data).toString('base64')
const makeKey = (length = 256) => webcrypto.subtle.generateKey(
  { name: 'AES-GCM', length }, false, ['encrypt', 'decrypt'])
const context = { account: uuid(), vault: uuid(), item: uuid(), revision: 42 }

test('Vault rejects wrong keys, versions, context, invalid fields and damaged records', async () => {
  const key = await makeKey()
  const data = bytes({ type: 'note', title: 'Synthetic title', body: 'Demo text' })
  const box = await sealVault(key, context, data)
  assert.equal(box.length, data.length + 29)
  assert.equal(box[0], 1)
  assert.ok(!Buffer.from(box).includes('Synthetic title'))
  assert.ok(Buffer.from(await openVault(key, context, box)).equals(data))
  assert.ok(!Buffer.from(await sealVault(key, context, data)).equals(box))
  await assert.rejects(openVault(await makeKey(), context, box))
  await assert.rejects(sealVault(await makeKey(128), context, data))
  for (const field of ['account', 'vault', 'item']) {
    await assert.rejects(openVault(key, { ...context, [field]: uuid() }, box))
    await assert.rejects(sealVault(key, { ...context, [field]: 'bad:id' }, data))
  }
  await assert.rejects(openVault(key, { ...context, revision: 43 }, box))
  for (const revision of [0, -1, 0.5, 2 ** 53, '42']) {
    await assert.rejects(sealVault(key, { ...context, revision }, data))
  }
  for (const i of [0, 1, 13, box.length - 1]) {
    const bad = Uint8Array.from(box)
    bad[i] ^= 1
    await assert.rejects(openVault(key, context, bad))
  }
  for (const length of [0, 28, box.length - 1]) {
    await assert.rejects(openVault(key, context, box.slice(0, length)))
  }
})

const swift = process.env.TRACKU_SWIFT_INTEROP
for (const type of ['login', 'note']) {
  test('Web Crypto ↔ CryptoKit round trip for ' + type, { skip: !swift }, async () => {
    const context = { account: uuid(), vault: uuid(), item: uuid(), revision: type === 'note' ? Number.MAX_SAFE_INTEGER : 1 }
    const raw = webcrypto.getRandomValues(new Uint8Array(32))
    const key = await webcrypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
    const payload = bytes(type === 'login'
      ? { type, title: 'Example', url: 'https://example.invalid', username: 'demo', password: uuid() }
      : { type, title: 'नोट 🗂️', body: 'one\ntwo 🪴' })
    const sealed = await sealVault(key, context, payload)
    const input = JSON.stringify({ ...context, key: b64(raw), payload: b64(payload), sealed: b64(sealed) })
    const result = spawnSync(swift, [], { input, timeout: 15000 })
    assert.equal(result.status, 0, 'Swift failed to verify the synthetic record')
    const opened = await openVault(key, context, new Uint8Array(result.stdout))
    assert.ok(Buffer.from(opened).equals(payload))
  })
}
