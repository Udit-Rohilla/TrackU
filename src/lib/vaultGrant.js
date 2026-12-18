import { syncBrowserVault } from './vaultBrowserSync.js'

function denied() {
  return Object.assign(new Error('Vault approval required'), {code:'42501'})
}

// Never persist the access token. A new Auth session (even for the same
// account) must pass its own probe. Every RPC also enforces the server grant.
export async function syncGrantedVault(client, scope, store) {
  if (!scope.isCurrent()) throw denied()
  const {data,error} = await client.auth.getSession()
  const token = data?.session?.access_token
  if (error || !token || data.session.user.id !== scope.account || !scope.isCurrent()) throw denied()
  let valid = true
  const matches = session => session?.user?.id === scope.account && session.access_token === token
  const {data:{subscription}} = client.auth.onAuthStateChange((_,session)=>{
    if (!matches(session)) valid = false
  })
  const isCurrent = () => valid && scope.isCurrent()
  const check = async () => {
    if (!isCurrent()) throw denied()
    const current = await client.auth.getSession()
    if (!isCurrent() || current.error || !matches(current.data?.session)) throw denied()
  }
  const bound = {async rpc(name,params) {
    await check()
    const reply = await client.rpc(name,params)
    await check()
    if (reply.error?.code === '42501') throw denied()
    return reply
  }}
  try {
    const probe = await bound.rpc('vault_pull',{p_vault:scope.vault,p_after:Number.MAX_SAFE_INTEGER,p_limit:1})
    if (probe.error || !Array.isArray(probe.data) || probe.data.length) throw new Error('Vault sync unavailable')
    const result = await syncBrowserVault(bound,{...scope,isCurrent},store)
    await check()
    return result
  } finally {
    subscription.unsubscribe()
  }
}
