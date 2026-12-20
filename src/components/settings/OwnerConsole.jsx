import OwnerSyncControl from './OwnerSyncControl'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import OwnerRecovery from './OwnerRecovery'

const TIMEOUT_MS = 5 * 60 * 1000

export default function OwnerConsole({ account }) {
  const [authorized, setAuthorized] = useState(false)
  const [rows, setRows] = useState([])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const epoch = useRef(0)
  const accountId = account?.id

  useEffect(() => {
    const generation = ++epoch.current
    if (!accountId) return undefined
    const requestGeneration = generation
    const timer = window.setTimeout(() => clear(), TIMEOUT_MS)
    const clear = () => {
      epoch.current++
      setAuthorized(false); setRows([]); setLoaded(false); setReason('')
    }
    const onVisibility = () => { if (document.hidden) clear() }
    document.addEventListener('visibilitychange', onVisibility)
    supabase.rpc('check_my_admin_status').then(({ data, error: rpcError }) => {
      if (generation !== epoch.current) return
      if (rpcError) { setError('Owner access could not be verified.'); return }
      setAuthorized(data === true)
    }).catch(() => { if (generation === epoch.current) setError('Owner access could not be verified.') })
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); epoch.current = Math.max(epoch.current, requestGeneration + 1) }
  }, [accountId])

  const load = async () => {
    const generation = epoch.current
    setBusy(true); setError(''); setRows([]); setLoaded(false)
    try {
      const { data, error: rpcError } = await supabase.rpc('owner_vault_requests')
      if (generation !== epoch.current) return
      if (rpcError || !Array.isArray(data)) throw new Error()
      setRows(data); setLoaded(true)
    } catch { if (generation === epoch.current) setError('Requests could not be loaded.') }
    finally { if (generation === epoch.current) setBusy(false) }
  }

  const decide = async (row, decision) => {
    const shortId = String(row.request_id).slice(0, 8)
    const prompt = `Request ${shortId}: confirm ${decision === 'revoke' ? 'revoking all current Vault sync grants' : 'declining this request'}? This affects cloud sync only and does not wipe a local device or its content.`
    if (!window.confirm(prompt)) return
    const generation = epoch.current
    setBusy(true); setError('')
    try {
      const { error: rpcError } = await supabase.rpc('owner_vault_decide', { p_request: row.request_id, p_decision: decision })
      if (generation !== epoch.current) return
      if (rpcError) throw new Error()
      setReason('Request updated. Reload to see the latest requests.')
      setRows(current => current.filter(item => item.request_id !== row.request_id))
    } catch { if (generation === epoch.current) setError('The request could not be updated.') }
    finally { if (generation === epoch.current) setBusy(false) }
  }

  if (!authorized) return null
  return <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-4 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" aria-label="Owner Vault console">
    <OwnerSyncControl />
    <OwnerRecovery />
    <div><h2 className="text-lg font-semibold">Owner Vault requests</h2><p className="text-sm text-slate-600 dark:text-slate-300">Actions affect cloud Vault sync grants only. They do not wipe a local device or its content.</p></div>
    <button type="button" onClick={load} disabled={busy} className="rounded bg-slate-900 px-3 py-2 text-white disabled:opacity-50">{busy ? 'Working…' : 'Load requests'}</button>
    {reason && <p role="status" className="text-sm text-slate-700 dark:text-slate-200">{reason}</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {loaded && rows.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">No pending requests.</p>}
    {rows.map(row => <article key={row.request_id} className="rounded border border-slate-200 p-3 space-y-2 dark:border-slate-700">
      <p><strong>Request:</strong> {String(row.request_id).slice(0, 8)}</p>
      <p><strong>Purpose:</strong> {row.purpose === 'lost_device' ? 'Lost device' : row.purpose === 'security_review' ? 'Security review' : 'Unknown'}</p>
      <p><strong>Requested:</strong> {row.requested_at ? new Date(row.requested_at).toLocaleString() : 'Unknown'}</p>
      <p><strong>Active grants:</strong> {Number.isInteger(row.active_grants) ? row.active_grants : 'Unknown'}</p>
      <p><strong>Expires:</strong> {row.expires_at ? new Date(row.expires_at).toLocaleString() : 'Unknown'}</p>
      <p className="text-sm text-slate-600 dark:text-slate-300">Review this request and choose an action. Confirmation will name the cloud-only scope.</p>
      <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => decide(row, 'revoke')} className="rounded border px-3 py-1 disabled:opacity-50">Revoke cloud grant</button><button type="button" disabled={busy} onClick={() => decide(row, 'decline')} className="rounded border px-3 py-1 disabled:opacity-50">Decline request</button></div>
    </article>)}
  </section>
}
