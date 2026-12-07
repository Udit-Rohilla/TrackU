// Toast stack shown at the bottom of the screen. Call via useToast() (toastContext.js).

import { useCallback, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import clsx from 'clsx'
import { spring } from '../../lib/motion'

import { ToastContext } from './toastContext'

// Holds the toast queue and supplies toast(message, { tone, action }) to the app.
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const idRef = useRef(0)

  const dismiss = useCallback(id => setToasts(t => t.filter(x => x.id !== id)), [])

  const toast = useCallback((message, opts = {}) => {
    const id = ++idRef.current
    const item = { id, message, tone: opts.tone || 'default', action: opts.action }
    setToasts(t => [...t.slice(-2), item])            // at most 3 on screen
    setTimeout(() => dismiss(id), opts.duration ?? (opts.action ? 5000 : 3200))
    return id
  }, [dismiss])

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        className="fixed inset-x-0 z-[200] flex flex-col items-center gap-2 px-4 pointer-events-none
                   bottom-[calc(72px+env(safe-area-inset-bottom,0px))] md:bottom-6"
        aria-live="polite"
      >
        <AnimatePresence initial={false}>
          {toasts.map(t => (
            <m.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 24, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: spring.sheet }}
              exit={{ opacity: 0, y: 12, scale: 0.98, transition: { duration: 0.16 } }}
              drag="y"
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0.1, bottom: 0.8 }}
              onDragEnd={(_, info) => { if (info.offset.y > 30 || info.velocity.y > 300) dismiss(t.id) }}
              className={clsx(
                'pointer-events-auto flex items-center gap-3 max-w-sm w-max rounded-xl px-4 py-2.5 text-body shadow-lg',
                t.tone === 'error'
                  ? 'bg-red-600 text-white'
                  : 'bg-gray-900 text-white dark:bg-white dark:text-gray-900',
              )}
              role={t.tone === 'error' ? 'alert' : 'status'}
            >
              <span>{t.message}</span>
              {t.action && (
                <button
                  onClick={() => { t.action.onClick(); dismiss(t.id) }}
                  className="font-semibold text-accent-300 dark:text-accent-600 -my-1 py-1"
                >
                  {t.action.label}
                </button>
              )}
            </m.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  )
}
