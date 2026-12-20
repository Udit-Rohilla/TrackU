import test from 'node:test'
import assert from 'node:assert/strict'
import { newRecoveryKey, wrapRecovery, unwrapRecovery, stageRotation,
  newApprover, publicBytes, requestDevice, approveDevice } from '../src/lib/vaultAccess.js'

const context = () => ({ account: crypto.randomUUID(), vault: crypto.randomUUID(), revision: 1 })
const fresh = () => crypto.getRandomValues(new Uint8Array(32))
const same = (a,b) => a.length === b.length && a.every((byte,i) => byte === b[i])
const flip = (bytes, i) => { const result = bytes.slice(); result[i] ^= 1; return result }

test('recovery authenticates the account, Vault, revision and original key', async () => {
  const c = context(), raw = fresh(), recovery = newRecoveryKey()
  const packet = await wrapRecovery(raw, recovery, c)
  assert.ok(same(raw, await unwrapRecovery(packet, recovery, c)))
  assert.ok(!same(packet, await wrapRecovery(raw, recovery, c)))
  for (const patch of [{ account: crypto.randomUUID() }, { vault: crypto.randomUUID() },
    { revision: 0 }, { revision: 2 }, { revision: 2 ** 53 }]) {
    await assert.rejects(unwrapRecovery(packet, recovery, { ...c, ...patch }))
  }
  await assert.rejects(unwrapRecovery(packet, fresh(), c))
  await assert.rejects(unwrapRecovery(packet, recovery.slice(0, 6), c))
  await assert.rejects(unwrapRecovery(flip(packet, 59), recovery, c))
})

test('staging rotation preserves the old backup and the new packet rejects the old key', async () => {
  const c = context(), raw = fresh(), recovery = newRecoveryKey()
  const packet = await wrapRecovery(raw, recovery, c)
  await assert.rejects(stageRotation(packet, fresh(), c))
  const next = await stageRotation(packet, recovery, c)
  assert.equal(next.revision, 2)
  assert.ok(same(raw, await unwrapRecovery(packet, recovery, c)))
  const updated = { ...c, revision: 2 }
  assert.ok(same(raw, await unwrapRecovery(next.packet, next.recovery, updated)))
  await assert.rejects(unwrapRecovery(next.packet, recovery, updated))
})

test('only pinned approver and original recipient can complete the request once', async () => {
  const c = context(), raw = fresh(), approver = await newApprover()
  const pinned = await publicBytes(approver)
  const a = await requestDevice(c, pinned, () => true)
  const b = await requestDevice(c, pinned, () => true)
  const packet = await approveDevice(raw, approver, c, a.request)
  await assert.rejects(b.accept(packet))
  await assert.rejects(a.accept(await approveDevice(raw, await newApprover(), c, a.request)))
  await assert.rejects(a.accept(await approveDevice(raw, approver, context(), a.request)))
  await assert.rejects(a.accept(await approveDevice(raw, approver, c, { ...a.request, recipient:b.request.recipient })))
  for (const i of [0,65,124,188]) await assert.rejects(a.accept(flip(packet, i)))
  const settled = await Promise.allSettled([a.accept(packet), a.accept(packet)])
  const accepted = settled.filter(r => r.status === 'fulfilled')
  assert.equal(accepted.length, 1)
  assert.ok(same(accepted[0].value, raw))
  await assert.rejects(a.accept(packet))
})

test('expired, overlong and invalidated requests cannot release a key', async t => {
  const c = context(), raw = fresh(), signer = await newApprover()
  let active = true
  const a = await requestDevice(c, await publicBytes(signer), () => active)
  for (const expires of [1, a.request.expires + 100]) {
    await assert.rejects(approveDevice(raw, signer, c, { ...a.request, expires }))
  }
  const packet = await approveDevice(raw, signer, c, a.request)
  active = false
  await assert.rejects(a.accept(packet))
  active = true
  t.mock.method(Date, 'now', () => a.request.expires * 1000)
  await assert.rejects(a.accept(packet))
})

test('cancelled device request stays cancelled', async () => {
  const signer = await newApprover(), c = context()
  const pending = await requestDevice(c, await publicBytes(signer), () => true)
  const packet = await approveDevice(fresh(), signer, c, pending.request)
  pending.cancel()
  await assert.rejects(pending.accept(packet))
})
