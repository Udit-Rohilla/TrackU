import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
})

// After a write fails — commonly because the access token expired while the app
// was backgrounded (typical for a home-screen PWA) — force a token refresh so the
// caller can retry the write once. Returns true if a valid session was restored.
export async function recoverSession() {
  const { data } = await supabase.auth.refreshSession()
  return !!data?.session
}

// Run a Supabase write; if it fails (commonly an expired token after a
// backgrounded PWA resumes), refresh the session and try once more. Pass a thunk
// that builds the query fresh each call. Returns the final { data, error }.
export async function withSessionRetry(run) {
  let res = await run()
  if (res?.error) {
    await recoverSession()
    res = await run()
  }
  return res
}
