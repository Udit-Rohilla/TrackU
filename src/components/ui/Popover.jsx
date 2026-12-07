// Small animated dropdown panel (menus, pickers).

import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import { popover } from '../../lib/motion'

// Dropdown menu that springs open from its corner and fades out on close.
// Clicking outside closes it. `origin` is the corner it grows from.
export default function Popover({ open, onClose, className, origin = 'top right', children }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <div key="scrim" className="fixed inset-0 z-40" onClick={onClose} />
          <m.div
            key="menu"
            className={className}
            style={{ transformOrigin: origin }}
            initial={popover.initial}
            animate={popover.animate}
            exit={popover.exit}
          >
            {children}
          </m.div>
        </>
      )}
    </AnimatePresence>
  )
}
