// Associate a watermark with the exact list it describes. Cache eviction,
// cancelled queries and a different account cannot inherit a detached cursor.
const checkpoints = new WeakMap()
export const pageSize = 100

export function inheritCheckpoint(previous, next) {
  const saved = checkpoints.get(previous)
  if (saved) checkpoints.set(next, saved)
  return next
}

function ordered(rows) {
  return rows.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || a.id.localeCompare(b.id))
}

export async function syncNotes({ owner, previous, changes, fetchRows, fullPage, signal }) {
  const saved = checkpoints.get(previous)
  const resume = saved?.owner === owner
  let cursor = resume ? saved.cursor : 0
  const rows = new Map(resume ? previous.map(row => [row.id, row]) : [])
  for (;;) {
    signal?.throwIfAborted()
    let page
    try {
      page = await changes(cursor)
    } catch (error) {
      if (!['PGRST202', '42883'].includes(error?.code)) throw error
      // Server is still on the old schema. Never preserve a cursor from it.
      const all = []
      for (;;) {
        signal?.throwIfAborted()
        const batch = await fullPage(all.length)
        all.push(...batch)
        if (batch.length < pageSize) return ordered(all)
      }
    }
    const ids = []
    for (const change of page) {
      if (!Number.isSafeInteger(change.revision) || change.revision <= cursor ||
          !change.note_id || typeof change.present !== 'boolean') throw new Error('Invalid note revision')
      cursor = change.revision
      rows.delete(change.note_id)
      if (change.present) ids.push(change.note_id)
    }
    // Keep PostgREST URL lengths bounded. A row may have disappeared or
    // become private between the change and the metadata request.
    for (let i = 0; i < ids.length; i += 50) {
      signal?.throwIfAborted()
      const batch = ids.slice(i, i + 50)
      for (const row of await fetchRows(batch)) {
        if (!batch.includes(row.id) || row.kind === 'secret') throw new Error('Invalid note metadata')
        rows.set(row.id, row)
      }
    }
    if (page.length < pageSize) break
  }
  signal?.throwIfAborted()
  const next = ordered([...rows.values()])
  checkpoints.set(next, { owner, cursor })
  return next
}
