import { decryptDocument, device, editDocument, passwordBytes } from './vaultPortable.js'

function check(ok) { if (!ok) throw new Error('Vault lock unavailable') }

export async function requestLock(client,account,body,live) {
  check(live())
  const before=await client.auth.getSession()
  const token=before.data?.session?.access_token
  check(live() && token && !before.error && before.data.session.user.id===account)
  const {data,error}=await client.functions.invoke('vault-lock',{body,headers:{Authorization:'Bearer '+token}})
  const after=await client.auth.getSession()
  check(live() && !after.error && after.data?.session?.access_token===token && !error && data)
  if (Number.isInteger(data.retryAfter)) throw Object.assign(new Error('Check your Vault lock'),{retryAfter:data.retryAfter})
  check(data.account===account && typeof data.refresh==='string' && typeof data.vault==='string')
  return data
}

export async function openShared(client,account,saved,action,values,live,store=device) {
  const body={action,...values}
  if (action==='migrate') {
    check(saved?.packet.version===1)
    const old=await passwordBytes(saved.packet,values.current)
    try {
      const previous=await crypto.subtle.importKey('raw',old,'AES-GCM',false,['decrypt'])
      await decryptDocument(saved.packet,previous)
      body.key=btoa(String.fromCharCode(...old))
      body.vault=saved.packet.vault
      delete body.current
    } finally { old.fill(0) }
  }
  const result=await requestLock(client,account,body,live)
  const {vault,refresh}=result
  check(!saved || saved.packet.vault===vault)
  const bytes=Uint8Array.from(atob(result.key),c=>c.charCodeAt(0))
  try {
    check(bytes.length===32)
    const key=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])
    const base={version:2,account,vault}
    // Unlocking on another device must pull the original folder IDs.
    const folders=action==='create' ? ['Personal','Work','Travel'].map(name=>({id:crypto.randomUUID(),name})) : []
    const packet=saved ? {...base,ciphertext:saved.packet.ciphertext} :
      (await editDocument(base,key,{folders,entries:[],revision:crypto.randomUUID(),ancestors:[]})).packet
    const doc=await decryptDocument(packet,key)
    check(live())
    const row=await store(account,{expected:saved?.stamp,packet,binding:saved?.binding,live})
    check(live())
    return {row,opened:{key,doc,refresh}}
  } finally { bytes.fill(0) }
}
