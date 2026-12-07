// Sign-in / sign-up screen, shown by App.jsx when there is no Supabase session.
// Auth is handled entirely by Supabase Auth (Google OAuth or email + password).
import { useState } from 'react'
import { Check } from 'lucide-react'
import { supabase } from '../lib/supabase'

// Sign in / create account. Google first (the usual way in), then email +
// password. Phone: no card, form near the top so the keyboard never covers it.

const field = 'flex items-center h-11 rounded-[11px] border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 px-3 transition-[border-color,box-shadow] focus-within:border-accent-500 dark:focus-within:border-accent-400 focus-within:ring-[3px] focus-within:ring-accent-500/20'
const input = 'flex-1 min-w-0 bg-transparent outline-none text-[16px] md:text-[15px] text-gray-900 dark:text-white placeholder-gray-500'

// Supabase's messages → plain words.
function friendly(msg = '', signUp) {
  if (/invalid login|invalid credentials/i.test(msg)) return "That email and password don't match. Try again, or use Forgot?"
  if (/already registered|already exists/i.test(msg)) return 'There is already an account with this email. Sign in instead.'
  if (/password.*(at least|short|characters)/i.test(msg)) return 'Use at least 8 characters for the password.'
  if (/email not confirmed/i.test(msg)) return 'Confirm your email first: open the link we sent you.'
  if (/rate|too many/i.test(msg)) return 'Too many tries. Wait a minute and try again.'
  if (/fetch|network/i.test(msg)) return "Couldn't reach TrackU. Check your connection."
  return msg || (signUp ? "Couldn't create the account." : "Couldn't sign in.")
}

// Login form. Successful sign-in triggers Supabase's auth listener in App.jsx, which swaps to AppShell.
export default function AuthPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [isSignUp, setIsSignUp] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Sends a reset email; the link lands on /?reset=1, which App.jsx routes to ResetPasswordPage.
  async function handleForgot() {
    setError(''); setNotice('')
    if (!email.trim()) { setError('Enter your email first, then tap Forgot? again.'); return }
    setLoading(true)
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin + '/?reset=1' })
    setLoading(false)
    if (error) setError(friendly(error.message))
    else setNotice(`We emailed a link to ${email.trim()}. Open it to choose a new password.`)
  }

  async function handleEmailAuth(e) {
    e.preventDefault()
    setError(''); setNotice('')
    if (isSignUp && password.length < 8) { setError('Use at least 8 characters for the password.'); return }
    setLoading(true)
    const { data, error } = isSignUp
      ? await supabase.auth.signUp({ email: email.trim(), password })
      : await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setLoading(false)
    if (error) { setError(friendly(error.message, isSignUp)); return }
    // No session after sign-up means email confirmation is switched on in Supabase.
    if (isSignUp && !data?.session) setNotice(`Check ${email.trim()} for a link to confirm your account.`)
  }

  // Redirects away to Google; we come back to the site root with a session.
  async function handleGoogle() {
    setError('')
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } })
    if (error) setError(friendly(error.message))
  }

  function toggleMode() { setIsSignUp(v => !v); setError(''); setNotice('') }

  return (
    <div className="min-h-[100dvh] flex justify-center items-start md:items-center bg-gray-50 dark:bg-gray-950 px-[22px] pt-[max(72px,env(safe-area-inset-top))] pb-10 md:p-6">
      <div className="w-full max-w-[360px] md:p-8 md:rounded-[18px] md:border md:border-gray-200 md:dark:border-white/10 md:bg-white md:dark:bg-[#111113]">
        <div className="w-9 h-9 rounded-[10px] bg-gradient-to-br from-accent-500 to-violet-600 grid place-items-center text-white mb-[18px]">
          <Check size={18} strokeWidth={3} />
        </div>
        <h1 className="text-[22px] font-[650] tracking-[-0.02em] text-gray-900 dark:text-white">{isSignUp ? 'Create your account' : 'Sign in to TrackU'}</h1>
        <p className="text-[14px] text-gray-500 dark:text-gray-400 mt-1 mb-[22px]">{isSignUp ? 'Tasks, notes and routines in one place.' : 'Welcome back.'}</p>

        {error && <div role="alert" className="mb-3.5 text-[13px] leading-snug rounded-[10px] px-3 py-2.5 bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</div>}
        {notice && <div role="status" className="mb-3.5 text-[13px] leading-snug rounded-[10px] px-3 py-2.5 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{notice}</div>}

        <button type="button" onClick={handleGoogle}
          className="w-full h-11 rounded-[11px] border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800 flex items-center justify-center gap-2.5 text-[14px] font-[550] text-gray-900 dark:text-white transition-colors active:scale-[0.98]">
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          Continue with Google
        </button>

        <div className="flex items-center gap-3 my-[18px] text-[12px] text-gray-500 before:flex-1 before:h-px before:bg-gray-200 dark:before:bg-white/10 after:flex-1 after:h-px after:bg-gray-200 dark:after:bg-white/10">or with email</div>

        <form onSubmit={handleEmailAuth} noValidate={false}>
          <label className="block mb-3">
            <span className="block text-[12.5px] font-[550] text-gray-700 dark:text-gray-300 mb-1.5">Email</span>
            <div className={field}>
              <input type="email" autoComplete="email" inputMode="email" required placeholder="you@example.com"
                value={email} onChange={e => setEmail(e.target.value)} className={input} />
            </div>
          </label>
          <div className="mb-3">
            <div className="flex justify-between mb-1.5">
              <label htmlFor="pw" className="text-[12.5px] font-[550] text-gray-700 dark:text-gray-300">Password</label>
              {!isSignUp && <button type="button" onClick={handleForgot} disabled={loading} className="text-[12.5px] font-medium text-accent-600 dark:text-accent-400 hover:underline">Forgot?</button>}
            </div>
            <div className={field}>
              <input id="pw" type={show ? 'text' : 'password'} required autoComplete={isSignUp ? 'new-password' : 'current-password'}
                placeholder={isSignUp ? '8+ characters' : 'Password'} value={password} onChange={e => setPassword(e.target.value)} className={input} />
              <button type="button" onClick={() => setShow(s => !s)} aria-pressed={show} className="text-[12.5px] text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 pl-2">{show ? 'Hide' : 'Show'}</button>
            </div>
          </div>
          <button type="submit" disabled={loading}
            className="w-full h-11 mt-1.5 rounded-[11px] bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-[14px] font-semibold transition-transform active:scale-[0.98] disabled:opacity-60">
            {loading ? 'One moment…' : isSignUp ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <p className="text-center text-[13px] text-gray-500 dark:text-gray-400 mt-[18px]">
          {isSignUp ? 'Already have an account?' : 'New here?'}{' '}
          <button type="button" onClick={toggleMode} className="font-[550] text-accent-600 dark:text-accent-400 hover:underline">{isSignUp ? 'Sign in' : 'Create an account'}</button>
        </p>
      </div>
    </div>
  )
}
