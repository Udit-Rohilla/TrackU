// Generic phone bottom sheet built on hooks/useSheet (drag to dismiss).

import { useRef } from 'react'
import clsx from 'clsx'
import { useSheet } from '../../hooks/useSheet'

// A phone bottom sheet with spring open/close and drag-down-to-dismiss.
// `children` can be a function: children(close) — call close() to animate out.
export default function BottomSheet({ onClose, className, backdropClassName, style, scrollRef, children }) {
  const panelRef = useRef(null)
  const backdropRef = useRef(null)
  const { close } = useSheet({ panelRef, backdropRef, scrollRef, onClose })
  return (
    <>
      <div ref={backdropRef} className={clsx('fixed inset-0 z-40 bg-black/25 backdrop-blur-[6px]', backdropClassName)} onClick={() => close()} />
      <div
        ref={panelRef}
        className={clsx('fixed bottom-0 left-0 right-0 z-50 bg-white dark:bg-gray-900 rounded-t-[28px] shadow-2xl will-change-transform', className)}
        style={style}
      >
        <div className="flex justify-center pt-2.5 pb-1">
          <div className="w-9 h-1 rounded-full bg-gray-300 dark:bg-gray-600" />
        </div>
        {typeof children === 'function' ? children(close) : children}
      </div>
    </>
  )
}
