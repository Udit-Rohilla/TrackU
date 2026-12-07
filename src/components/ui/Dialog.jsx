// App-wide confirm / prompt dialogs. Call them via useDialog() (dialogContext.js).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import { spring, backdrop } from '../../lib/motion'
import { DialogContext } from './dialogContext'

// In-app replacement for window.confirm / window.prompt: same look as the rest of
// the app, springs in, Esc / backdrop cancel, Enter confirms. Bottom sheet on phones.
export function DialogProvider({ children }) {
  const [req, setReq] = useState(null)   // { kind, title, message, value, placeholder, confirmLabel, danger, resolve }
  const open = useCallback((kind, opts) => new Promise(resolve => setReq({ kind, ...opts, resolve })), [])
  const api = useMemo(() => ({
    confirm: opts => open('confirm', opts),
    prompt: opts => open('prompt', opts),
  }), [open])
  const finish = v => { req?.resolve(v); setReq(null) }

  return (
    <DialogContext.Provider value={api}>
      {children}
      <AnimatePresence>{req && <DialogView key="dialog" req={req} finish={finish} />}</AnimatePresence>
    </DialogContext.Provider>
  )
}

// Renders one request; finish(value) resolves the caller's promise.
function DialogView({ req, finish }) {
  const [value, setValue] = useState(req.value ?? '')
  const inputRef = useRef(null)
  const okRef = useRef(null)
  const cancel = () => finish(req.kind === 'prompt' ? null : false)
  const ok = () => finish(req.kind === 'prompt' ? value : true)

  useEffect(() => {
    requestAnimationFrame(() => (req.kind === 'prompt' ? inputRef.current?.select() : okRef.current?.focus()))
    const k = e => { if (e.key === 'Escape') { e.preventDefault(); cancel() } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fixed inset-0 z-[120] flex items-end md:items-center justify-center">
      <m.div className="absolute inset-0 bg-black/20 dark:bg-black/50 backdrop-blur-[6px]" {...backdrop} onClick={cancel} />
      <m.form
        role="alertdialog" aria-modal="true" aria-label={req.title}
        onSubmit={e => { e.preventDefault(); ok() }}
        initial={{ opacity: 0, y: 32, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: spring.sheet }}
        exit={{ opacity: 0, y: 24, scale: 0.98, transition: { duration: 0.14 } }}
        className="relative w-full md:max-w-sm rounded-t-2xl md:rounded-2xl bg-white dark:bg-gray-900 border border-gray-200/70 dark:border-white/10 shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      >
        <p className="text-title text-gray-900 dark:text-white">{req.title}</p>
        {req.message && <p className="mt-1.5 text-body text-gray-500 dark:text-gray-400">{req.message}</p>}
        {req.kind === 'prompt' && (
          <input ref={inputRef} value={value} onChange={e => setValue(e.target.value)} placeholder={req.placeholder}
            inputMode={req.inputMode} autoCapitalize="off" autoCorrect="off"
            className="mt-3 w-full h-10 px-3 rounded-xl bg-gray-900/[0.04] dark:bg-white/5 text-[16px] md:text-body text-gray-900 dark:text-white outline-none focus:ring-2 focus:ring-accent-500/40" />
        )}
        <div className="mt-5 flex gap-2 md:justify-end">
          <button type="button" onClick={cancel} className="btn-secondary flex-1 md:flex-none">Cancel</button>
          <button ref={okRef} type="submit"
            className={req.danger
              ? 'flex-1 md:flex-none px-4 py-2 rounded-xl text-sm font-medium bg-red-600 hover:bg-red-700 text-white transition-colors'
              : 'btn-primary flex-1 md:flex-none'}>
            {req.confirmLabel || 'OK'}
          </button>
        </div>
      </m.form>
    </div>
  )
}
