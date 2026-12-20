import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import OwnerConsole from './OwnerConsole'

const events = {
  recovery_requested:'Vault reset requested', recovery_reviewed:'Owner reviewed the reset request',
  recovery_declined:'Owner declined the reset', recovery_approved:'Owner approved the reset',
  recovery_expired:'Reset request expired', recovery_cancelled:'Reset request cancelled',
  recovery_redeemed:'Vault lock reset through owner-assisted recovery',
  inspect:'Owner checked cloud sync status', pause:'Owner paused cloud sync', resume:'Owner resumed cloud sync',
  requested:'You requested help', reviewed:'An owner viewed the request',
  decline:'An owner declined the request', revoke:'An owner revoked cloud sync grants',
  expired:'Request expired', cancel:'You cancelled the request',
}
const button = 'rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-sm disabled:opacity-50'

export default function VaultSupport({ account }) {
  const [rows,setRows] = useState(null)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const [purpose,setPurpose] = useState('lost_device')
  const pending = rows?.find(r=>r.pending)
  async function refresh(action) {
    if (busy) return
    if (action==='request' && !window.confirm('Allow a verified owner to review this reason and session count and revoke all your current cloud Vault sync grants? The request expires in 30 minutes.')) return
    setBusy(true)
    setMessage('')
    try {
      if (action) {
        const {error} = action==='request'
          ? await supabase.rpc('request_vault_revocation',{p_purpose:purpose})
          : await supabase.rpc('owner_vault_decide',{p_request:pending.request_id,p_decision:'cancel'})
        if (error) throw new Error()
      }
      const [{data,error},activity,recovery] = await Promise.all([
        supabase.rpc('my_vault_support_history'),supabase.rpc('my_vault_sync_activity'),supabase.rpc('my_vault_recovery_events'),
      ])
      if(recovery.error || !Array.isArray(recovery.data) || activity.error || !Array.isArray(activity.data)) throw new Error()
      if (error || !Array.isArray(data)) throw new Error()
      setRows([...data,...recovery.data,...activity.data.map(a=>({...a,event:a.action}))].sort((a,b)=>Date.parse(b.happened_at)-Date.parse(a.happened_at)))
    } catch {
      setRows(null)
      setMessage('Couldn’t confirm the current status. Check your connection and refresh. Requests require a registered cloud Vault.')
    } finally { setBusy(false) }
  }
  return <div className="mt-4 space-y-4 text-gray-900 dark:text-white">
    <section className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-white/10">
      <h3 className="font-semibold">Vault security requests</h3>
      <p className="text-sm text-gray-500">A verified owner can review your reason and cloud grant count and stop current Vault sync sessions. Owners can also check, pause or resume cloud sync by account ID. Reviews and decisions appear below. Local copies remain accessible on their devices. To reset a forgotten lock, choose Forgot PIN or password on the Vault screen. Revoking sessions alone won’t reset it.</p>
      <button className={button} disabled={busy} onClick={()=>refresh()}>{busy?'Checking…':rows?'Refresh history':'View requests and history'}</button>
      {message && <p role="alert">{message}</p>}
      {rows && <>
        {pending ? <div className="flex flex-wrap items-center gap-3">
          <span>Pending until {new Date(pending.expires_at).toLocaleTimeString()}</span>
          <button className={button} disabled={busy} onClick={()=>refresh('cancel')}>Cancel request</button>
        </div> : <div className="flex flex-wrap gap-2">
          <select aria-label="Reason for request" className={button+' bg-transparent'} value={purpose} onChange={e=>setPurpose(e.target.value)}>
            <option value="lost_device">Lost device</option>
            <option value="security_review">Security review</option>
          </select>
          <button className={button} disabled={busy} onClick={()=>refresh('request')}>Request cloud session revocation</button>
        </div>}
        {!rows.length && <p className="text-sm">No activity yet.</p>}
        <ol className="max-h-64 overflow-auto divide-y dark:divide-gray-800">{rows.map((row,i)=>
          <li className="py-2 text-sm" key={(row.request_id ?? row.happened_at)+i}>
            {events[row.event]}{row.event==='revoke' && ' ('+row.affected+')'}
            <div className="text-xs text-gray-500">{new Date(row.happened_at).toLocaleString()} · {row.request_id?.slice(0,8) ?? row.purpose.replaceAll('_',' ')}</div>
          </li>)}</ol>
      </>}
    </section>
    <OwnerConsole key={account.id} account={account}/>
  </div>
}
