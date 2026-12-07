// Task card gestures: swipe right to complete/act, swipe left to reveal Delete,
// long-press (touch) or right-click opens a ContextMenu. Used by task lists on
// Board, Today and Recurring. Thresholds are the constants below.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, useMotionValue } from 'motion/react'
import * as m from 'motion/react-m'
import { animate } from 'motion'
import { spring, popover } from '../../lib/motion'
import { isReduced } from '../../lib/reduceMotion'

// iOS-style row gestures for a card (phones), plus the same menu on right-click:
//  • swipe right → primary action (e.g. Done). Follows the finger 1:1, rubber-bands
//    past the commit point, springs back.
//  • swipe left → reveals Delete; a long swipe deletes straight away.
//  • long-press (450 ms, the card shrinks a little while charging) → context menu.
//    `holdOnRelease` (Board): dnd-kit lifts the card after 250 ms, so the menu opens
//    when you let go without having moved — like iOS "hold, release" menus.
//  • axis lock after 8 px so vertical scrolling is untouched; a horizontal swipe
//    that starts at once beats dnd-kit's press-and-hold delay.
//  • Reduce Motion: no rubber-band springs, quick snaps.

// px of movement before we decide the gesture is a horizontal swipe or a scroll.
const LOCK = 8
// Long-press time before the context menu opens.
const HOLD_MS = 450
const COMMIT_R = 96      // swipe-right commit distance
const REVEAL = 84        // width of the Delete button
const reduced = () => isReduced()
const springTo = (mv, to, velocity = 0) => animate(mv, to, reduced()
  ? { duration: 0.12 }
  : { type: 'spring', visualDuration: 0.35, bounce: to === 0 ? 0.18 : 0.1, velocity })
const rubber = (d, limit) => {
  const a = Math.abs(d)
  if (a <= limit) return d
  return Math.sign(d) * (limit + (a - limit) * 0.3)
}

export default function SwipeCard({
  children, onSwipeRight, rightLabel = 'Done', onDelete, menu, holdOnRelease = false, className,
}) {
  const rootRef = useRef(null)
  const greenRef = useRef(null)
  const redRef = useRef(null)
  const iconRef = useRef(null)
  const delRef = useRef(null)
  const x = useMotionValue(0)
  const scale = useMotionValue(1)
  const [menuAt, setMenuAt] = useState(null)
  const [revealed, setRevealed] = useState(false)
  const cfg = useRef({})
  useLayoutEffect(() => { cfg.current = { onSwipeRight, onDelete, menu, holdOnRelease } })
  const suppressClick = useRef(false)

  // Paint the action layers behind the card from the live offset.
  useEffect(() => x.on('change', v => {
    if (greenRef.current) greenRef.current.style.opacity = v > 0 ? '1' : '0'
    if (redRef.current) redRef.current.style.opacity = v < 0 ? '1' : '0'
    if (delRef.current) delRef.current.style.opacity = v < 0 ? '1' : '0'   // see-through rows: hide the label at rest
    if (iconRef.current) iconRef.current.style.transform = `scale(${v >= COMMIT_R ? 1.15 : 0.8 + Math.min(v / COMMIT_R, 1) * 0.2})`
  }), [x])


  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    let sx = 0, sy = 0, st = 0, axis = null, base = 0, moved = 0
    let lastX = 0, lastT = 0, vel = 0
    let holdTimer = null, held = false, tracking = false
    const width = () => el.offsetWidth || 320

    const unhold = () => {
      clearTimeout(holdTimer); holdTimer = null
      animate(scale, 1, reduced() ? { duration: 0.1 } : spring.snappy)
    }
    const openMenu = (cx, cy) => {
      if (!cfg.current.menu) return
      held = true
      suppressClick.current = true
      unhold()
      setMenuAt({ x: cx, y: cy })
    }

    const onStart = e => {
      if (e.touches.length !== 1) { tracking = false; return }
      const t = e.touches[0]
      tracking = true
      sx = lastX = t.clientX; sy = t.clientY; st = lastT = performance.now()
      axis = null; moved = 0; vel = 0; held = false
      suppressClick.current = false
      base = x.get()
      x.stop()
      if (cfg.current.menu) {
        if (!reduced()) animate(scale, 0.96, { duration: HOLD_MS / 1000, ease: 'easeOut' })
        if (!cfg.current.holdOnRelease) holdTimer = setTimeout(() => openMenu(sx, sy), HOLD_MS)
      }
    }
    const onMove = e => {
      if (!tracking || held) return
      const t = e.touches[0]
      const dx = t.clientX - sx, dy = t.clientY - sy
      moved = Math.max(moved, Math.hypot(dx, dy))
      if (!axis) {
        if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return
        unhold()
        // Past dnd-kit's hold delay this is a board drag, not a swipe.
        const dragging = cfg.current.holdOnRelease && performance.now() - st > 230
        axis = !dragging && Math.abs(dx) > Math.abs(dy) && (cfg.current.onSwipeRight || cfg.current.onDelete) ? 'x' : 'y'
        if (axis === 'x') suppressClick.current = true
      }
      if (axis !== 'x') return
      e.preventDefault()
      const now = performance.now()
      if (now - lastT > 0) vel = vel * 0.2 + ((t.clientX - lastX) / (now - lastT)) * 1000 * 0.8
      lastX = t.clientX; lastT = now
      let v = base + dx
      if (!cfg.current.onSwipeRight) v = Math.min(v, 0)
      if (!cfg.current.onDelete) v = Math.max(v, 0)
      x.set(v > 0 ? rubber(v, COMMIT_R * 1.25) : rubber(v, width() * 0.6))
    }
    const onEnd = () => {
      if (!tracking) return
      tracking = false
      const wasHeld = held
      clearTimeout(holdTimer); holdTimer = null
      if (!wasHeld) unhold()
      if (!wasHeld && cfg.current.holdOnRelease && axis === null && moved < 10 && performance.now() - st >= HOLD_MS) {
        openMenu(sx, sy); return
      }
      if (axis !== 'x') return
      const v = x.get(), w = width()
      if (v > 0) {
        if (v >= COMMIT_R || (vel > 700 && v > 40)) cfg.current.onSwipeRight?.()
        springTo(x, 0, vel)
      } else if (v <= -w * 0.55 || (vel < -1400 && v < -REVEAL)) {
        animate(x, -w, { duration: 0.18, ease: 'easeIn' }).then(() => { cfg.current.onDelete?.(); x.set(0); setRevealed(false) })
      } else if (v < -REVEAL / 2 || vel < -500) {
        springTo(x, -REVEAL, vel); setRevealed(true)
      } else {
        springTo(x, 0, vel); setRevealed(false)
      }
    }
    const onCancel = () => { tracking = false; unhold(); if (axis === 'x') { springTo(x, 0); setRevealed(false) } }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onCancel)
    return () => {
      clearTimeout(holdTimer)
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
    }
  }, [x, scale])

  // A revealed Delete closes when you touch anywhere else.
  useEffect(() => {
    if (!revealed) return
    const close = e => {
      if (rootRef.current?.contains(e.target)) return
      springTo(x, 0); setRevealed(false)
    }
    document.addEventListener('touchstart', close, { passive: true })
    document.addEventListener('mousedown', close)
    return () => { document.removeEventListener('touchstart', close); document.removeEventListener('mousedown', close) }
  }, [revealed, x])

  return (
    <div
      ref={rootRef}
      className={'relative ' + (className || '')}
      style={{ touchAction: onSwipeRight || onDelete ? 'pan-y' : undefined, WebkitTouchCallout: 'none' }}
      onClickCapture={e => {
        // Clicks inside the menu (a portal) still bubble here through React — leave them alone.
        if (!rootRef.current?.contains(e.target)) return
        if (suppressClick.current) { suppressClick.current = false; e.stopPropagation(); e.preventDefault(); return }
        if (revealed && !e.target.closest('[data-swipe-delete]')) { e.stopPropagation(); springTo(x, 0); setRevealed(false) }
      }}
      onContextMenu={e => {
        if (!menu) return
        e.preventDefault()
        // Touch long-press is handled above; this is the desktop right-click.
        if (e.nativeEvent.pointerType === 'touch' || window.matchMedia?.('(pointer: coarse)').matches) return
        setMenuAt({ x: e.clientX, y: e.clientY })
      }}
    >
      {(onSwipeRight || onDelete) && (
        <div className="absolute inset-0 rounded-lg overflow-hidden pointer-events-none" aria-hidden>
          <div ref={greenRef} className="absolute inset-0 bg-emerald-500 flex items-center pl-5 text-white text-sm font-semibold gap-2" style={{ opacity: 0 }}>
            <span ref={iconRef} className="inline-flex w-6 h-6 rounded-full bg-white/25 items-center justify-center">✓</span>{rightLabel}
          </div>
          <div ref={redRef} className="absolute inset-0 bg-red-500" style={{ opacity: 0 }} />
        </div>
      )}
      {onDelete && (
        <button
          data-swipe-delete
          ref={delRef}
          type="button"
          tabIndex={revealed ? 0 : -1}
          aria-hidden={!revealed}
          onClick={e => { e.stopPropagation(); setRevealed(false); animate(x, -(rootRef.current?.offsetWidth || 320), { duration: 0.18, ease: 'easeIn' }).then(() => { onDelete(); x.set(0) }) }}
          className="absolute right-0 top-0 bottom-0 text-white text-sm font-semibold"
          style={{ width: REVEAL, pointerEvents: revealed ? 'auto' : 'none', opacity: 0 }}
        >Delete</button>
      )}
      <m.div data-swipe-card style={{ x, scale }} className="relative">
        {children}
      </m.div>
      <ContextMenu at={menuAt} onClose={() => setMenuAt(null)}>
        {menu && menuAt ? menu(() => setMenuAt(null)) : null}
      </ContextMenu>
    </div>
  )
}

// A menu that springs open at a point (finger or cursor), kept on screen.
export function ContextMenu({ at, onClose, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!at || !el) return
    const pad = 8, w = el.offsetWidth, h = el.offsetHeight
    const left = Math.max(pad, Math.min(at.x, window.innerWidth - w - pad))
    const top = at.y + h + pad > window.innerHeight ? Math.max(pad, at.y - h) : at.y
    el.style.left = `${left}px`; el.style.top = `${top}px`
    el.style.transformOrigin = `${at.x - left}px ${at.y - top}px`
  }, [at])
  useEffect(() => {
    if (!at) return
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [at, onClose])
  // Keep menu touches away from the card underneath (React bubbles portal events
  // to the card, where dnd-kit would start a drag).
  const stop = e => e.stopPropagation()
  return createPortal(
    <div onPointerDown={stop} onTouchStart={stop} onMouseDown={stop} onKeyDown={stop} onClick={stop} onContextMenu={stop}>
    <AnimatePresence>
      {at && (
        <>
          <div key="scrim" className="fixed inset-0 z-[60]" onClick={onClose} onContextMenu={e => { e.preventDefault(); onClose() }} />
          <m.div
            key="menu"
            ref={ref}
            role="menu"
            className="fixed z-[61] w-56 py-1 rounded-xl bg-white/95 dark:bg-gray-900/95 backdrop-blur shadow-2xl ring-1 ring-black/10 dark:ring-white/10"
            initial={popover.initial}
            animate={popover.animate}
            exit={popover.exit}
          >
            {children}
          </m.div>
        </>
      )}
    </AnimatePresence>
    </div>,
    document.body,
  )
}
