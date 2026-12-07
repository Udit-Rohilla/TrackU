import { useEffect, useLayoutEffect, useRef } from 'react'
import { useMotionValue } from 'motion/react'
import * as m from 'motion/react-m'
import { animate } from 'motion'
import { spring } from '../../lib/motion'
import { isReduced } from '../../lib/reduceMotion'

// Phone calendar paging: swipe left → next week/month, right → previous.
// The page follows the finger 1:1, then either springs back or slides out while
// the next page springs in from the other side. Vertical scrolling is untouched
// (axis lock after 8 px). `pageKey` changes when the period changes (gesture or
// Props: pageKey, onNext(), onPrev(), dirRef (ref the parent sets to +1/-1 before a step),
// children (the page), className. Used by pages/CalendarPage.jsx on phones.
// the header arrows); `dir` (+1 next, −1 prev) says which side the new page enters from.
const reduced = () => isReduced()

export default function SwipePager({ pageKey, onNext, onPrev, dirRef, children, className }) {
  const ref = useRef(null)
  const x = useMotionValue(0)
  // Latest onNext/onPrev, so the touch listeners below never need re-binding.
  const cb = useRef({})
  useLayoutEffect(() => { cb.current = { onNext, onPrev } })
  const first = useRef(true)

  // New page enters from the side it came from.
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return }
    const dir = dirRef.current || 0
    dirRef.current = 0
    if (!dir) { x.set(0); return }
    if (reduced()) { x.set(0); return }
    const w = ref.current?.offsetWidth || 375
    x.set(dir * w * 0.6)
    animate(x, 0, spring.sheet)
  }, [pageKey, x, dirRef])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    // Plain DOM touch listeners (not React) so touchmove can be non-passive and call preventDefault.
    let sx = 0, sy = 0, axis = null, tracking = false, lastX = 0, lastT = 0, vel = 0, busy = false
    const onStart = e => {
      if (e.touches.length !== 1 || busy) { tracking = false; return }
      tracking = true; axis = null; vel = 0
      sx = lastX = e.touches[0].clientX; sy = e.touches[0].clientY; lastT = performance.now()
    }
    const onMove = e => {
      if (!tracking) return
      const t = e.touches[0], dx = t.clientX - sx, dy = t.clientY - sy
      if (!axis) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
        axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      }
      if (axis !== 'x') return
      e.preventDefault()
      const now = performance.now()
      // Smoothed horizontal velocity in px/s (mostly the latest sample).
      if (now > lastT) vel = vel * 0.2 + ((t.clientX - lastX) / (now - lastT)) * 1000 * 0.8
      lastX = t.clientX; lastT = now
      x.set(dx)
    }
    const onEnd = () => {
      if (!tracking) return
      tracking = false
      if (axis !== 'x') return
      const w = el.offsetWidth || 375, v = x.get()
      // Page when dragged past 22% of the width, or flung fast (>500 px/s) at least 30 px.
      const go = Math.abs(v) > w * 0.22 || (Math.abs(vel) > 500 && Math.abs(v) > 30)
      const dir = v < 0 ? 1 : -1   // drag left → next
      // Snap back if not far enough, or if flung back the other way.
      if (!go || Math.sign(vel || v) !== -dir && Math.abs(vel) > 500) {
        animate(x, 0, reduced() ? { duration: 0.12 } : { ...spring.sheet, velocity: vel })
        return
      }
      // Slide the old page out, then tell the parent to change period (new pageKey slides in above).
      busy = true
      animate(x, -dir * w, { type: 'spring', visualDuration: 0.22, bounce: 0, velocity: vel }).then(() => {
        busy = false
        dirRef.current = dir
        if (dir > 0) cb.current.onNext(); else cb.current.onPrev()
      })
    }
    // A swipe never counts as a tap on a day.
    const onClick = e => { if (axis === 'x') { e.stopPropagation(); e.preventDefault(); axis = null } }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    el.addEventListener('click', onClick, true)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      el.removeEventListener('click', onClick, true)
    }
  }, [x, dirRef])

  return (
    <div ref={ref} className={'overflow-hidden ' + (className || '')} style={{ touchAction: 'pan-y' }}>
      <m.div data-swipe-page style={{ x }} className="flex-1 min-h-0 flex flex-col">{children}</m.div>
    </div>
  )
}
