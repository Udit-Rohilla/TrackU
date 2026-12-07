// Button-like element with a spring press-scale, used for tappable cards and buttons.

import { forwardRef } from 'react'
import * as m from 'motion/react-m'
import { spring, PRESS_SCALE } from '../../lib/motion'

// A button that physically responds: shrinks on press with a snappy spring and
// springs back on release. Use instead of `active:scale-95`.
// `as` picks the element ('button' by default, or 'div', 'a', 'li').
const Pressable = forwardRef(function Pressable(
  { as = 'button', scale = PRESS_SCALE, disabled, children, ...props },
  ref,
) {
  const Comp = m[as] || m.button
  return (
    <Comp
      ref={ref}
      whileTap={disabled ? undefined : { scale }}
      transition={spring.snappy}
      disabled={as === 'button' ? disabled : undefined}
      aria-disabled={disabled || undefined}
      {...(as === 'button' && !props.type ? { type: 'button' } : {})}
      {...props}
    >
      {children}
    </Comp>
  )
})

export default Pressable
