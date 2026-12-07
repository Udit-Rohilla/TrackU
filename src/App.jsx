// Root component: watches the Supabase auth session and routes between the
// sign-in page, the password-reset screen and the signed-in AppShell.
// Mounted by main.jsx inside the router and global providers.

import { lazy, Suspense, useEffect, useState } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { supabase } from './lib/supabase'
import AppShell from './pages/AppShell'
import ResetPasswordPage from './pages/ResetPasswordPage'

const AuthPage = lazy(() => import('./pages/AuthPage'))

// session: undefined = still loading, null = signed out, object = signed in.
export default function App() {
  const [session, setSession] = useState(undefined)
  // Arrived from a "reset password" email → show the new-password screen first.
  const [recovering, setRecovering] = useState(() =>
    new URLSearchParams(window.location.search).get('reset') === '1' || /type=recovery/.test(window.location.hash))

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
      setSession(session)
    })

    // A home-screen PWA suspends its auto-refresh timer while backgrounded, so the
    // token can be stale the instant it resumes. Refresh on foreground so the first
    // write after resuming (e.g. marking a task done) goes out with a valid token.
    function onVisible() {
      if (document.visibilityState === 'visible') supabase.auth.getSession()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      subscription.unsubscribe()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  if (session === undefined) return (
    <div className="h-screen flex items-center justify-center text-gray-500 text-sm">
      Loading…
    </div>
  )

  if (recovering && session) return (
    <ResetPasswordPage onDone={() => { setRecovering(false); window.history.replaceState(null, '', '/') }} />
  )

  return (
    <Routes>
      <Route path="/auth" element={!session ? <Suspense fallback={null}><AuthPage /></Suspense> : <Navigate to="/" />} />
      <Route path="/*" element={session ? <AppShell session={session} /> : <Navigate to="/auth" />} />
    </Routes>
  )
}