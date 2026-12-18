import { openVault, sealVault } from './vaultEnvelope.js'
import { device, decryptDocument, editDocument } from './vaultPortable.js'
import { syncReplica } from './vaultReplica.js'

// Only start from a verified grant for this account, session and unlock generation.
// Keep checkpoint and retry state out of exports and bind them to a separate scope.
export async function syncBrowserVault(client, scope, store = device) {
  const {account,vault,key,isCurrent} = scope
  const context = {account,vault,item:vault,revision:4}
  const active = () => {
    if (!isCurrent()) throw new Error('Vault session changed')
  }
  active()
  let row = await store(account)
  if (row?.packet.account !== account || row.packet.vault !== vault) throw new Error('Wrong Vault')
  let doc = await decryptDocument(row.packet,key)
  let replica = null
  if (row.replica) {
    const raw = await openVault(key,context,row.replica)
    try { replica = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)) }
    finally { raw.fill(0) }
  }
  active()
  const result = await syncReplica(client,scope,doc,replica,async (next,merged)=>{
    let packet = row.packet
    if (doc.revision !== merged.revision) {
      const updated = await editDocument(packet,key,{...doc,entries:merged.entries,folders:merged.folders})
      packet = updated.packet
      doc = updated.doc
    }
    const bytes = new TextEncoder().encode(JSON.stringify(next))
    try {
      const sealed = await sealVault(key,context,bytes)
      active()
      row = await store(account,{expected:row.stamp,live:isCurrent,packet,binding:row.binding,replica:sealed})
    } finally { bytes.fill(0) }
  })
  active()
  if ((await store(account))?.stamp !== row.stamp) throw new Error("stale Vault snapshot")
  active()
  return {conflict:result.conflict,row,doc}
}
