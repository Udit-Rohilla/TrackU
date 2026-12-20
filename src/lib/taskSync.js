// Fetch the latest version of each changed card. The caller publishes the
// finished batch and its watermark together, never a partial page.
export const taskPageSize = 100

export async function syncTasks({ owner, before, changes, fetchRows, fullPage, signal }) {
  const reset = before.owner !== owner || before.cursor == null
  let cursor = reset ? 0 : before.cursor
  const changed = new Map()
  for (;;) {
    signal?.throwIfAborted()
    let page
    try {
      page = await changes(cursor)
    } catch (error) {
      if (!['PGRST202', '42883'].includes(error?.code)) throw error
      const rows = []
      for (;;) {
        signal?.throwIfAborted()
        const batch = await fullPage(rows.length)
        rows.push(...batch)
        if (batch.length < taskPageSize) return { owner, rows, removed: [], cursor: null, reset: true }
      }
    }
    for (const change of page) {
      if (!Number.isSafeInteger(change.revision) || change.revision <= cursor ||
          !change.task_id || typeof change.present !== 'boolean') throw new Error('Invalid task revision')
      cursor = change.revision
      changed.set(change.task_id, change.present)
    }
    if (page.length < taskPageSize) break
  }
  const ids = [...changed.keys()].filter(id => changed.get(id))
  const rows = []
  for (let i = 0; i < ids.length; i += 40) {
    signal?.throwIfAborted()
    const batch = ids.slice(i, i + 40)
    for (const row of await fetchRows(batch)) {
      if (!batch.includes(row.id) || row.archived || row.user_id !== owner) throw new Error('Invalid task metadata')
      rows.push(row)
    }
  }
  signal?.throwIfAborted()
  // Any changed ID absent from the joined read has disappeared since the RPC.
  const live = new Set(rows.map(t => t.id))
  return { owner, rows, removed: [...changed.keys()].filter(id => !live.has(id)), cursor, reset }
}

export function mergeTasks(before, current, pull) {
  if (current.owner !== pull.owner || current.cursor !== before.cursor) return current
  if (!pull.reset && !pull.rows.length && !pull.removed.length) return current
  const merged = new Map(pull.reset ? [] : current.rows.map(t => [t.id, t]))
  for (const id of pull.removed) merged.delete(id)
  for (const row of pull.rows) merged.set(row.id, row)
  let replay = false
  if (before.rows !== current.rows && before.owner === current.owner) {
    const original = new Map(before.rows.map(t => [t.id, t]))
    const now = new Map(current.rows.map(t => [t.id, t]))
    for (const id of new Set([...original.keys(), ...now.keys()])) {
      if (original.get(id) === now.get(id)) continue
      // An optimistic edit or a realtime event won the race. Recheck the
      // delta on next resume rather than losing the server revision.
      replay = true
      if (now.has(id)) merged.set(id, now.get(id))
      else merged.delete(id)
    }
  }
  const rows = [...merged.values()].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity)
    || Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id))
  return { owner: pull.owner, rows, cursor: replay ? current.cursor : pull.cursor }
}
