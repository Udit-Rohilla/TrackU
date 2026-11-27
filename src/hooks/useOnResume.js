import { useEffect, useRef } from 'react'

// Run `callback` when the app returns to the foreground (tab shown, window
// focused, iPhone PWA resumed). iOS fires visibilitychange and focus together,
// so calls within `minGapMs` are collapsed into one.
export function useOnResume(callback, minGapMs = 2000) {
  const cb = useRef(callback)
  useEffect(() => { cb.current = callback })

  useEffect(() => {
    let last = 0
    function fire() {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - last < minGapMs) return
      last = now
      cb.current()
    }
    document.addEventListener('visibilitychange', fire)
    window.addEventListener('focus', fire)
    window.addEventListener('online', fire)
    return () => {
      document.removeEventListener('visibilitychange', fire)
      window.removeEventListener('focus', fire)
      window.removeEventListener('online', fire)
    }
  }, [minGapMs])
}
