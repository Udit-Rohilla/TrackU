// Segmented switch with a highlight pill that slides between options
// (MOTION.md pattern 3). The pill is positioned from the selected button and
// moved with a CSS transition (instant under Settings → Reduce motion).
// options: [[value, label], …]
import { useLayoutEffect, useRef } from 'react'
import clsx from 'clsx'

export default function Segmented({ value, options, onChange, className, full }) {
  const root = useRef(null)
  const pill = useRef(null)
  const placed = useRef(false)

  const place = animate => {
    const btn = root.current?.querySelector('[aria-selected="true"]')
    const el = pill.current
    if (!btn || !el) return
    el.style.transition = animate ? '' : 'none'   // first placement and resizes jump
    el.style.transform = `translateX(${btn.offsetLeft}px)`
    el.style.width = `${btn.offsetWidth}px`
    el.style.opacity = '1'
  }
  // Slide on every change after the first.
  useLayoutEffect(() => { place(placed.current); placed.current = true }, [value, options.length])
  // Re-place (without sliding) when the switch changes size.
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => place(false))
    if (root.current) ro.observe(root.current)
    return () => ro.disconnect()
  }, [])

  return (
    <div ref={root} role="tablist"
      className={clsx('relative inline-flex h-8 p-0.5 rounded-[9px] bg-gray-100 dark:bg-white/[0.06] border border-gray-200 dark:border-white/10 shrink-0', full && 'w-full', className)}>
      <span ref={pill} aria-hidden
        className="absolute top-0.5 bottom-0.5 left-0 rounded-[7px] bg-white dark:bg-gray-800 shadow-sm opacity-0 transition-[transform,width] duration-[280ms] ease-[cubic-bezier(.32,1.25,.5,1)]" />
      {options.map(([v, label]) => {
        const on = value === v
        return (
          <button key={v} type="button" role="tab" aria-selected={on} aria-pressed={on} onClick={() => onChange(v)}
            className={clsx('relative z-[1] px-2.5 md:px-3 rounded-[7px] text-[12.5px] font-medium whitespace-nowrap transition-colors duration-[var(--dur-fast)]',
              full && 'flex-1', on ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200')}>
            {label}
          </button>
        )
      })}
    </div>
  )
}
