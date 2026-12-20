import { prepareVaultEdit, readVaultItem, vaultSync } from './vaultSync.js'
import { encodeRecords, decodeRecords, normalizeRecord } from './vaultRecords.js'

// The caller serializes runs per unlocked device. commit must compare-and-swap
// the local stamp and save packet + encrypted rows + pending edits together.
export async function syncReplica(client, scope, local, state, commit) {
  const {account,vault,key,isCurrent} = scope
  const sync = vaultSync(client,scope)
  function active() {
    if (!isCurrent()) throw new Error('Vault session changed')
  }
  active()
  if (state && (state.account !== account || state.vault !== vault)) throw new Error('Wrong Vault')
  const rows = new Map((state?.rows ?? []).map(row=>[row.item_id,row]))
  let checkpoint = state?.checkpoint ?? null
  const edits = [...(state?.pending ?? [])]
  const localRecords = encodeRecords(local)
  const save = async doc => {
    active()
    await commit({account,vault,checkpoint,rows:[...rows.values()],pending:[...edits]},doc)
    active()
  }
  async function flush() {
    // Save the full batch until every receipt arrives. A retry replays the
    // same mutation IDs, including any successful writes before an outage.
    for (const edit of edits) {
      const result = await sync.push(edit)
      if (result.conflict) return false
      rows.set(edit.item,{item_id:edit.item,item_revision:result.revision,envelope:edit.envelope})
    }
    edits.length = 0
    return true
  }
  const retrying = edits.length > 0
  if (!await flush()) return {conflict:true}
  // If the user edited again while offline, compare against the acknowledged
  // batch first. Never infer a deletion from a row this device hasn't seen.
  const previous = new Map()
  for (const row of rows.values()) {
    const payload = await readVaultItem(key,scope,row)
    if (payload.type !== 'deleted') previous.set(row.item_id,payload)
  }
  const baseline = encodeRecords(decodeRecords(previous))
  const changed = new Set()
  for (const item of new Set([...baseline.keys(),...localRecords.keys()])) {
    if (JSON.stringify(baseline.get(item)) !== JSON.stringify(localRecords.get(item))) changed.add(item)
  }
  let more
  do {
    const page = await sync.pullPage(checkpoint)
    for (const row of page.rows) {
      const old = rows.get(row.item_id)
      if (old && (row.item_revision < old.item_revision ||
        (row.item_revision === old.item_revision && row.envelope !== old.envelope))) {
        throw new Error('Invalid Vault revision')
      }
      if (changed.has(row.item_id) && row.item_revision !== old?.item_revision) {
        const remote = await readVaultItem(key,scope,row)
        const candidate = normalizeRecord(row.item_id,remote)
        if (JSON.stringify(candidate) !== JSON.stringify(localRecords.get(row.item_id) ?? {type:'deleted'})) {
          return {conflict:true}
        }
        changed.delete(row.item_id)
      }
      rows.set(row.item_id,row)
    }
    checkpoint = page.checkpoint
    more = page.hasMore
  } while (more)
  if (!retrying && !changed.size && checkpoint.cursor === state?.checkpoint?.cursor) {
    active()
    return {conflict:false, doc:local}
  }
  const merged = new Map()
  for (const row of rows.values()) merged.set(row.item_id,await readVaultItem(key,scope,row))
  for (const item of changed) {
    const payload = localRecords.get(item) ?? {type:'deleted'}
    merged.set(item,payload)
    edits.push(await prepareVaultEdit(key,{account,vault,item,base:rows.get(item)?.item_revision ?? 0},payload))
  }
  const next = decodeRecords(merged)
  const normalized = encodeRecords(next)
  const identical = normalized.size === localRecords.size && [...normalized].every(([item,payload]) =>
    JSON.stringify(payload) === JSON.stringify(localRecords.get(item)))
  const doc = identical ? local : {...next, ancestors:[...local.ancestors,local.revision]}
  if (edits.length) {
    await save(doc)
    if (!await flush()) return {conflict:true}
  }
  await save(doc)
  return {conflict:false,doc}
}
