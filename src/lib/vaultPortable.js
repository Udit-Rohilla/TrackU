import { sealVault, openVault } from './vaultEnvelope.js'
import { unwrapRecovery } from './vaultAccess.js'
import { bindPasskey, unlockBinding } from './vaultPasskey.js'

const utf8 = new TextEncoder()
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const valid = ok => { if (!ok) throw new Error('Invalid Vault file or credentials') }
const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))
function encode(data) {
  let result = ''
  for (let i=0; i<data.length; i+=8192) result += String.fromCharCode(...data.subarray(i,i+8192))
  return btoa(result)
}
const scope = ({account,vault},revision=1) => ({account,vault,item:vault,revision})
const aes = raw => crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])

export function readPacket(data, user) {
  const {account,vault,version,wrapped,recovery,ciphertext,salt} = data
  valid(version === 1 && uuid.test(account) && account.toLowerCase() === user && uuid.test(vault))
  valid([wrapped,recovery,ciphertext,salt].every(v=>typeof v === 'string'))
  valid(decode(salt).length === 32 && decode(wrapped).length === 61 && (recovery === "" || decode(recovery).length === 60))
  return {version,account:user,vault:vault.toLowerCase(),wrapped,recovery,ciphertext,salt}
}
async function derive(password, salt) {
  const base = await crypto.subtle.importKey('raw',utf8.encode(password.normalize('NFC')),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',salt:decode(salt),hash:'SHA-256',iterations:600000},
    base,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
function checkDocument(doc) {
  valid(uuid.test(doc.revision) && Array.isArray(doc.ancestors) && doc.ancestors.every(id=>uuid.test(id)) &&
    !doc.ancestors.includes(doc.revision))
  const folders = new Set(doc.folders.map(f=>f.id))
  valid(folders.size === doc.folders.length && doc.folders.every(f=>uuid.test(f.id) && typeof f.name==='string'))
  valid(new Set(doc.entries.map(e=>e.id.toLowerCase())).size === doc.entries.length)
  valid(doc.entries.every(e=>uuid.test(e.id) && (e.folder === '' || folders.has(e.folder)) &&
    [e.username,e.title,e.secret].every(v=>typeof v==='string') &&
    typeof e.isNote==='boolean' && typeof e.favourite==='boolean'))
  return doc
}
export async function decryptDocument(packet,key) {
  const raw = await openVault(key,scope(packet),decode(packet.ciphertext))
  try { return checkDocument(JSON.parse(new TextDecoder().decode(raw))) } finally { raw.fill(0) }
}
export async function editDocument(packet,key,doc) {
  const next = checkDocument({...doc,ancestors:[...doc.ancestors,doc.revision],revision:crypto.randomUUID()})
  const data = utf8.encode(JSON.stringify(next))
  try {
    const ciphertext = encode(await sealVault(key,scope(packet),data))
    return {packet:{...packet,ciphertext},doc:next}
  } finally { data.fill(0) }
}
export async function passwordBytes(packet,password) {
  return openVault(await derive(password,packet.salt),scope(packet,2),decode(packet.wrapped))
}
async function openBytes(packet,raw) {
  try {
    const key = await aes(raw)
    return {key,doc:await decryptDocument(packet,key)}
  } finally { raw.fill(0) }
}
export async function unlockPassword(packet,password) {
  return openBytes(packet,await passwordBytes(packet,password))
}
export async function resetPassword(packet,code,password) {
  valid(packet.recovery && /^[A-Za-z0-9_-]{43}$/.test(code) && [...password.normalize('NFC')].length>=15)
  const backup = decode(code.replaceAll('-','+').replaceAll('_','/')+'=')
  const raw = await unwrapRecovery(decode(packet.recovery),backup,scope(packet))
  try {
    const key = await aes(raw)
    const doc = await decryptDocument(packet,key)
    const salt = encode(crypto.getRandomValues(new Uint8Array(32)))
    const wrapped = encode(await sealVault(await derive(password,salt),scope(packet,2),raw))
    return {packet:{...packet,salt,wrapped},key,doc}
  } finally { backup.fill(0); raw.fill(0) }
}
export async function backupPacket(packet,raw,password) {
  valid([...password.normalize('NFC')].length>=15 && password.trim().length>0)
  await decryptDocument(packet,await aes(raw))
  const salt = encode(crypto.getRandomValues(new Uint8Array(32)))
  const wrapped = encode(await sealVault(await derive(password,salt),scope(packet,2),raw))
  return {...packet,version:1,salt,wrapped,recovery:''}
}

export async function enablePasskey(packet,password,live,signal,credentials,managedKey) {
  const raw = managedKey ?? await passwordBytes(packet,password)
  try {
    await decryptDocument(packet,await aes(raw))
    const {key,device,passkey} = await bindPasskey(packet.account,live,signal,credentials)
    return {device,passkey,box:await sealVault(key,scope(packet,3),raw)}
  } finally { raw.fill(0) }
}
export async function unlockPasskey(packet,binding,live,signal,credentials) {
  const key = await unlockBinding(packet.account,binding.device,binding.passkey,live,signal,credentials)
  return openBytes(packet,await openVault(key,scope(packet,3),binding.box))
}

export function newer(local,incoming) {
  return incoming.ancestors.includes(local.revision) && incoming.revision !== local.revision
}
export function expired(start,now) { return start !== null && now-start > 600000 }

// Only encrypted packets, their public context and an optional browser binding enter IndexedDB.
export async function device(user, change) {
  const db = await new Promise((resolve,reject)=>{
    const req = indexedDB.open('tracku-portable-v1',1)
    req.onupgradeneeded = ()=>req.result.createObjectStore('packets')
    req.onsuccess = ()=>resolve(req.result)
    req.onerror = ()=>reject(req.error)
  })
  try {
    return await new Promise((resolve,reject)=>{
      const tx = db.transaction('packets',change?'readwrite':'readonly')
      const table = tx.objectStore('packets')
      const req = table.get(user)
      let next
      req.onsuccess = ()=>{
        if (!change) return
        if (!change.live() || req.result?.stamp !== change.expected) return tx.abort()
        const input = change.packet
        if (input.version === 2 && input.account === user && uuid.test(input.vault) &&
            typeof input.ciphertext === 'string' && (!req.result || req.result.packet.vault === input.vault)) {
          next = {packet:{version:2,account:user,vault:input.vault,ciphertext:input.ciphertext},
            binding:change.binding,stamp:crypto.randomUUID()}
        } else {
          if (req.result?.packet.version === 2) return tx.abort()
          next = {packet:readPacket(input,user),binding:change.binding,stamp:crypto.randomUUID()}
        }
        // Local edits, password resets and imports must not discard unacknowledged writes.
        const replica = change.replica ?? req.result?.replica
        if (replica) next.replica = replica
        const signer = req.result?.signer ?? change.signer
        if (signer && input.version===1) next.signer = signer
        table.put(next,user)
      }
      tx.oncomplete = ()=>resolve(next ?? req.result ?? null)
      tx.onabort = ()=>reject(new Error('Vault changed or storage unavailable'))
    })
  } finally { db.close() }
}
