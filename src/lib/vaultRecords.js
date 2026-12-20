// Convert one unlocked portable document to the per-item encrypted feed.
// The feed revision belongs to each row. Portable revision history stays local.
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const optional = ['sourceBody','sourceProps','sourceVersion','sourceMarker','sourceFolder']
const check = ok => { if (!ok) throw new Error('Invalid Vault record') }
function id(value) {
  check(typeof value === 'string' && uuid.test(value))
  return value.toLowerCase()
}

export function normalizeRecord(item, payload) {
  const {type, v, folder, entry} = payload
  if (type === 'deleted') {
    check(Object.keys(payload).length === 1)
    return {type}
  }
  check(v === 1 && Object.keys(payload).length === 3)
  if (type === 'folder') {
    check(id(folder.id) === item && typeof folder.name === 'string' && Object.keys(folder).length === 2)
    return {v, type, folder:{id:item, name:folder.name}}
  }
  check(typeof entry.isNote === 'boolean' && type === (entry.isNote ? 'note' : 'login'))
  check(id(entry.id) === item && typeof entry.favourite === 'boolean')
  check([entry.title,entry.username,entry.secret].every(value => typeof value === 'string'))
  const result = {id:item, title:entry.title, folder:entry.folder === '' ? '' : id(entry.folder),
    username:entry.username, secret:entry.secret, isNote:entry.isNote, favourite:entry.favourite}
  for (const field of optional) {
    if (Object.hasOwn(entry, field)) {
      check(typeof entry[field] === 'string')
      result[field] = entry[field]
    }
  }
  check(Object.keys(result).length === Object.keys(entry).length)
  return {v,type,entry:result}
}

export function encodeRecords(doc) {
  const records = new Map()
  function put(value, payload) {
    const item = id(value)
    check(!records.has(item))
    const record = normalizeRecord(item, payload)
    check(new TextEncoder().encode(JSON.stringify(record)).length <= 65536 - 29)
    records.set(item, record)
  }
  for (const folder of doc.folders) put(folder.id, {v:1,type:'folder',folder})
  for (const entry of doc.entries) {
    check(entry.folder === '' || records.get(id(entry.folder))?.type === 'folder')
    put(entry.id, {v:1,type:entry.isNote ? 'note' : 'login',entry})
  }
  return records
}

export function decodeRecords(rows) {
  const doc = {folders:[], entries:[], revision:crypto.randomUUID(), ancestors:[]}
  const seen = new Set()
  for (const [item,payload] of rows) {
    const key = id(item)
    check(!seen.has(key))
    seen.add(key)
    const record = normalizeRecord(key,payload)
    if (record.folder) doc.folders.push(record.folder)
    if (record.entry) doc.entries.push(record.entry)
  }
  encodeRecords(doc)
  for (const list of [doc.folders,doc.entries]) list.sort((a,b)=>a.id.localeCompare(b.id))
  return doc
}
