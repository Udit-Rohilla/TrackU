// Password set/change form, all through Supabase Auth.
// Used by SettingsPage (requireCurrent) and ResetPasswordPage (after the emailed reset link).
import { useState } from 'react'
import { supabase } from '../../lib/supabase'

// Minimum password length (matches the sign-up check in AuthPage).
const MIN = 8
const input = 'w-full text-[16px] md:text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl px-4 py-2.5 text-gray-900 dark:text-white outline-none focus:border-accent-400 transition-colors placeholder-gray-300 dark:placeholder-gray-600'
const primary = 'w-full text-sm font-medium py-2.5 rounded-xl bg-accent-600 hover:bg-accent-700 text-white transition-all active:scale-95 disabled:opacity-50'

// Password change.
//  • requireCurrent (Settings): step 1 checks your current password; only then
//    are the new-password fields shown. No password yet / forgot it → email link.
//  • without it (reset screen): you were verified by the emailed link.
// Props: email (for re-check + reset link), requireCurrent, submitLabel, onDone() after a successful save.
export default function PasswordForm({ email, requireCurrent = false, submitLabel = 'Save password', onDone }) {
  const [step, setStep] = useState(requireCurrent ? 'verify' : 'new')
  const [current, setCurrent] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function verify(e) {
    e.preventDefault()
    setError(''); setNotice('')
    if (!current) return
    setBusy(true)
    // Re-signs in the same account; fails if the password is wrong.
    const { error } = await supabase.auth.signInWithPassword({ email, password: current })
    setBusy(false)
    if (error) { setError('That password is incorrect.'); return }
    setCurrent(''); setStep('new')
  }

  // Fallback for Google-only accounts or a forgotten password; link lands on /?reset=1.
  async function emailLink() {
    setError(''); setNotice('')
    setBusy(true)
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + '/?reset=1' })
    setBusy(false)
    if (error) setError(error.message)
    else setNotice(`We emailed a link to ${email}. Open it to choose a new password.`)
  }

  async function save(e) {
    e.preventDefault()
    setError(''); setNotice('')
    if (pw.length < MIN) return setError(`Use at least ${MIN} characters.`)
    if (pw !== pw2) return setError("The two passwords don't match.")
    setBusy(true)
    // Supabase may demand a recent sign-in for this; mapped to a friendly message below.
    const { error } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) {
      setError(/reauth|recent/i.test(error.message)
        ? 'For safety, sign out and sign in again, then change the password right away.'
        : /same|different/i.test(error.message)
          ? 'That is already your password — pick a new one.'
          : error.message)
      return
    }
    setPw(''); setPw2('')
    setNotice('✓ Password changed.')
    if (requireCurrent) setStep('verify')
    onDone?.()
  }

  const messages = (
    <>
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
      {notice && <p className="text-xs text-emerald-600 dark:text-emerald-400" role="status">{notice}</p>}
    </>
  )

  if (step === 'verify') return (
    <form onSubmit={verify} className="space-y-2">
      <input type="password" autoComplete="current-password" placeholder="Current password"
        value={current} onChange={e => setCurrent(e.target.value)} className={input} />
      {messages}
      <button type="submit" disabled={busy || !current} className={primary}>{busy ? 'Checking…' : 'Continue'}</button>
      <button type="button" onClick={emailLink} disabled={busy} className="w-full text-xs text-accent-600 dark:text-accent-400 hover:underline pt-1">
        No password yet, or forgot it? Email me a link
      </button>
    </form>
  )

  return (
    <form onSubmit={save} className="space-y-2">
      <input type={show ? 'text' : 'password'} autoComplete="new-password" placeholder={`New password (${MIN}+ characters)`} autoFocus={requireCurrent}
        value={pw} onChange={e => setPw(e.target.value)} className={input} />
      <input type={show ? 'text' : 'password'} autoComplete="new-password" placeholder="Confirm new password"
        value={pw2} onChange={e => setPw2(e.target.value)} className={input} />
      <label className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 select-none">
        <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} className="accent-accent-600" /> Show passwords
      </label>
      {messages}
      <button type="submit" disabled={busy || !pw} className={primary}>{busy ? 'Saving…' : submitLabel}</button>
      {requireCurrent && (
        <button type="button" onClick={() => { setStep('verify'); setPw(''); setPw2(''); setError('') }} className="w-full text-xs text-gray-500 hover:underline pt-1">Cancel</button>
      )}
    </form>
  )
}
