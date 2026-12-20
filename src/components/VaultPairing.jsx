import { useState } from 'react'

export default function VaultPairing({busy,begin,finish,cancel,request}) {
  const [prefix,setPrefix] = useState('')
  const normalized = prefix.replace(/[^a-f0-9]/gi,'').slice(0,12)
  const valid = /^[a-f0-9]{12}$/i.test(normalized)
  const expiry = request?.expires ? new Date(request.expires * 1000).toLocaleString() : ''

  return <section className="max-w-md space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-700">
    <h2 className="text-lg font-semibold">Pair this browser with your iPhone</h2>
    {!request ? <>
      <p>On your registered iPhone, open Vault settings → Password, recovery & web access → Cloud sync → Pair a browser. Enter the iPhone code below.</p>
      <label className="block text-sm" htmlFor="vault-device-prefix">iPhone code</label>
      <input id="vault-device-prefix" className="w-full rounded border bg-transparent px-3 py-2 font-mono" value={normalized}
        maxLength={12} autoComplete="off" spellCheck="false" onChange={e=>setPrefix(e.target.value)} disabled={busy} />
      <button className="rounded bg-indigo-600 px-3 py-2 font-semibold text-white disabled:opacity-50" disabled={busy || !valid}
        onClick={()=>begin(normalized.trim().toLowerCase())}>Begin pairing</button>
    </> : <>
      <p>Enter this laptop code on your iPhone. Keep this page open.</p>
      <p className="rounded bg-slate-100 p-3 text-center font-mono text-2xl font-bold tracking-widest dark:bg-slate-800">{request.code}</p>
      <p>Only approve if both screens show the same fingerprint.</p>
      <p className="break-all rounded bg-slate-100 p-3 font-mono dark:bg-slate-800">{request.comparison}</p>
      {expiry && <p className="text-sm">Expires at {expiry}</p>}
      <form onSubmit={event=>{
        event.preventDefault()
        const password=new FormData(event.currentTarget).get('password')
        event.currentTarget.reset()
        finish(password)
      }}>
      <label className="block text-sm">After approval, enter your existing Vault password
        <input type="password" name="password" autoComplete="current-password" required disabled={busy}
          className="my-3 w-full rounded border bg-transparent p-3"/>
      </label>
      <div className="flex gap-3">
        <button className="rounded bg-indigo-600 px-3 py-2 font-semibold text-white disabled:opacity-50" disabled={busy} type="submit">Finish pairing</button>
        <button className="font-semibold text-slate-600 disabled:opacity-50 dark:text-slate-300" disabled={busy} type="button" onClick={()=>cancel()}>Cancel</button>
      </div>
      </form>
    </>}
  </section>
}
