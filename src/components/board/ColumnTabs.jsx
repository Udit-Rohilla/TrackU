import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { isReduced } from '../../lib/reduceMotion'

// Phone Board: segmented switcher for the visible columns. The highlight follows
// the column pager 1:1 while you swipe (driven by scroll position, no re-render
// per frame); tap a segment to jump to that column. Hidden on desktop.
export default function ColumnTabs({ columns, counts, scrollerRef }) {
  const pillRef = useRef(null)
  const wrapRef = useRef(null)
  const [active, setActive] = useState(0)

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const sync = () => {
      const p = el.scrollLeft / (el.clientWidth || 1)
      if (pillRef.current) pillRef.current.style.transform = `translateX(${p * 100}%)`
      const i = Math.round(p)
      setActive(i)
      // Many statuses: keep the active segment in view.
      const tabs = wrapRef.current
      const btn = tabs?.querySelectorAll('[role=tab]')[i]
      if (tabs && btn && tabs.scrollWidth > tabs.clientWidth) {
        const left = btn.offsetLeft - (tabs.clientWidth - btn.offsetWidth) / 2
        tabs.scrollTo({ left, behavior: 'auto' })
      }
    }
    sync()
    el.addEventListener('scroll', sync, { passive: true })
    window.addEventListener('resize', sync)
    return () => { el.removeEventListener('scroll', sync); window.removeEventListener('resize', sync) }
  }, [scrollerRef])

  const go = i => {
    const el = scrollerRef.current
    if (!el) return
    const instant = isReduced()
    el.scrollTo({ left: i * el.clientWidth, behavior: instant ? 'auto' : 'smooth' })
  }

  return (
    <div ref={wrapRef} className="md:hidden px-4 pt-2 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
      <div role="tablist" aria-label="Board columns" className="relative flex rounded-xl bg-gray-100 dark:bg-gray-800/70 p-1"
        style={{ minWidth: columns.length > 3 ? columns.length * 112 : undefined }}>
        <div
          ref={pillRef}
          aria-hidden
          className="absolute top-1 bottom-1 left-1 rounded-lg bg-white dark:bg-gray-700 shadow-sm"
          style={{ width: `calc((100% - 0.5rem) / ${columns.length})` }}
        />
        {columns.map((c, i) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={active === i}
            onClick={() => go(i)}
            className={clsx(
              'relative flex-1 min-w-0 py-1.5 text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors',
              active === i ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400',
            )}
          >
            {c.label}
            <span className={clsx(
              'tabular-nums text-[11px] px-1.5 rounded-full',
              active === i ? 'bg-accent-500/15 text-accent-600 dark:text-accent-300' : 'bg-gray-200/80 dark:bg-gray-700 text-gray-500 dark:text-gray-400',
            )}>{counts[c.id] ?? 0}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
