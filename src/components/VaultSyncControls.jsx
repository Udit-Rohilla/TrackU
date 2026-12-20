import { useEffect, useEffectEvent, useRef, useState } from 'react'

const action = 'font-semibold text-indigo-600 dark:text-indigo-300 disabled:opacity-50'

export default function VaultSyncControls({account,vault,stamp,visible,ready,busy,sync,managed}) {
  const preference = 'tracku.vault.sync.v1.' + account + '.' + vault
  const [enabled,setEnabled] = useState(()=>{
    try { return localStorage.getItem(preference) === 'on' || (managed && localStorage.getItem(preference) !== 'off') } catch { return managed }
  })
  const [status,setStatus] = useState('')
  const [paused,setPaused] = useState(false)
  const [wake,setWake] = useState(0)
  const last = useRef(null)

  async function start(authorization) {
    if (!ready || busy) return
    last.current = {stamp,wake}
    setStatus('Checking sync access…')
    const result = await sync(authorization)
    if (!result) return
    last.current = {stamp:result.stamp ?? stamp,wake}
    setStatus(result.message)
    setPaused(result.paused)
    if (result.success && !enabled) {
      try {
        localStorage.setItem(preference,'on')
        setEnabled(true)
      } catch { setStatus('Synced once. This browser couldn’t save your preference.') }
    }
  }

  useEffect(()=>{
    if (!visible) last.current = null
  },[visible])

  const auto = useEffectEvent(()=>{
    if (document.hidden || !ready || busy || paused || !enabled) return
    if (last.current?.stamp === stamp && last.current?.wake === wake) return
    start()
  })
  useEffect(()=>{
    if (!enabled) return
    const resume = ()=>{ if (!document.hidden) setWake(n=>n+1) }
    document.addEventListener('visibilitychange',resume)
    window.addEventListener('online',resume)
    return ()=>{
      document.removeEventListener('visibilitychange',resume)
      window.removeEventListener('online',resume)
    }
  },[enabled])
  useEffect(()=>{
    if (!enabled || !ready || paused || busy) return
    const timer = setTimeout(()=>auto(),350)
    return ()=>clearTimeout(timer)
  },[enabled,ready,paused,busy,wake,stamp])

  function disable() {
    try { localStorage.setItem(preference,'off') }
    catch { setStatus('Couldn’t update this browser’s sync preference.'); return }
    setEnabled(false)
    setPaused(false)
    setStatus('Sync off. Existing cloud copies are unchanged.')
  }
  return <div className="flex flex-wrap items-center gap-3">
    <span role="status">{status || (enabled?'Automatic sync on':'Saved in this browser')}</span>
    <button className={action} disabled={busy || !ready} onClick={()=>{
      if (enabled || window.confirm('Sync encrypted items and folders on this browser after unlock, edits and reopening? Unlock with your shared PIN or password to sync. Keep a separate backup.')) start()
    }}>{enabled?'Sync now':'Enable automatic sync'}</button>
    {enabled && <button disabled={busy} className={action} onClick={disable}>Turn off</button>}
  </div>
}
