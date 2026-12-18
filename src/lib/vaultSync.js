// No persistence or UI here. Persist only encrypted mutations and verified pages.
// Supabase/PostgREST represents bytea as a hex string with a backslash-x prefix.
import { openVault, sealVault } from './vaultEnvelope.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const hex = Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, '0'))

function requireValid(ok) {
  if (!ok) throw new Error('Invalid Vault sync data')
}
function checkId(id) {
  requireValid(typeof id === 'string' && uuid.test(id))
}
function checkNumber(n, min = 0) {
  requireValid(Number.isSafeInteger(n) && n >= min)
}
function fromWire(value) {
  requireValid(typeof value === 'string' && value.length >= 60 && value.length <= 131074 &&
    value.startsWith('\\x') && value.length % 2 === 0 && /^[0-9a-f]+$/i.test(value.slice(2)))
  const bytes = new Uint8Array((value.length - 2) / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(value.slice(2 + i * 2, 4 + i * 2), 16)
  return bytes
}

function validatePayload(payload) {
  requireValid(['login', 'note', 'folder', 'deleted'].includes(payload?.type))
  if (payload.type === 'deleted') requireValid(Object.keys(payload).length === 1)
}

// Construct once per edit. Save this exact object for retries, including its nonce.
export async function prepareVaultEdit(key, { account, vault, item, base }, payload) {
  for (const id of [account, vault, item]) checkId(id)
  checkNumber(base)
  validatePayload(payload)
  const bytes = encoder.encode(JSON.stringify(payload))
  requireValid(bytes.length <= 65536 - 29)
  const sealed = await sealVault(key, { account, vault, item, revision: base + 1 }, bytes)
  return Object.freeze({
    account, vault, item, base, mutation: crypto.randomUUID(),
    envelope: '\\x' + Array.from(sealed, b => hex[b]).join(''),
  })
}

export async function readVaultItem(key, { account, vault }, row) {
  const { item_id: item, item_revision: revision, envelope } = row
  checkId(item)
  checkNumber(revision, 1)
  const bytes = await openVault(key, { account, vault, item, revision }, fromWire(envelope))
  const payload = JSON.parse(decoder.decode(bytes))
  validatePayload(payload)
  return payload
}

// isCurrent must include the session, account and unlock generation. Discard stale
// responses even if the user has since signed back into the same account.
export function vaultSync(client, { account, vault, key, isCurrent }) {
  checkId(account)
  checkId(vault)
  function active() {
    if (!isCurrent()) throw new Error('Vault session changed')
  }

  async function push(edit) {
    active()
    requireValid(edit.account === account && edit.vault === vault)
    const { item, base, mutation, envelope } = edit
    checkId(mutation)
    checkNumber(base)
    // Validate a restored queue entry against its original context before upload.
    await readVaultItem(key, { account, vault }, { item_id: item, item_revision: base + 1, envelope })
    active()
    const { data, error } = await client.rpc('vault_push', {
      p_vault: vault, p_item: item, p_base: base, p_mutation: mutation, p_envelope: envelope,
    })
    active()
    if (error?.code === 'V0001') return { conflict: true, pending: edit }
    if (error) throw new Error('Vault sync request failed')
    requireValid(data === base + 1)
    // A write receipt never advances the pull cursor.
    return { conflict: false, revision: data }
  }

  // Commit each page and its checkpoint atomically in the same account store.
  // Keep queued edits separate until acknowledged, even when remote rows arrive.
  async function pullPage(checkpoint = null, limit = 50) {
    active()
    if (checkpoint !== null) requireValid(checkpoint.account === account && checkpoint.vault === vault)
    const after = checkpoint === null ? 0 : checkpoint.cursor
    checkNumber(after)
    checkNumber(limit, 1)
    requireValid(limit <= 100)
    const { data, error } = await client.rpc('vault_pull', {
      p_vault: vault, p_after: after, p_limit: limit,
    })
    active()
    if (error) throw new Error('Vault sync request failed')
    requireValid(Array.isArray(data) && data.length <= limit)
    let cursor = after
    const seen = new Set()
    const rows = []
    for (const { item_id, item_revision, change_seq, envelope } of data) {
      checkNumber(change_seq, cursor + 1)
      requireValid(!seen.has(item_id))
      const row = { item_id, item_revision, change_seq, envelope }
      await readVaultItem(key, { account, vault }, row)
      active()
      rows.push(row)
      seen.add(item_id)
      cursor = change_seq
    }
    return { rows, checkpoint: { account, vault, cursor }, hasMore: rows.length === limit }
  }
  return { push, pullPage }
}
