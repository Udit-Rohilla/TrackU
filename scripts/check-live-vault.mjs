// Only request public assets from TrackU. No credentials or user records needed.
const site = 'https://tracku-app.vercel.app'
async function get(path, type) {
  const url = new URL(path, site)
  if (url.origin !== site) throw new Error('Unexpected asset origin')
  const res = await fetch(url, {
    redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Cache-Control': 'no-cache' },
  })
  if (!res.ok || !res.headers.get('content-type')?.includes(type)) throw new Error('Unexpected response for '+path)
  return res.text()
}
async function check() {
  const html = await get('/vault', 'text/html')
  const entry = html.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1]
  if (!entry) throw new Error('Missing entry script')
  const app = await get(entry, 'javascript')
  const vault = app.match(/VaultPage-[\w-]+\.js/)?.[0]
  if (!vault || !app.includes('/vault')) throw new Error('Vault route is missing')
  const source = await get('/assets/'+vault,'javascript')
  if (!source.includes('vault-lock') || !source.includes('request_vault_recovery')) throw new Error('Missing Vault integration')
  console.log('Verified production Vault route and assets at '+site+'/vault')
}
const attempts = process.argv.includes('--wait') ? 36 : 1
for (let i = 0; i < attempts; i++) {
  try { await check(); break }
  catch (err) {
    if (i === attempts - 1) { console.error('Release unconfirmed. '+err.message); process.exitCode = 1 }
    else await new Promise(resolve=>setTimeout(resolve,10000))
  }
}
