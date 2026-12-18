import { useState } from 'react'
import { supabase } from '../../lib/supabase'

export default function OwnerRecovery() {
  const [rows, setRows] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [verified, setVerified] = useState({})
  const [evidence, setEvidence] = useState({})
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const load = async () => {
    setBusy(true); setError(''); setRows([]); setLoaded(false)
    try {
      const { data, error: rpcError } = await supabase.rpc('owner_vault_recovery_queue')
      if (rpcError || !Array.isArray(data)) throw new Error()
      setRows(data); setLoaded(true)
    } catch { setError('Recovery requests could not be loaded.') }
    finally { setBusy(false) }
  }

  const decide = async (row, approve) => {
    const caseId = evidence[row.request_id]?.trim() || ''
    if (approve && (!verified[row.request_id] || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(caseId))) return
    if (!window.confirm(`${approve ? 'Approve' : 'Decline'} recovery request ${String(row.request_id).slice(0, 8)}? ${approve ? "Only the requesting session can set a new lock." : "This stops the reset."}`)) return
    setBusy(true); setError(''); setMessage('')
    try {
      const { error: rpcError } = await supabase.rpc('owner_decide_vault_recovery', { p_request: row.request_id, p_approve: approve, p_evidence: approve ? caseId : null })
      if (rpcError) throw new Error()
      setRows(current => current.filter(item => item.request_id !== row.request_id))
      setMessage('Recovery request updated.')
    } catch { setError('The recovery request could not be updated.') }
    finally { setBusy(false) }
  }

  return <section className="space-y-3 rounded border border-amber-300 p-4 dark:border-amber-700" aria-label="Owner Vault recovery review">
    <div><h2 className="font-semibold">Vault recovery requests</h2><p className="text-sm">Approval lets the requester set a new Vault lock. Only the requesting session can finish recovery. Verify identity independently and record the external case UUID. Never enter or request secrets here.</p></div>
    <button type="button" onClick={load} disabled={busy} className="rounded border px-3 py-2 disabled:opacity-50">{busy ? 'Working…' : 'Load recovery queue'}</button>
    {message && <p role="status">{message}</p>}{error && <p role="alert" className="text-red-700">{error}</p>}
    {loaded && rows.length === 0 && <p className="text-sm">No pending recovery requests.</p>}
    {rows.map(row => <article key={row.request_id} className="space-y-2 rounded border p-3">
      <p><strong>Request:</strong> {row.request_id}</p><p><strong>Account:</strong> {row.account_id}</p><p><strong>Expires:</strong> {row.expires_at ? new Date(row.expires_at).toLocaleString() : 'Unknown'}</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={!!verified[row.request_id]} onChange={e => setVerified(v => ({ ...v, [row.request_id]: e.target.checked }))}/> I independently verified this requester’s identity</label>
      <label className="block text-sm">External case UUID<input className="mt-1 block w-full rounded border bg-transparent px-2 py-1" value={evidence[row.request_id] || ''} onChange={e => setEvidence(v => ({ ...v, [row.request_id]: e.target.value }))} /></label>
      <div className="flex gap-2"><button type="button" disabled={busy || !verified[row.request_id] || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(evidence[row.request_id] || '')} onClick={() => decide(row, true)} className="rounded border px-3 py-1 disabled:opacity-50">Approve</button><button type="button" disabled={busy} onClick={() => decide(row, false)} className="rounded border px-3 py-1 disabled:opacity-50">Decline</button></div>
    </article>)}
  </section>
}
