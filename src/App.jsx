import { useEffect, useState } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { supabase } from './lib/supabase'
import AuthPage from './pages/AuthPage'
import AppShell from './pages/AppShell'

export default function App() {
  const [session, setSession] = useState(undefined)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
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
    <div className="h-screen flex items-center justify-center text-gray-400 text-sm">
      Loading…
    </div>
  )

  return (
    <Routes>
      <Route path="/auth" element={!session ? <AuthPage /> : <Navigate to="/" />} />
      <Route path="/*" element={session ? <AppShell session={session} /> : <Navigate to="/auth" />} />
    </Routes>
  )
}