// Wraps the app in MotionConfig so every motion animation respects Settings → Reduce motion.

import { useEffect, useState } from 'react'
import { MotionConfig } from 'motion/react'
import { isReduced } from '../../lib/reduceMotion'

// Motion follows the app's own Reduce motion setting, not the phone's.
export default function MotionRoot({ children }) {
  const [reduced, setReduced] = useState(isReduced)
  useEffect(() => {
    const sync = () => setReduced(isReduced())
    window.addEventListener('tracku:motion', sync)
    return () => window.removeEventListener('tracku:motion', sync)
  }, [])
  return <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>{children}</MotionConfig>
}
