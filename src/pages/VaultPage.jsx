import { useEffect, useRef, useState } from 'react'
import { Fingerprint, KeyRound, ShieldCheck } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { keys, hasPendingNotes } from '../hooks/useNotes'
import { moveInto, moveOut } from '../lib/vaultNoteMoves'
import { supabase } from '../lib/supabase'
import { authorizeBrowser } from '../lib/vaultEnrollment'
import { syncGrantedVault } from '../lib/vaultGrant'
import VaultRecovery from '../components/VaultRecovery'
import VaultLockForm from '../components/VaultLockForm'
import { openShared, requestLock } from '../lib/vaultShared'
import VaultSyncControls from '../components/VaultSyncControls'
import VaultCollections from '../components/VaultCollections'
import {
  readPacket, backupPacket, unlockPassword, resetPassword, enablePasskey, unlockPasskey, editDocument,
  device, newer, expired, decryptDocument,
} from '../lib/vaultPortable'

const field = 'w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent p-3'
const primary = 'rounded-xl bg-indigo-600 text-white font-semibold py-3 px-4 disabled:opacity-50'
const link = 'text-sm font-semibold text-indigo-600 dark:text-indigo-300 disabled:opacity-50'

// AppShell keeps this mounted across routes. A new account gets a new component.
export default function VaultPage({account,visible}) {
  const location = useLocation()
  const navigate = useNavigate()
  const queryCache = useQueryClient()
  const requested = visible && location.state?.moveNote
  const [saved,setSaved] = useState(undefined)
  const [opened,setOpened] = useState(null)
  const [incoming,setIncoming] = useState(null)
  const [mode,setMode] = useState('unlock')
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const [epoch,setEpoch] = useState(0)
  const file = useRef(null)
  const current = useRef(null)

  useEffect(()=>{
    let start = null, timer
    const invalidate = () => {
      current.current?.abort()
      current.current = null
      setOpened(null)
      setIncoming(null)
      setEpoch(e=>e+1)
      setMode('unlock')
      setBusy(false)
      setMessage('')
    }
    const visibility = () => {
      if (document.hidden) {
        start ??= Date.now()
        clearTimeout(timer)
        timer = setTimeout(()=>{ if (expired(start,Date.now())) invalidate() },600001)
      } else {
        clearTimeout(timer)
        if (expired(start,Date.now())) invalidate()
        start = null
      }
    }
    const changed = () => { invalidate(); setSaved(undefined) }
    window.addEventListener('pagehide',changed)
    document.addEventListener('visibilitychange',visibility)
    return ()=>{
      current.current?.abort()
      clearTimeout(timer)
      window.removeEventListener('pagehide',changed)
      document.removeEventListener('visibilitychange',visibility)
    }
  },[])

  useEffect(()=>{
    if (!visible || saved !== undefined) return
    let active = true
    device(account).then(row=>{ if(active) setSaved(row) })
      .catch(()=>{ if(active) setMessage('Browser storage is unavailable. Allow site data and reload.') })
    return ()=>{active=false}
  },[account,visible,saved])

  async function run(operation, failure) {
    if (current.current) return false
    const controller = new AbortController()
    current.current = controller
    const live = ()=>!controller.signal.aborted && current.current === controller
    setMessage('')
    setBusy(true)
    try {
      const persist = async (packet,binding)=>{
        const row = await device(account,{packet,binding,expected:saved?.stamp,live})
        if(live()) setSaved(row)
      }
      await operation(live,controller.signal,persist)
      return live()
    } catch {
      if(live()) setMessage(failure || 'Couldn’t complete that action. Check the file, unlock method and browser storage. Reload if another tab made changes.')
      return false
    } finally {
      if(live()) {current.current=null; setBusy(false)}
    }
  }

  const managed=saved?.packet.version===2
  function submitShared(values) {
    run(async live=>{
      try {
        const result=await openShared(supabase,account,saved,mode==='shared'?'unlock':mode,values,live)
        if(!live()) return
        setSaved(result.row)
        setOpened(result.opened)
        setMode('unlock')
        setMessage(mode==='recover'?'Vault recovered. Use your new lock on every device.':mode==='change'?'Vault lock changed on all devices.':'')
      } catch(error) {
        if(!live()) return
        setMessage(Number.isInteger(error.retryAfter)
          ? error.retryAfter ? 'Try again in '+error.retryAfter+' seconds.' : 'Incorrect PIN or password.'
          : mode==='recover'?'Recovery couldn’t be confirmed. Try unlocking with your new PIN or password, then check request status.'
          : 'Couldn’t open the shared Vault. Check your connection and sign-in. For an existing Vault choose Unlock.')
      }
    })
  }

  function loadFile(event) {
    const selected = event.target.files[0]
    event.target.value = ''
    if(!selected) return
    run(async live=>{
      const packet = readPacket(JSON.parse(await selected.text()),account)
      if(!live()) return
      if(saved && saved.packet.vault !== packet.vault) {
        setMessage('This file belongs to another Vault. Nothing was changed.')
        return
      }
      setIncoming(packet)
      setMode('unlock')
    })
  }

  function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = form.get('password')
    const recovery = form.get('recovery')
    if(mode==='reset' && form.get('repeat')!==password) return setMessage('The passwords don’t match.')
    event.currentTarget.reset()
    run(async (live,signal,persist)=>{
      const packet = incoming ?? saved.packet
      if(mode==='passkey') {
        const binding = await enablePasskey(packet,password,live,signal)
        await persist(packet,binding)
        if(live()) { setMode('unlock'); setMessage('Passkey enabled for this browser.') }
        return
      }
      const unlocked = mode==='reset' ? await resetPassword(packet,recovery,password) : await unlockPassword(packet,password)
      if(!live()) return
      if(incoming && saved) {
        const prior = await decryptDocument(saved.packet,unlocked.key)
        if(prior.revision !== unlocked.doc.revision && !newer(prior,unlocked.doc)) {
          if(live()) setMessage('Older or conflicting file. Your browser copy is unchanged. Export it before reconciling changes.')
          return
        }
      }
      if (incoming && managed) {
        await persist({...saved.packet,ciphertext:incoming.ciphertext},saved.binding)
        if(live()) {
          setOpened({...opened,key:unlocked.key,doc:unlocked.doc})
          setMode('unlock')
          setIncoming(null)
        }
        return
      }
      if(incoming || mode==='reset') await persist(unlocked.packet ?? packet,mode==='reset'?undefined:saved?.binding)
      if(live()) {
        setOpened({key:unlocked.key,doc:unlocked.doc})
        setMode('unlock')
        setIncoming(null)
      }
    })
  }

  function save(next) {
    return run(async (live,signal,persist)=>{
      const {packet,doc} = await editDocument(saved.packet,opened.key,next)
      await persist(packet,saved.binding)
      if(live()) setOpened({...opened,doc})
    })
  }
  function transferNote(item, folder='') {
    if(hasPendingNotes(account)) return setMessage('Finish saving your notes before moving.')
    if(item && !window.confirm('Move this note to regular Notes? It will become searchable and sync outside Vault. Older exports and other Vault copies will not change.')) return
    const id = item?.id.toLowerCase() ?? requested
    run(async (live,signal,persist)=>{
      const commit = async next=>{
        const {packet,doc} = await editDocument(saved.packet,opened.key,next)
        await persist(packet,saved.binding)
        if(!live()) throw new Error('Locked')
        setOpened({...opened,doc})
        const verified = await device(account)
        if(verified?.packet.ciphertext!==packet.ciphertext) throw new Error('Vault changed')
        await decryptDocument(verified.packet,opened.key)
      }
      const args = {client:supabase,account,doc:opened.doc,commit,live:()=>live()&&!hasPendingNotes(account)}
      try {
        if(item) await moveOut({...args,item})
        else await moveInto({...args,id,folder})
      } finally {
        await queryCache.cancelQueries({queryKey:keys.list(account)})
        queryCache.removeQueries({queryKey:keys.note(id)})
        queryCache.removeQueries({queryKey:keys.list(account),type:'inactive'})
        await queryCache.invalidateQueries({queryKey:keys.list(account)})
      }
      if(live()) {
        setMessage(item?'Moved to Notes.':'Moved to Vault.')
        if(!item) navigate('/vault',{replace:true,state:null})
      }
    },'Move not confirmed. Check both places before retrying. A second copy may exist.')
  }

  async function syncNow(authorization) {
    let result
    await run(async live=>{
      try {
        const scope = {account,vault:saved.packet.vault,key:opened.key,isCurrent:live}
        if (managed && opened.refresh) {
          await requestLock(supabase,account,{action:'refresh',refresh:opened.refresh},live)
        } else if (!managed && authorization) await authorizeBrowser(supabase,scope,false)
        const synced = await syncGrantedVault(supabase,scope)
        if (!live()) return
        setSaved(synced.row)
        setOpened({...opened,doc:synced.doc})
        result = synced.conflict
          ? {stamp:synced.row.stamp,paused:true,message:'Conflicting changes. Export this copy before resolving.'}
          : {stamp:synced.row.stamp,success:true,paused:false,message:'Vault changes synced'}
      } catch (error) {
        if (!live()) return
        // The encrypted batch may have committed before the network failed.
        // Refresh the stamp and document together so subsequent edits are safe.
        try {
          const row = await device(account)
          if (row?.packet.vault !== saved.packet.vault) throw error
          const doc = await decryptDocument(row.packet,opened.key)
          if (!live()) return
          setSaved(row)
          setOpened({...opened,doc})
          const denied = !!authorization || error?.code === '42501'
          result = {stamp:row.stamp,paused:denied,message:denied
            ? (authorization ? 'Approval failed. Sign in again, check enrollment and retry.' : 'Sync paused. Unlock again with your Vault PIN or password.')
            : 'Saved locally. Sync unavailable. Try again when connected.'}
        } catch {
          if (!live()) return
          setOpened(null)
          setSaved(undefined)
          setMessage('Unlock again to reload your local Vault.')
        }
      }
    })
    return result
  }

  function managedOption(event) {
    event.preventDefault()
    const data=new FormData(event.currentTarget)
    const password=data.get('backup')
    if (mode==='backup' && password!==data.get('repeat')) return setMessage('Backup passwords must match.')
    event.currentTarget.reset()
    run(async (live,signal,persist)=>{
      const result=await requestLock(supabase,account,{action:'unlock',secret:data.get('secret')},live)
      if (!live() || result.vault!==saved.packet.vault) return
      const raw=Uint8Array.from(atob(result.key),c=>c.charCodeAt(0))
      try {
        if(mode==='backup') {
          const packet=await backupPacket(saved.packet,raw,password)
          if(live()) download(packet)
        } else {
          const binding=await enablePasskey(saved.packet,null,live,signal,undefined,raw)
          await persist(saved.packet,binding)
        }
        if(live()) {
          setOpened({...opened,refresh:result.refresh})
          setMode('unlock')
        }
      } finally { raw.fill(0) }
    },'Couldn’t verify the lock or complete that action. Check your connection and try again.')
  }

  function download(packet=saved.packet) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(packet)],{type:'application/json'}))
    a.download = 'TrackU-Vault.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  const pick = ()=>file.current?.click()
  const collections = opened && !incoming && mode==='unlock'
  return <div hidden={!visible} className="min-h-0 flex-1 overflow-auto text-gray-900 dark:text-gray-100">
    <input type="file" hidden accept=".json,application/json" ref={file} onChange={loadFile}/>
    {message && <p role="status" className="m-4 rounded-xl bg-gray-100 p-3 text-sm dark:bg-gray-800">{message}</p>}
    {saved === undefined ? <p className="p-6">Checking this browser…</p> : collections && requested ?
      <form className="mx-auto my-12 max-w-md space-y-5 px-6" onSubmit={e=>{
        e.preventDefault()
        transferNote(null,new FormData(e.currentTarget).get('folder'))
      }}>
        <h1 className="text-2xl font-bold">Move to Vault?</h1>
        <p>{queryCache.getQueryData(keys.list(account))?.find(n=>n.id===requested)?.title || 'Selected note'}</p>
        <p>The readable note leaves synced Notes without going to Trash. Its encrypted copy will be in this browser. Export it before clearing browser data. Other devices may keep readable copies until they sync.</p>
        <p className="text-sm">Existing backups, exports and linked files won’t change.</p>
        <select className={field} name="folder" aria-label="Vault collection">
          <option value="">Unfiled</option>
          {opened.doc.folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <button className={primary} disabled={busy}>Move to Vault</button>
        <button className={link+' ml-4'} type="button" disabled={busy} onClick={()=>navigate('/notes',{replace:true})}>Cancel</button>
      </form>
    : collections ? <>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-5 pt-5 text-sm text-gray-500">
        <button className={link} disabled={busy} onClick={()=>setMode(managed?'change':'migrate')}>
          {managed?'Change PIN or password':'Use one lock on iPhone and web'}
        </button>
        {managed && <button className={link} disabled={busy} onClick={()=>{setOpened(null);setMode('unlock')}}>Unlock again</button>}
        {!managed && saved.signer && <button className={link} disabled={busy} onClick={()=>syncNow('renew')}>Verify old device for migration</button>}
        {!saved.binding && <button className={link} disabled={busy} onClick={()=>setMode('passkey')}>Enable optional passkey</button>}
      </div>
      <VaultCollections syncControls={editing=><VaultSyncControls key={saved.packet.vault}
        account={account} vault={saved.packet.vault} stamp={saved.stamp} managed={managed}
        visible={visible} ready={visible && !editing} busy={busy} sync={syncNow}/>} onMoveOut={transferNote} doc={opened.doc} save={save} busy={busy} onImport={pick} onExport={()=>managed?setMode('backup'):download()}/>
    </> : <section className="mx-auto my-12 max-w-md space-y-5 px-6">
      <div className="inline-flex rounded-2xl bg-indigo-100 p-4 text-indigo-700"><ShieldCheck size={32}/></div>
      <h1 className="text-3xl font-bold tracking-tight">{incoming?'Import Vault':mode==='reset'?'Recover access':mode==='passkey'?'Enable passkey':'Vault'}</h1>
      {!incoming && mode==='recover' ? <VaultRecovery busy={busy} run={run} reset={submitShared} back={()=>setMode('unlock')}/>
        : managed && !incoming && (mode==='backup' || mode==='passkey') ? <form onSubmit={managedOption} className="space-y-3">
        <input className={field} type="password" name="secret" autoComplete="current-password" placeholder="Current Vault PIN or password" required/>
        {mode==='backup' && <>
          <p>Protect this export with a separate backup password. Your shared lock stays unchanged.</p>
          <input className={field} type="password" name="backup" autoComplete="new-password" minLength={15} placeholder="Backup password · 15+ characters" required/>
          <input className={field} type="password" name="repeat" autoComplete="new-password" placeholder="Repeat backup password" required/>
        </>}
        <button disabled={busy} className={primary}>{mode==='backup'?'Export encrypted backup':'Enable passkey'}</button>
        <button disabled={busy} className={link+' ml-4'} type="button" onClick={()=>setMode('unlock')}>Cancel</button>
      </form> : !incoming && (managed || !saved || ['create','change','migrate','shared'].includes(mode)) ? <>
        <VaultLockForm key={mode+epoch} mode={mode==='shared'?'unlock':mode} busy={busy} onSubmit={submitShared}
          onCancel={mode==='unlock'?null:()=>setMode('unlock')}/>
        {mode==='unlock' && <button disabled={busy} className={link} onClick={()=>setMode('recover')}>Forgot PIN or password?</button>}
        {!saved && mode==='unlock' && <div className="flex flex-wrap justify-between gap-3">
          <button className={link} disabled={busy} onClick={()=>setMode('create')}>Create Vault</button>
          <button className={link} disabled={busy} onClick={pick}>Restore an encrypted backup</button>
        </div>}
        {saved?.binding && mode==='unlock' && <button className={link} disabled={busy}
          onClick={()=>run(async (live,signal)=>{
            const data=await unlockPasskey(saved.packet,saved.binding,live,signal)
            if(live()) setOpened(data)
          })}>Unlock this browser with passkey</button>}
      </> : <>
        {!incoming && mode==='unlock' && <button className={link} disabled={busy} onClick={()=>setMode('shared')}>Use shared PIN or password</button>}
        {incoming && <p>Use the password for this export. Only a matching or newer version of your Vault can be imported.</p>}
        {mode==='reset' && <p>Use your saved recovery key once to set a new browser password. This won’t change your iPhone password or previous exports.</p>}
        {mode==='passkey' && <p>Confirm your Vault password, then follow your device prompts. Unsupported passkeys won’t affect password access.</p>}
        <form key={epoch+mode+!!incoming} className="space-y-3" onSubmit={submit}>
          {mode==='reset' && <input className={field} required type="password" autoComplete="off" name="recovery" placeholder="Recovery key"/>}
          <input className={field} name="password" type="password" required minLength={mode==='reset'?15:1}
            autoComplete={mode==='reset'?'new-password':'current-password'} placeholder={mode==='reset'?'New password · 15+ characters':'Vault password'}/>
          {mode==='reset' && <input className={field} required type="password" autoComplete="new-password" name="repeat" placeholder="Repeat password"/>}
          <button disabled={busy} className={primary+' w-full'}><KeyRound className="mr-2 inline" size={17}/>
            {mode==='reset'?'Reset browser password':mode==='passkey'?'Create passkey':incoming?'Import and unlock':'Unlock with password'}</button>
        </form>
        {!incoming && saved?.binding && mode==='unlock' && <button className={link} disabled={busy}
          onClick={()=>run(async (live,signal)=>{
            const data=await unlockPasskey(saved.packet,saved.binding,live,signal)
            if(live()) setOpened(data)
          })}><Fingerprint size={18} className="mr-2 inline"/>Unlock with passkey</button>}
        <div className="flex flex-wrap justify-between gap-4">
          {!managed && mode==='unlock' && (incoming ?? saved?.packet)?.recovery && <button className={link} disabled={busy} onClick={()=>setMode('reset')}>Forgot Vault password?</button>}
          {incoming || mode!=='unlock' ? <button className={link} disabled={busy} onClick={()=>{setMode('unlock');setIncoming(null);setMessage('')}}>Cancel</button>
            : <button className={link} disabled={busy} onClick={pick}>Import newer file</button>}
        </div>
      </>}
    </section>}
  </div>
}
