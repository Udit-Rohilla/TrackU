import { useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PURPOSES = [
  ['lost_device', 'Lost device'],
  ['security_review', 'Security review'],
  ['user_request', 'User request'],
]

export default function OwnerSyncControl() {
  const [account, setAccount] = useState('')
  const [purpose, setPurpose] = useState('lost_device')
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sequence = useRef(0)
  const validAccount = UUID_PATTERN.test(account.trim())

  const updateAccount = event => {
    sequence.current++
    setAccount(event.target.value)
    setStatus(null)
    setError('')
  }

  const updatePurpose = event => {
    sequence.current++
    setPurpose(event.target.value)
    setStatus(null)
    setError('')
  }

  const run = async action => {
    if (!validAccount || busy || (action !== 'inspect' && !status)) return
    const target = account.trim().toLowerCase()
    const selectedPurpose = purpose
    const revision = action === 'inspect' ? null : status.revision
    const label = action === 'pause' ? 'pause cloud sync and invalidate existing grants' : action === 'resume' ? 'resume cloud sync and require fresh authentication' : 'inspect cloud sync'
    if (!window.confirm(`Confirm ${label} for account ${target} for ${selectedPurpose.replaceAll('_', ' ')}? Scope is limited to cloud sync.`)) return
    const current = ++sequence.current
    setBusy(true)
    setError('')
    setStatus(null)
    try {
      const { data, error: rpcError } = await supabase.rpc('owner_vault_sync_control', {
        p_account: target,
        p_action: action,
        p_purpose: selectedPurpose,
        p_revision: revision,
      })
      if (current !== sequence.current) return
      if (rpcError || typeof data?.paused !== 'boolean' || !Number.isSafeInteger(data?.revision) || data.revision < 0) throw new Error()
      setStatus({ paused: data.paused, revision: data.revision })
    } catch {
      if (current === sequence.current) setError('The cloud sync control request failed. Inspect the account state before trying again.')
    } finally {
      if (current === sequence.current) setBusy(false)
    }
  }

  return <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" aria-label="Owner cloud sync control">
    <div><h2 className="text-lg font-semibold">Cloud sync control</h2><p className="text-sm text-slate-600 dark:text-slate-300">Inspect or pause cloud sync for a specific account. This control affects cloud sync only.</p></div>
    <label className="block space-y-1 text-sm"><span>Account UUID</span><input value={account} onChange={updateAccount} disabled={busy} autoComplete="off" spellCheck="false" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" className="w-full rounded border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-600" /></label>
    <label className="block space-y-1 text-sm"><span>Purpose</span><select value={purpose} onChange={updatePurpose} disabled={busy} className="w-full rounded border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-600">{PURPOSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <div className="flex flex-wrap gap-2"><button type="button" disabled={!validAccount || busy} onClick={() => run('inspect')} className="rounded border px-3 py-2 disabled:opacity-50">Inspect</button>{status && <><button type="button" disabled={busy || status.paused} onClick={() => run('pause')} className="rounded border px-3 py-2 disabled:opacity-50">Pause sync</button><button type="button" disabled={busy || !status.paused} onClick={() => run('resume')} className="rounded border px-3 py-2 disabled:opacity-50">Resume sync</button></>}</div>
    {busy && <p role="status" className="text-sm">Working…</p>}
    {status && <p role="status" className="text-sm">Cloud sync is {status.paused ? 'paused' : 'active'} (revision {status.revision}).</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </section>
}
