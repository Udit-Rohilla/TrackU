import { useState } from 'react'
import { supabase } from '../lib/supabase'
import VaultLockForm from './VaultLockForm'

const actionClass='text-sm font-semibold text-indigo-600 dark:text-indigo-300 disabled:opacity-50'

export default function VaultRecovery({busy,run,reset,back}) {
  const [ticket,setTicket]=useState(null)
  const [row,setRow]=useState(undefined)
  const active=row?.status==='pending'||row?.status==='approved'
  const here=active && ticket?.request===row.request_id
  function update(action) {
    run(async live=>{
      if(action==='start') {
        const bytes=crypto.getRandomValues(new Uint8Array(32))
        const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
        const p_proof=Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('')
        if(!live()) return
        const {data,error}=await supabase.rpc('request_vault_recovery',{p_proof})
        if(error||!data) throw new Error()
        if(!live()) return
        setTicket({request:data,proof:btoa(String.fromCharCode(...bytes))})
        setRow({request_id:data,status:'pending'})
      } else if(action==='cancel') {
        const {error}=await supabase.rpc('cancel_vault_recovery',{p_request:row.request_id})
        if(error) throw new Error()
        if(!live()) return
        setTicket(null)
      }
      const {data,error}=await supabase.rpc('my_vault_recovery')
      if(error||!Array.isArray(data)) throw new Error()
      if(live()) setRow(data[0]??null)
    },'Couldn’t update recovery. Check your connection and sign-in. Only previously enrolled Vaults can be restored.')
  }
  return <section className="space-y-4">
    <h2 className="text-lg font-semibold">Forgot your PIN or password?</h2>
    <p>Ask the owner to verify your identity. They can approve a reset without seeing your Vault. Never share your PIN or recovery key.</p>
    {row && <p role="status">Last request · {row.status}{active && row.expires_at && ' · Expires '+new Date(row.expires_at).toLocaleString()}</p>}
    {active && <p className="break-all text-sm">Request ID · {row.request_id}</p>}
    {here && <p>Keep this page open. Leaving recovery clears your one-time proof. Check status after the owner reviews your request.</p>}
    {active && !here && <p>Continue in the original session, or cancel this request and start again.</p>}
    {here && row.status==='approved' && <VaultLockForm mode="recover" busy={busy} onSubmit={values=>reset({...values,...ticket})}/>}
    <div className="flex flex-wrap gap-4">
      {row!==undefined && !active && <button className={actionClass} disabled={busy} onClick={()=>update('start')}>Request owner review</button>}
      <button className={actionClass} disabled={busy} onClick={()=>update('check')}>{row===undefined?'Check existing requests':'Refresh status'}</button>
      {active && <button className={actionClass} disabled={busy} onClick={()=>update('cancel')}>Cancel request</button>}
      <button className={actionClass} disabled={busy} onClick={()=>{if(!here||window.confirm('Leave recovery? You’ll need to cancel this request and start again.')) back()}}>Back to unlock</button>
    </div>
  </section>
}
