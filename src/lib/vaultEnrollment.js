import {sealVault,openVault} from './vaultEnvelope.js'
import {signRenewalProof} from './vaultProof.js'
import {device} from './vaultPortable.js'

const curve = {name:'ECDSA',namedCurve:'P-256'}
const id = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const b64 = data=>btoa(String.fromCharCode(...data))
function check(ok) { if (!ok) throw new Error('Vault device approval unavailable') }

// Store the wrapped device signer before requesting a challenge. A lost
// response must never cause a new key to replace a successfully enrolled one.
export async function authorizeBrowser(client,scope,register,store=device) {
  const {account,vault,key,isCurrent} = scope
  const context = {account,vault,item:vault,revision:6}
  check(isCurrent())
  const initial = await client.auth.getSession()
  const token = initial.data?.session?.access_token
  check(token && !initial.error && initial.data.session.user.id === account)
  async function active() {
    check(isCurrent())
    const {data,error} = await client.auth.getSession()
    check(isCurrent() && !error && data?.session?.access_token === token && data.session.user.id === account)
  }
  let row = await store(account)
  check(row?.packet.account === account && row.packet.vault === vault)
  if (!row.signer) {
    check(register)
    const pair = await crypto.subtle.generateKey(curve,true,['sign','verify'])
    const raw = new Uint8Array(await crypto.subtle.exportKey('pkcs8',pair.privateKey))
    try {
      const signer = {device:crypto.randomUUID(),pub:b64(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey))),
        box:await sealVault(key,context,raw)}
      await active()
      row = await store(account,{packet:row.packet,binding:row.binding,signer,expected:row.stamp,live:isCurrent})
    } finally { raw.fill(0) }
  }
  const {device:deviceId,pub,box} = row.signer
  check(id.test(deviceId))
  const raw = await openVault(key,context,box)
  let privateKey
  try { privateKey = await crypto.subtle.importKey('pkcs8',raw,curve,false,['sign']) }
  finally { raw.fill(0) }
  const fields = {vault,device:deviceId,...(register ? {pub} : {})}
  const action = register ? 'register' : 'renew'
  async function send(body) {
    await active()
    const {data,error} = await client.functions.invoke('vault-device',{
      body,headers:{Authorization:'Bearer '+token},
    })
    await active()
    check(!error && data)
    return data
  }
  const {ref,challenge,expires} = await send({...fields,action})
  check(id.test(ref) && Number.isSafeInteger(expires) && expires*1000 > Date.now())
  const nonce = Uint8Array.from(atob(challenge),c=>c.charCodeAt(0))
  check(nonce.length === 32)
  const proof = register ? new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},privateKey,
    new Uint8Array([...new TextEncoder().encode('tracku:first-proof:v1:'),...nonce])))
    : await signRenewalProof({privateKey},nonce)
  const result = await send({...fields,action:action+'Finish',ref,proof:b64(proof)})
  check(result.device === deviceId)
  return row
}
