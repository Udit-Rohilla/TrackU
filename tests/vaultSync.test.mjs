import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareVaultEdit, readVaultItem, vaultSync } from '../src/lib/vaultSync.js'

const id = () => crypto.randomUUID()
const scope = async () => ({
  account: id(), vault: id(), isCurrent: () => true,
  key: await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
})
const edit = (s, item = id(), base = 0, payload = { type: 'note', body: 'synthetic only' }) =>
  prepareVaultEdit(s.key, { ...s, item, base }, payload)
const row = (e, seq) => ({
  item_id: e.item, item_revision: e.base + 1, change_seq: seq, envelope: e.envelope,
})

test('encrypted feed downloads only three changes after 10,000 cached items', async () => {
  const s = await scope()
  const ids = Array.from({ length: 10000 }, id)
  const current = new Map()
  // Build actual encrypted records in bounded batches.
  for (let start = 0; start < ids.length; start += 100) {
    const batch = await Promise.all(ids.slice(start, start + 100).map(item => edit(s, item)))
    batch.forEach((e, i) => current.set(e.item, row(e, start + i + 1)))
  }
  const cache = new Map(current)
  let downloads = 0
  const sync = vaultSync({ async rpc(method, args) {
    assert.equal(method, 'vault_pull')
    assert.equal(args.p_vault, s.vault)
    const data = Array.from(current.values()).filter(r => r.change_seq > args.p_after)
      .sort((a, b) => a.change_seq - b.change_seq).slice(0, args.p_limit)
    downloads += data.length
    return { data }
  } }, s)
  let checkpoint = { account: s.account, vault: s.vault, cursor: 10000 }
  for (const [i, payload] of [{ type: 'note', body: 'changed' },
    { type: 'login', password: id() }, { type: 'deleted' }].entries()) {
    const e = await edit(s, ids[i], 1, payload)
    current.set(e.item, row(e, 10001 + i))
  }
  for (const expected of [2, 1, 0]) {
    const page = await sync.pullPage(checkpoint, 2)
    assert.equal(page.rows.length, expected)
    assert.equal(page.hasMore, expected === 2)
    for (const r of page.rows) cache.set(r.item_id, r)
    checkpoint = page.checkpoint
  }
  assert.equal(downloads, 3)
  assert.equal(checkpoint.cursor, 10003)
  assert.deepEqual(cache, current)
  assert.equal((await readVaultItem(s.key, s, cache.get(ids[2]))).type, 'deleted')
})

test('stale writes retain encrypted pending edits and lost responses retry identically', async () => {
  const s = await scope()
  const e = await edit(s)
  const requests = []
  const sync = vaultSync({ async rpc(method, args) {
    assert.equal(method, 'vault_push')
    assert.ok(!JSON.stringify(args).includes('synthetic only'))
    requests.push(args)
    if (requests.length === 1) throw new Error('offline')
    return requests.length === 2 ? { data: 1 } : { error: { code: 'V0001' } }
  } }, s)
  await assert.rejects(sync.push(e), /offline/)
  assert.deepEqual(await sync.push(structuredClone(e)), { conflict: false, revision: 1 })
  assert.deepEqual(requests[0], requests[1])
  const stale = await edit(s, e.item)
  assert.deepEqual(await sync.push(stale), { conflict: true, pending: stale })
  await assert.rejects(sync.push({ ...e, item: id() }))
  await assert.rejects(sync.push({ ...e, account: id() }))
  await assert.rejects(sync.push({ ...e, vault: id() }))
  assert.equal(requests.length, 3)
})

test('reject cross-account records, bad pages and session switches without publishing a cursor', async () => {
  const s = await scope()
  const cp = { account: s.account, vault: s.vault, cursor: 5 }
  const first = row(await edit(s), 6)
  const other = row(await edit({ ...s, account: id() }), 7)
  let live = true
  let response
  const sync = vaultSync({ async rpc() { return response() } }, { ...s, isCurrent: () => live })
  for (const bad of [other, { ...first, change_seq: 7 }, { ...first, change_seq: 5 },
    { ...other, envelope: 'plaintext' }, { ...other, change_seq: 2 ** 53 }]) {
    response = () => ({ data: [first, bad] })
    await assert.rejects(sync.pullPage(cp))
  }
  await assert.rejects(sync.pullPage({ ...cp, account: id() }))
  await assert.rejects(sync.pullPage(cp, 101))
  response = () => ({ error: new Error('denied') })
  await assert.rejects(sync.pullPage(cp), /request failed/)
  response = () => { live = false; return { data: [first] } }
  await assert.rejects(sync.pullPage(cp), /session changed/)
  assert.equal(cp.cursor, 5)
})

test('reject invalid edits, oversized records and a late acknowledgement after lock', async () => {
  const s = await scope()
  await assert.rejects(edit(s, id(), 0, { type: 'deleted', body: 'unnecessary' }))
  await assert.rejects(edit(s, id(), 0, { type: 'note', body: 'x'.repeat(65536) }))
  const e = await edit(s)
  let current = true
  const sync = vaultSync({ async rpc() {
    current = false
    return { data: 1 }
  } }, { ...s, isCurrent: () => current })
  await assert.rejects(sync.push(e), /session changed/)
})
