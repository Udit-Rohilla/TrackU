import { createClient } from 'npm:@supabase/supabase-js@2.105.1'
import { Pool } from 'npm:pg@8.16.3'
import { lockHandler } from '../../../server/vaultLock.mjs'

function required(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw new Error('Missing Vault configuration')
  return value
}

const url = new URL(required('SUPABASE_URL'))
const origin = new URL(required('VAULT_WEB_ORIGIN'))
const database = new URL(required('VAULT_LOCK_DATABASE_URL'))
if (url.protocol !== 'https:' || origin.protocol !== 'https:' ||
    !['postgres:', 'postgresql:'].includes(database.protocol) || database.search ||
    !database.username || !database.password) throw new Error('Invalid Vault configuration')
const { auth } = createClient(url.origin, required('SUPABASE_ANON_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})
const pool = new Pool({connectionString: database.href, ssl: {rejectUnauthorized: true},
  max: 2, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000, query_timeout: 10000})
Deno.serve(lockHandler({pool,auth,issuer:url.origin+'/auth/v1',origin:origin.origin,pepper:required('VAULT_LOCK_PEPPER'),
  recoverySecret:required('VAULT_RECOVERY_KEY')}))
