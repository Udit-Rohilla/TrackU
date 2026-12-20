import { useState } from 'react'

const fieldClass = 'w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-gray-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500 dark:border-gray-700 dark:bg-gray-900 dark:text-white'
const labelClass = 'mb-1.5 block text-sm font-medium text-gray-800 dark:text-gray-200'

export default function VaultLockForm({ mode, busy = false, onSubmit, onCancel }) {
  const unlocking = mode === 'unlock'
  const changing = mode === 'change' || mode === 'migrate'
  const [kind, setKind] = useState('pin6')
  const [secret, setSecret] = useState('')
  const [repeat, setRepeat] = useState('')
  const [current, setCurrent] = useState('')
  const [error, setError] = useState('')

  const title = { recover: 'Set a new Vault lock', create: 'Create your vault lock', change: 'Change your vault lock', migrate: 'Set your vault lock', unlock: 'Unlock your vault' }[mode] || 'Vault lock'
  const secretLabel = unlocking ? 'PIN or password' : kind === 'password' ? 'Password' : `${kind === 'pin4' ? '4' : '6'}-digit PIN`
  const secretType = !unlocking && kind !== 'password' ? 'numeric' : 'text'
  const count = value => Array.from(value.normalize('NFC')).length

  function submit(event) {
    event.preventDefault()
    setError('')
    if (!secret.trim()) return setError('Enter your credential.')
    if (!unlocking && kind === 'pin4' && !/^\d{4}$/.test(secret)) return setError('Enter exactly 4 digits.')
    if (!unlocking && kind === 'pin6' && !/^\d{6}$/.test(secret)) return setError('Enter exactly 6 digits.')
    if (!unlocking && kind === 'password' && count(secret) < 15) return setError('Use at least 15 characters.')
    if (!unlocking && secret !== repeat) return setError('The credentials do not match.')
    if (changing && !current) return setError('Enter your current credential.')
    setCurrent(''); setSecret(''); setRepeat('')
    onSubmit?.(unlocking ? { secret } : { secret, kind, ...(changing ? { current } : {}) })
  }

  return <form onSubmit={submit} className="space-y-4" aria-labelledby="vault-lock-title">
    <div>
      <h2 id="vault-lock-title" className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Use the same lock on iPhone and web. TrackU verifies it online and stores a separately encrypted copy of your key for owner-assisted recovery.</p>
    </div>
    {!unlocking && <fieldset className="space-y-2">
      <legend className={labelClass}>Credential type</legend>
      {[['pin6', '6-digit PIN'], ['pin4', '4-digit PIN'], ['password', 'Password']].map(([value, label]) => <label key={value} className="mr-4 inline-flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
        <input type="radio" name="vault-lock-kind" value={value} checked={kind === value} onChange={() => { setKind(value); setSecret(''); setRepeat('') }} />{label}
      </label>)}
    </fieldset>}
    {changing && <label className="block"><span className={labelClass}>{mode==='migrate'?'Current local Vault password':'Current PIN or password'}</span><input className={fieldClass} type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} /></label>}
    <label className="block"><span className={labelClass}>{secretLabel}</span><input className={fieldClass} type="password" inputMode={secretType} autoComplete={unlocking ? 'current-password' : 'new-password'} value={secret} onChange={e => setSecret(e.target.value)} /></label>
    {!unlocking && <label className="block"><span className={labelClass}>Repeat {secretLabel.toLowerCase()}</span><input className={fieldClass} type="password" inputMode={secretType} autoComplete="new-password" value={repeat} onChange={e => setRepeat(e.target.value)} /></label>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <div className="flex gap-2">
      <button type="submit" disabled={busy} className="rounded-xl bg-indigo-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? 'Please wait…' : unlocking ? 'Unlock' : 'Confirm'}</button>
      {onCancel && <button type="button" onClick={onCancel} disabled={busy} className="rounded-xl border border-gray-300 px-4 py-2.5 font-semibold text-gray-800 dark:border-gray-700 dark:text-gray-200">Cancel</button>}
    </div>
  </form>
}
