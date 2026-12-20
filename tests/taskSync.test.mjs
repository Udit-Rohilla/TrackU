import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeTasks, syncTasks, taskPageSize } from '../src/lib/taskSync.js'

const row = (n, owner = 'A') => ({ id: String(n), user_id: owner, position: Number(n), title: 'fixture' })
const change = (revision, id = revision, present = true) => ({ task_id: String(id), revision, present })
const empty = { owner: 'A', rows: [], cursor: null }
function source(before, events, owner = 'A') {
  const reads = [], cursors = []
  return { before, owner, reads, cursors,
    async changes(cursor) {
      cursors.push(cursor)
      return events.filter(e => e.revision > cursor).slice(0, taskPageSize)
    },
    async fetchRows(ids) {
      assert.ok(ids.length <= 40)
      reads.push(...ids)
      return ids.map(id => row(id, owner))
    },
  }
}

test('cold load 10,000, three joined updates and no-change resume', async () => {
  const first = source(empty, Array.from({ length: 10000 }, (_, i) => change(i + 1)))
  const board = mergeTasks(empty, empty, await syncTasks(first))
  assert.equal(board.rows.length, 10000)
  const update = source(board, [change(10001, 1), change(10002, 2), change(10003, 3)])
  const next = mergeTasks(board, board, await syncTasks(update))
  assert.deepEqual(update.reads, ['1','2','3'])
  assert.equal(next.rows[9999], board.rows[9999])
  const last = source(next, [])
  assert.equal(mergeTasks(next, next, await syncTasks(last)), next)
  assert.deepEqual(last.cursors, [10003])
  assert.deepEqual(last.reads, [])
})

test('child changes, archive, deletion and disappearance between reads', async () => {
  const before = { ...empty, cursor: 4, rows: [1,2,3,4].map(n => row(n)) }
  const pull = await syncTasks({ ...source(before, [change(5, 1), change(6, 2, false), change(7, 3, false), change(8, 4)]),
    fetchRows: async () => [{ ...row(1), subtasks: [{ is_done: true }], task_tags: [{ tags: { name: 'updated' } }] }] })
  const result = mergeTasks(before, before, pull)
  assert.deepEqual(result.rows.map(t => t.id), ['1'])
  assert.equal(result.rows[0].subtasks[0].is_done, true)
  assert.equal(result.rows[0].task_tags[0].tags.name, 'updated')
})

test('in-flight local edit and realtime deletion survive, then replay the delta', async () => {
  const before = { ...empty, cursor: 2, rows: [row(1),row(2)] }
  const current = { ...before, rows: [{ ...row(1), title: 'edited' },row(4)] }
  const pull = await syncTasks(source(before,[change(3,1),change(4,2),change(5,3)]))
  const result = mergeTasks(before,current,pull)
  assert.deepEqual(result.rows.map(t => t.id), ['1','3','4'])
  assert.equal(result.rows[0].title, 'edited')
  assert.equal(result.cursor, 2)
  const newer = { ...current, cursor: 7 }
  assert.equal(mergeTasks(before,newer,pull), newer)
})

test('a different account starts at zero and rejects previous responses', async () => {
  const old = { ...empty, rows: [row(1)], cursor: 8 }
  const fresh = source(old,[change(1,9)],'B')
  const pull = await syncTasks(fresh)
  assert.deepEqual(fresh.cursors,[0])
  assert.equal(mergeTasks(old,old,pull),old)
  await assert.rejects(syncTasks({ ...fresh, fetchRows: async () => [row(9,'A')] }),/metadata/)
})

test('failed pages, cancellation and invalid revisions never advance the checkpoint', async () => {
  const before = { ...empty, cursor: 1, rows: [row(1)] }
  const attempt = source(before,[])
  await assert.rejects(syncTasks({ ...attempt, changes: async after => {
    if (after > 1) throw Error('offline')
    return Array.from({ length: taskPageSize }, (_, i) => change(i + 2))
  }}),/offline/)
  await assert.rejects(syncTasks({ ...attempt, signal: AbortSignal.abort() }))
  await assert.rejects(syncTasks({ ...attempt, changes: async () => [change(1)] }),/revision/)
  assert.equal(before.cursor, 1)
  assert.equal(before.rows.length, 1)
})

test('legacy paging only on missing RPC', async () => {
  const run = code => syncTasks({ ...source(empty, []), changes: async () => { throw { code } },
    fullPage: async from => from ? [row(101)] : Array.from({ length: taskPageSize }, (_, i) => row(i+1)) })
  const pull = await run('PGRST202')
  assert.equal(pull.rows.length,101)
  assert.equal(pull.cursor,null)
  await assert.rejects(run('42501'))
})
