import { Buffer } from 'node:buffer'
import { postgresVaultAuthority } from './vaultPostgres.mjs'

const id = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function check(ok) { if (!ok) throw new Error('Unavailable') }
function bytes(value, size) {
  check(typeof value === 'string')
  const data = Buffer.from(value,'base64')
  check(data.length === size && data.toString('base64') === value)
  return data
}

// The verifier is bound to the configured Supabase project. Never trust a
// session, account, authentication time or proof method supplied in the body.
export function sessionResolver(auth,issuer) {
  return async token=>{
    const {data,error} = await auth.getClaims(token)
    const c = data?.claims
    check(!error && c && c.iss === issuer && c.aud === 'authenticated' &&
      c.role === 'authenticated' && c.is_anonymous !== true && id.test(c.sub) && id.test(c.session_id))
    const passwords = (c.amr ?? []).filter(m=>m.method === 'password' && Number.isSafeInteger(m.timestamp))
    return {account:c.sub,session:c.session_id,expires:c.exp,aal:c.aal,
      reauthenticatedAt:passwords.length ? Math.max(...passwords.map(m=>m.timestamp)) : undefined}
  }
}

export function vaultDeviceHandler({pool,auth,issuer,origin,legacyFixture=false}) {
  const api = postgresVaultAuthority(pool,sessionResolver(auth,issuer),undefined,true)
  return async req=>{
    const headers = {'Cache-Control':'no-store','Content-Type':'application/json',
      'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS',
      'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info'}
    const reply = (value,status=200)=>new Response(JSON.stringify(value),{status,headers})
    try {
      check(!req.headers.has('origin') || req.headers.get('origin') === origin)
      if (req.method === 'OPTIONS') return new Response(null,{status:204,headers})
      check(req.method === 'POST' && req.headers.get('content-type')?.split(';')[0] === 'application/json')
      const token = req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._-]{1,16384})$/)?.[1]
      check(token && req.body)
      const reader = req.body.getReader()
      const chunks = []
      let size = 0
      for (;;) {
        const {done,value} = await reader.read()
        if (done) break
        size += value.length
        if (size > 2048) { await reader.cancel(); throw new Error() }
        chunks.push(value)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const {action,vault,device,pub,ref,proof} = body
      // Production keeps only renewal for migrating an already registered Vault.
      if (!legacyFixture) check(action==='renew' || action==='renewFinish')
      const matches = fields=>check(Object.keys(body).sort().join(',')===['action',...fields].sort().join(','))
      if (action==='locate' || action==='review') {
        matches(['code'])
        check(typeof body.code==='string' && /^[0-9a-f]{12}$/.test(body.code))
        return reply(action==='locate' ? await api.locate(token,body.code) : await api.review(token,{code:body.code}))
      }
      if (action==='pair') {
        matches(['vault','approver','pub','recipient','revision'])
        check(id.test(vault) && id.test(body.approver) && Number.isSafeInteger(body.revision))
        const pending=await api.begin(token,{vault,revision:body.revision,approver:body.approver,
          pub:bytes(pub,65),recipient:bytes(body.recipient,65)})
        return reply({...pending,challenge:Buffer.from(pending.challenge).toString('base64')})
      }
      if (action==='approve') {
        matches(['code','ref','delivery','credentials'])
        check(typeof body.code==='string' && typeof ref==='string' && id.test(ref))
        return reply(await api.review(token,{code:body.code,ref,delivery:bytes(body.delivery,189),
          credentials:bytes(body.credentials,body.credentials.length===164?122:182)}))
      }
      if (action==='collect' || action==='cancel') {
        check(typeof ref==='string' && id.test(ref))
        matches(action==='collect'?['ref','proof']:['ref'])
        return reply(action==='collect' ? await api.finish(token,{ref,proof:bytes(proof,64),pair:true})
          : await api.cancelPair(token,ref))
      }
      check(typeof vault === 'string' && id.test(vault) && typeof device === 'string' && id.test(device))
      const setup = action === 'register' || action === 'registerFinish'
      const finish = action === 'registerFinish' || action === 'renewFinish'
      check(setup || action === 'renew' || action === 'renewFinish')
      check(Object.keys(body).length === 3 + Number(setup) + 2*Number(finish))
      const input = setup ? {vault,device,pub:bytes(pub,65),deviceOnly:true} : {vault,returning:device,revision:1}
      if (!finish) {
        const pending = setup ? await api.startSetup(token,input) : await api.begin(token,input)
        return reply({...pending,challenge:Buffer.from(pending.challenge).toString('base64')})
      }
      check(typeof ref === 'string' && id.test(ref))
      const signed = {ref,proof:bytes(proof,64)}
      const confirmed = setup ? await api.finishSetup(token,input,signed)
        : await api.finish(token,{...signed,returning:device,vault})
      check(confirmed === device)
      return reply({device:confirmed})
    } catch { return reply({error:'Vault device authorization unavailable'},403) }
  }
}
