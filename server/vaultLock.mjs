import { Buffer } from 'node:buffer'
import { randomBytes, randomUUID, createHmac, createHash, timingSafeEqual } from 'node:crypto'
import { sessionResolver } from './vaultDevice.mjs'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const seconds = ()=>Math.floor(Date.now()/1000)
const check = ok=>{ if (!ok) throw new Error('Vault unavailable') }
const digest = token=>createHash('sha256').update(token).digest()
function keyBytes(text) {
  check(typeof text==='string' && text.length===44)
  const value=Buffer.from(text,'base64')
  check(value.length===32 && value.toString('base64')===text)
  return value
}
function credential(input,kind) {
  check(typeof input==='string' && input.length>0 && input.length<=512)
  const value=input.normalize('NFC')
  if (kind!==undefined) check(kind==='pin6' ? /^[0-9]{6}$/.test(value) :
    kind==='pin4' ? /^[0-9]{4}$/.test(value) :
    kind==='password' && [...value].length>=15 && value.trim().length>0)
  return value
}

// The server secret is separate from PostgreSQL. No client or database row
// receives a standalone short-PIN verifier.
async function wrapKey(pepper,context,salt,secret) {
  const input=createHmac('sha256',pepper).update(context).update(secret).digest()
  try {
    const base=await crypto.subtle.importKey('raw',input,'PBKDF2',false,['deriveKey'])
    return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},
      base,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  } finally { input.fill(0) }
}

async function seal(pepper,context,secret,key) {
  const salt=randomBytes(32),iv=randomBytes(12)
  const wrapping=await wrapKey(pepper,context,salt,secret)
  const box=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context},wrapping,key)
  return Buffer.concat([salt,iv,Buffer.from(box)])
}

async function open(pepper,context,secret,box) {
  check(box.length===92)
  const wrapping=await wrapKey(pepper,context,box.subarray(0,32),secret)
  try {
    return Buffer.from(await crypto.subtle.decrypt({name:'AES-GCM',iv:box.subarray(32,44),
      additionalData:context},wrapping,box.subarray(44)))
  } catch { return null }
}

async function recoveryBox(master,context,version,bytes,encrypt) {
  const aad=Buffer.from('tracku:recovery:v1:'+context.toString()+version)
  const aes=await crypto.subtle.importKey('raw',master,'AES-GCM',false,['encrypt','decrypt'])
  const iv=encrypt?randomBytes(12):bytes.subarray(0,12)
  const options={name:'AES-GCM',iv,additionalData:aad}
  if (encrypt) return Buffer.concat([iv,Buffer.from(await crypto.subtle.encrypt(options,aes,bytes))])
  check(bytes.length===60)
  return Buffer.from(await crypto.subtle.decrypt(options,aes,bytes.subarray(12)))
}

export function sharedLock(pool,resolve,secretKey,clock=seconds,recoverySecret) {
  const recovery=keyBytes(recoverySecret)
  check(!timingSafeEqual(recovery,keyBytes(secretKey)))
  const pepper=keyBytes(secretKey)
  return async (token,input)=>{
    const s=await resolve(token)
    check(uuid.test(s.account) && uuid.test(s.session) && ['aal1','aal2'].includes(s.aal) &&
      Number.isSafeInteger(s.expires) && s.expires>clock())
    const {action,kind}=input
    check(['create','migrate','unlock','change','refresh','recover'].includes(action))
    const setting=['create','migrate','change','recover'].includes(action)
    if (setting) check(['pin4','pin6','password'].includes(kind))
    const secret=action==='refresh' ? null : credential(input.secret,setting?kind:undefined)
    if (action==='change') credential(input.current)
    const db=await pool.connect()
    const query=async (sql,...values)=>(await db.query(sql,values)).rows
    const one=async (...args)=>(await query(...args))[0]
    let discard=false,key
    try {
      await db.query('BEGIN')
      await db.query('SET LOCAL ROLE tracku_vault_lock')
      await query("SELECT set_config('tracku.account',$1,true),set_config('tracku.session',$2,true)",s.account,s.session)
      check(await one('SELECT 1 WHERE vault_private.device_session_live()'))
      let root=await one('SELECT vault_id,key_revision,sync_paused,lock_version FROM vault_private.vaults WHERE owner_id=$1 FOR UPDATE',s.account)
      const now=clock()
      check(!root?.sync_paused && s.expires>now)
      const grant=await one('SELECT * FROM vault_private.sessions WHERE owner_id=$1 AND session_id=$2',s.account,s.session)
      check(!grant?.revoked_at)
      const lock=await one('SELECT * FROM vault_private.shared_locks WHERE owner_id=$1',s.account)
      if (action==='create' || action==='migrate') {
        check(!root?.lock_version && !lock && (!root || action==='migrate'))
        if (action==='migrate') {
          check(uuid.test(input.vault))
          key=keyBytes(input.key)
          if (root) {
            check(root.vault_id===input.vault && grant?.device_id && Number(grant.key_revision)===Number(root.key_revision)
              && Date.parse(grant.expires_at)>now*1000 && Date.parse(grant.verified_at)>(now-900)*1000)
            check(await one('SELECT device_id FROM vault_private.devices WHERE owner_id=$1 AND device_id=$2 AND revoked_at IS NULL',s.account,grant.device_id))
            const sample=await one('SELECT item_id,item_revision,envelope FROM vault_private.items WHERE owner_id=$1 LIMIT 1',s.account)
            if (sample) {
              const aad=Buffer.from('tracku:v1:'+s.account+':'+input.vault+':'+sample.item_id+':'+sample.item_revision)
              const aes=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['decrypt'])
              const bytes=sample.envelope
              const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(1,13),additionalData:aad},aes,bytes.subarray(13))
              new Uint8Array(plain).fill(0)
            }
          }
        } else key=randomBytes(32)
        if (!root) {
          const vault=action==='create'?randomUUID():input.vault
          root=await one('INSERT INTO vault_private.vaults(owner_id,vault_id) VALUES($1,$2) RETURNING vault_id,key_revision',s.account,vault)
        }
      } else check(root && lock && root.lock_version===lock.version)
      const vault=root.vault_id
      const context=Buffer.from('tracku:managed:v1:'+s.account+':'+vault+':'+root.key_revision+':')
      let refresh
      if (action==='refresh') {
        const candidate=keyBytes(input.refresh)
        check(grant?.proof_type==='shared' && grant.refresh_hash && timingSafeEqual(digest(candidate),grant.refresh_hash)
          && Number(grant.key_revision)===Number(root.key_revision) && grant.lock_version===lock.version)
        refresh=candidate
      } else if (action==='recover') {
        check(uuid.test(input.request) && lock.recovery_box)
        const hash=digest(keyBytes(input.proof))
        check((await one('SELECT vault_private.consume_recovery($1,$2) AS consumed',input.request,hash))?.consumed===true)
        key=await recoveryBox(recovery,context,lock.version,lock.recovery_box,false)
      } else if (lock) {
        if (Number(lock.retry_at)>now) {
          await db.query('COMMIT')
          return {retryAfter:Number(lock.retry_at)-now}
        }
        key=await open(pepper,context,action==='change'?credential(input.current):secret,lock.box)
        if (!key) {
          const attempts=Math.min(100,Number(lock.failures)+1)
          const retryAfter=attempts<4?0:Math.min(3600,5*2**(attempts-4))
          await query('UPDATE vault_private.shared_locks SET failures=$1,retry_at=$2 WHERE owner_id=$3',attempts,clock()+retryAfter,s.account)
          // A wrong guess MUST commit the counter.
          await db.query('COMMIT')
          return {retryAfter}
        }
      }
      let version=lock?.version
      if (setting) {
        version=randomUUID()
        const box=await seal(pepper,context,secret,key)
        if (lock) {
          await query('UPDATE vault_private.shared_locks SET box=$1,version=$2,failures=0,retry_at=0 WHERE owner_id=$3',box,version,s.account)
        } else {
          await query('INSERT INTO vault_private.shared_locks(owner_id,box,version) VALUES($1,$2,$3)',s.account,box,version)
        }
        await query('UPDATE vault_private.vaults SET lock_version=$1 WHERE owner_id=$2',version,s.account)
        await query('DELETE FROM vault_private.requests WHERE owner_id=$1',s.account)
        await query('DELETE FROM vault_private.sessions WHERE owner_id=$1 AND revoked_at IS NULL',s.account)
      } else if (action==='unlock') {
        await query('UPDATE vault_private.shared_locks SET failures=0,retry_at=0 WHERE owner_id=$1',s.account)
      }
      if (setting || (action==='unlock' && !lock.recovery_box)) {
        const wrapped=await recoveryBox(recovery,context,version,key,true)
        await query('UPDATE vault_private.shared_locks SET recovery_box=$1 WHERE owner_id=$2',wrapped,s.account)
      }
      refresh ??= randomBytes(32)
      check(s.expires>clock() && await one('SELECT 1 WHERE vault_private.device_session_live()'))
      const stamp=clock()
      await query(`INSERT INTO vault_private.sessions(owner_id,session_id,proof_type,key_revision,verified_at,expires_at,refresh_hash,lock_version)
        VALUES($1,$2,'shared',$3,$4,$5,$6,$7)
        ON CONFLICT(owner_id,session_id) DO UPDATE SET proof_type='shared',device_id=NULL,
        key_revision=excluded.key_revision,verified_at=excluded.verified_at,expires_at=excluded.expires_at,
        refresh_hash=excluded.refresh_hash,lock_version=excluded.lock_version`,s.account,s.session,root.key_revision,
        new Date(stamp*1000).toISOString(),new Date(Math.min(stamp+900,s.expires)*1000).toISOString(),digest(refresh),version)
      await db.query('COMMIT')
      return {vault,account:s.account,refresh:refresh.toString('base64'),...(key?{key:key.toString('base64')}:{})}
    } catch {
      try { await db.query('ROLLBACK') } catch { discard=true }
      throw new Error('Vault unavailable')
    } finally { key?.fill(0); db.release(discard) }
  }
}

export function lockHandler({pool,auth,issuer,origin,pepper,recoverySecret}) {
  const execute=sharedLock(pool,sessionResolver(auth,issuer),pepper,seconds,recoverySecret)
  return async req=>{
    const headers={'Cache-Control':'no-store','Content-Type':'application/json','Access-Control-Allow-Origin':origin,
      'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info'}
    const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers})
    try {
      check(!req.headers.has('origin') || req.headers.get('origin')===origin)
      if(req.method==='OPTIONS') return new Response(null,{status:204,headers})
      const token=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._-]{1,16384})$/)?.[1]
      check(token && req.method==='POST' && req.headers.get('content-type')?.split(';')[0]==='application/json')
      const reader=req.body.getReader(), parts=[]
      let size=0
      for (;;) {
        const {value,done}=await reader.read()
        if(done) break
        size+=value.length
        check(size<=8192)
        parts.push(value)
      }
      return reply(await execute(token,JSON.parse(Buffer.concat(parts).toString())))
    } catch { return reply({error:'Vault unavailable'},403) }
  }
}
