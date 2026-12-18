import test from 'node:test'
import assert from 'node:assert/strict'
import { syncNotes, pageSize, inheritCheckpoint } from '../src/lib/noteSync.js'

const ref = (revision, id = revision, present = true) => ({ revision, note_id: String(id), present })
const row = id => ({ id, title: 'synthetic', updated_at: '2026-01-01T00:00:00Z', kind: 'doc' })
function fixture(events, previous, owner = 'A') {
  const requests = [], reads = []
  return { requests, reads, owner, previous,
    changes: async cursor => {
      requests.push(cursor)
      return events.filter(e => e.revision > cursor).slice(0, pageSize)
    },
    fetchRows: async ids => {
      assert.ok(ids.length <= 50)
      reads.push(...ids)
      return ids.map(row)
    },
  }
}

test('10,000 initial notes, three updated rows, then zero metadata reads', async () => {
  const initial = fixture(Array.from({ length: 10000 }, (_, i) => ref(i + 1)))
  const first = await syncNotes(initial)
  assert.equal(first.length, 10000)
  const update = fixture([ref(10001, 1), ref(10002, 3), ref(10003, 5)], first)
  const next = await syncNotes(update)
  assert.deepEqual(update.reads, ['1', '3', '5'])
  assert.equal(next.length, 10000)
  const unchanged = fixture([], next)
  assert.equal((await syncNotes(unchanged)).length, 10000)
  assert.deepEqual(unchanged.requests, [10003])
  assert.deepEqual(unchanged.reads, [])
})

test('remove deleted and newly secret notes, including a race during fetch', async () => {
  const old = await syncNotes(fixture([ref(1), ref(2), ref(3)]))
  const change = fixture([ref(4, 1, false), ref(5, 2, false), ref(6, 3)], old)
  change.fetchRows = async () => []
  assert.deepEqual(await syncNotes(change), [])
  assert.equal(old.length, 3)
})

test('account switch, cache eviction and optimistic updates bind to the right cursor', async () => {
  const old = await syncNotes(fixture([ref(1)]))
  const local = inheritCheckpoint(old, [{ ...old[0], pinned: true }])
  const edited = fixture([], local)
  assert.equal((await syncNotes(edited))[0].pinned, true)
  assert.deepEqual(edited.requests, [1])
  for (const fresh of [fixture([], old, 'B'), fixture([], undefined)]) {
    assert.deepEqual(await syncNotes(fresh), [])
    assert.deepEqual(fresh.requests, [0])
  }
})

test('network failure, cancellation and invalid cursor leave previous list reusable', async () => {
  const old = await syncNotes(fixture([ref(1)]))
  const attempt = fixture([ref(2)], old)
  await assert.rejects(syncNotes({ ...attempt, fetchRows: async () => { throw Error('offline') } }), /offline/)
  await assert.rejects(syncNotes({ ...attempt, signal: AbortSignal.abort() }))
  await assert.rejects(syncNotes({ ...attempt, changes: async () => [ref(1)] }), /revision/)
  const retry = fixture([ref(2)], old)
  assert.equal((await syncNotes(retry)).length, 2)
  assert.deepEqual(retry.requests, [1])
})

test('only a missing RPC permits paginated legacy fallback', async () => {
  const run = code => syncNotes({ owner: 'A', changes: async () => { throw { code } },
    fullPage: async offset => offset ? [row('last')] : Array.from({ length: pageSize }, (_, i) => row(String(i))) })
  assert.equal((await run('PGRST202')).length, pageSize + 1)
  await assert.rejects(run('42501'))
})
