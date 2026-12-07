// Bottom-sheet behaviour for phones: spring in, drag down to dismiss, animate out.
// Used by components/ui/BottomSheet and panels that become sheets on mobile.
// Writes styles directly (no React state) so drags stay at 60fps.

import { useEffect, useLayoutEffect, useRef, useCallback } from 'react'
import { animate } from 'motion'
import { spring } from '../lib/motion'
import { isReduced } from '../lib/reduceMotion'

// iOS-style sheet physics shared by the task window and the phone bottom sheets.
//
//  • opens with a spring (slides up on phones, scales in on desktop)
//  • drag down to dismiss — the sheet follows your finger 1:1, and on release
//    springs back or flies away using your flick speed, like UIKit sheets
//  • a drag that starts inside scrolled content scrolls instead (only drags
//    when the content is already at the top)
//  • close() animates out, then calls onClose
//  • Reduce Motion: simple fades, no sliding
//
// Pass refs for the panel, the backdrop and (optionally) the scroll container.
// `enabled` lets a component use the sheet only on phones (e.g. a side panel on desktop).
export function useSheet({ panelRef, backdropRef, scrollRef, onClose, beforeClose, enabled = true }) {
  const onCloseRef = useRef(onClose)
  const beforeCloseRef = useRef(beforeClose)
  useEffect(() => { onCloseRef.current = onClose; beforeCloseRef.current = beforeClose })
  const closing = useRef(false)
  const enterAnim = useRef(null)

  const reduced = () => isReduced()
  const isPhone = () => !window.matchMedia?.('(min-width: 768px)').matches

  // Enter — before paint, so the sheet never flashes in its final spot first.
  useLayoutEffect(() => {
    if (!enabled) return
    const panel = panelRef.current, backdrop = backdropRef?.current
    if (!panel) return
    if (backdrop) { setStyle(backdrop, 'opacity', '0'); animate(backdrop, { opacity: [0, 1] }, { duration: 0.2 }) }
    if (reduced()) { setStyle(panel, 'opacity', '0'); animate(panel, { opacity: [0, 1] }, { duration: 0.15 }); return }
    if (isPhone()) {
      const h = panel.offsetHeight || 600
      setStyle(panel, 'transform', `translateY(${h}px)`)
      enterAnim.current = animate(panel, { y: [h, 0] }, spring.sheet)
    } else {
      setStyle(panel, 'opacity', '0')
      animate(panel, { opacity: [0, 1], scale: [0.96, 1] }, spring.sheet)
    }
  }, [enabled])

  const close = useCallback((velocity = 0) => {
    if (closing.current) return
    closing.current = true
    beforeCloseRef.current?.()
    const panel = panelRef.current, backdrop = backdropRef?.current
    if (!enabled || !panel) { onCloseRef.current(); return }
    if (backdrop) animate(backdrop, { opacity: 0 }, { duration: 0.2 })
    enterAnim.current?.stop()
    setStyle(panel, 'pointerEvents', 'none')   // no taps on a closing sheet
    let a
    if (reduced()) a = animate(panel, { opacity: 0 }, { duration: 0.15 })
    else if (isPhone()) {
      const from = currentY(panel)
      a = animate(panel, { y: [from, panel.offsetHeight + 40] },
        { type: 'spring', visualDuration: 0.3, bounce: 0, velocity: Math.max(velocity, 0) })
    } else a = animate(panel, { opacity: 0, scale: 0.97 }, { duration: 0.16, ease: 'easeIn' })
    // Never get stuck open if the animation is interrupted.
    let done = false
    const finish = () => { if (!done) { done = true; closing.current = false; onCloseRef.current() } }
    a.then(finish)
    setTimeout(finish, 450)
  }, [enabled])

  // Drag to dismiss (phones). Native listeners so touchmove can preventDefault.
  useEffect(() => {
    if (!enabled) return
    const panel = panelRef.current, scroll = scrollRef?.current
    if (!panel) return

    let startY = 0, dy = 0, active = false
    let lastY = 0, lastT = 0, vel = 0   // px/s, positive = downward
    let snap = null
    let grabbedAt = 0   // where the sheet was when the finger landed

    const start = y => {
      if (!isPhone() || closing.current) return
      snap?.stop()
      enterAnim.current?.stop()   // grabbing it while it's still opening
      startY = y - currentY(panel); dy = currentY(panel); grabbedAt = dy; active = true
      lastY = y; lastT = performance.now(); vel = 0
    }
    const onPanelStart = e => { if (!scroll || !scroll.contains(e.target)) start(e.touches[0].clientY) }
    const onScrollStart = e => { if (scroll.scrollTop <= 0) start(e.touches[0].clientY) }

    const onMove = e => {
      if (!active) return
      const y = e.touches[0].clientY, t = performance.now()
      if (t > lastT) vel = vel * 0.2 + ((y - lastY) / (t - lastT)) * 1000 * 0.8
      lastY = y; lastT = t
      const next = y - startY
      if (next <= 0) {               // pulled up: let the content scroll instead
        if (dy > 0) { setStyle(panel, 'transform', 'translateY(0px)'); dy = 0 }
        active = false
        return
      }
      e.preventDefault()
      dy = next
      setStyle(panel, 'transform', `translateY(${dy}px)`)
      const backdrop = backdropRef?.current
      if (backdrop) setStyle(backdrop, 'opacity', String(1 - Math.min(1, dy / panel.offsetHeight) * 0.6))
    }

    const onEnd = () => {
      if (!active) return
      active = false
      if (dy <= 0) return
      // Finger held still before lifting → no fling.
      if (performance.now() - lastT > 80) vel = 0
      // Dismiss if it would travel far enough (30% of the sheet, at most 220px —
      // tall sheets shouldn't need a huge pull) or on a real flick.
      const projected = dy + vel * 0.2
      // Caught it mid-open and let go without really moving → finish opening.
      const barelyMoved = Math.abs(dy - grabbedAt) < 10 && Math.abs(vel) < 200
      const threshold = Math.min(panel.offsetHeight * 0.3, 220)
      if (!barelyMoved && (projected > threshold || vel > 700)) { close(vel); return }
      snap = animate(panel, { y: [dy, 0] }, reduced() ? { duration: 0.15 } : { ...spring.sheet, velocity: vel })
      const backdrop = backdropRef?.current
      if (backdrop) animate(backdrop, { opacity: 1 }, { duration: 0.2 })
      dy = 0
    }

    panel.addEventListener('touchstart', onPanelStart, { passive: true })
    scroll?.addEventListener('touchstart', onScrollStart, { passive: true })
    panel.addEventListener('touchmove', onMove, { passive: false })
    panel.addEventListener('touchend', onEnd)
    panel.addEventListener('touchcancel', onEnd)
    return () => {
      panel.removeEventListener('touchstart', onPanelStart)
      scroll?.removeEventListener('touchstart', onScrollStart)
      panel.removeEventListener('touchmove', onMove)
      panel.removeEventListener('touchend', onEnd)
      panel.removeEventListener('touchcancel', onEnd)
    }
  }, [enabled, close])

  return { close }
}

function currentY(el) {
  const t = getComputedStyle(el).transform
  if (!t || t === 'none') return 0
  return new DOMMatrixReadOnly(t).m42
}

function setStyle(el, prop, value) {
  el.style[prop] = value
}
