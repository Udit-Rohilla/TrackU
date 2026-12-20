import { requestDevice, publicBytes } from './vaultAccess.js'
import { signRecipientProof } from './vaultProof.js'
import { openVault, sealVault } from './vaultEnvelope.js'
import { device, editDocument, unlockPassword } from './vaultPortable.js'
import { syncGrantedVault } from './vaultGrant.js'

const b64 = data=>btoa(String.fromCharCode(...data))
const bytes = text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0))
const prefix = uuid=>uuid.replaceAll('-','').slice(0,12)
const now = ()=>Math.floor(Date.now()/1000)
function check(ok) { if (!ok) throw new Error('Pairing unavailable') }

// Compare on both screens. Include both laptop keys, the phone identity and
// the full server challenge so a relay cannot silently replace either key.
export async function fingerprint({account,vault,approver,ref,expires,trusted,pub,recipient,challenge}) {
  const label = new TextEncoder().encode('tracku:pair:v1:'+ [account,vault,approver,ref,expires].join(':')+':')
  const digest = await crypto.subtle.digest('SHA-256',new Uint8Array([...label,...trusted,...pub,...recipient,...challenge]))
  return Array.from(new Uint8Array(digest).slice(0,6),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase().match(/.{4}/g).join(' ')
}

export async function startPairing(client,account,code,live,store=device) {
  check(live() && /^[0-9a-f]{12}$/.test(code) && !await store(account))
  const initial = await client.auth.getSession()
  const token = initial.data?.session?.access_token
  check(!initial.error && token && initial.data.session.user.id===account)
  let ref,expires=now()+300,cancelled=false,prepared
  let current=live
  const active=()=>!cancelled && current() && now()<expires
  async function verify() {
    const {data,error}=await client.auth.getSession()
    check(active() && !error && data?.session?.user.id===account && data.session.access_token===token)
  }
  async function send(body) {
    await verify()
    const {data,error}=await client.functions.invoke('vault-device',{body,headers:{Authorization:'Bearer '+token}})
    await verify()
    check(!error && data)
    return data
  }
  const located=await send({action:'locate',code})
  const {vault,approver,revision}=located
  check(prefix(approver)===code && revision===1)
  const trusted=bytes(located.trusted)
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
  const pub=await publicBytes(pair)
  const pending=await requestDevice({account,vault,revision},trusted,active,async recipient=>{
    const issued=await send({action:'pair',vault,approver,revision,pub:b64(pub),recipient:b64(recipient)})
    ref=issued.ref
    expires=issued.expires
    return {challenge:bytes(issued.challenge),expires}
  })
  const comparison=await fingerprint({account,vault,approver,ref,trusted,pub,...pending.request})
  const proof=b64(await signRecipientProof(pair,pending.request.challenge))
  await verify()
  return {
    display:{code:prefix(ref),comparison,expires},
    async cancel(){
      cancelled=true
      prepared=null
      pending.cancel()
      const session=await client.auth.getSession()
      if (session.data?.session?.access_token===token) {
        await client.functions.invoke('vault-device',{body:{action:'cancel',ref},headers:{Authorization:'Bearer '+token}})
      }
    },
    async finish(password,isCurrent){
      current=isCurrent
      await verify()
      check(!await store(account))
      if (!prepared) {
        const response=await send({action:'collect',ref,proof})
        const raw=await pending.accept(bytes(response.delivery))
        let key
        try { key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']) }
        finally { raw.fill(0) }
        const credentials=await openVault(key,{account,vault,item:ref,revision:7},bytes(response.credentials))
        check(credentials.length===93 || credentials.length===153)
        const base={account,vault,version:1,salt:b64(credentials.slice(0,32)),
          wrapped:b64(credentials.slice(32,93)),recovery:b64(credentials.slice(93))}
        const {packet}=await editDocument(base,key,{folders:[],entries:[],ancestors:[],revision:crypto.randomUUID()})
        const der=new Uint8Array(await crypto.subtle.exportKey('pkcs8',pair.privateKey))
        try {
          const box=await sealVault(key,{account,vault,item:vault,revision:6},der)
          prepared={packet,signer:{device:response.device,pub:b64(pub),box}}
        } finally { der.fill(0) }
      }
      const {key}=await unlockPassword(prepared.packet,password)
      await verify()
      // Initialize from a genuinely empty document. Pull the entire first
      // snapshot before publishing anything into the browser's real store.
      let staged={...prepared,stamp:crypto.randomUUID()}
      const memory=async (id,change)=>{
        check(id===account && active())
        if (change) {
          check(change.live() && change.expected===staged.stamp)
          staged={...staged,packet:change.packet,replica:change.replica,stamp:crypto.randomUUID()}
        }
        return staged
      }
      const result=await syncGrantedVault(client,{account,vault,key,isCurrent:active},memory)
      check(!result.conflict)
      await verify()
      const row=await store(account,{packet:staged.packet,signer:staged.signer,replica:staged.replica,
        expected:undefined,live:active})
      check(active())
      cancelled=true
      prepared=null
      return {row,key,doc:result.doc}
    },
  }
}
