// Shared header used at the top of each page (title, count, search, add).

import { Search, Plus } from 'lucide-react'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

// One header for every list page: title + count on the left; search (opens ⌘K)
// and a single primary action on the right.
export default function PageHeader({ title, count, unit = 'task', sub, actionLabel, onAction }) {
  return (
    <div className="flex items-center justify-between gap-2 px-4 md:px-6 h-14 border-b border-gray-100 dark:border-gray-800 shrink-0">
      <div className="flex items-baseline gap-2 min-w-0">
        <h1 className="text-title text-gray-900 dark:text-white truncate">{title}</h1>
        {sub && <span className="hidden sm:inline text-meta text-gray-500 dark:text-gray-400 whitespace-nowrap">{sub}</span>}
        {count != null && <span className="text-meta text-gray-500 dark:text-gray-400 tabular-nums whitespace-nowrap">{count} {count === 1 ? unit : unit + 's'}</span>}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button type="button" onClick={() => window.dispatchEvent(new Event('tracku:palette'))} aria-label="Search"
          className="h-9 md:h-8 w-9 md:w-auto md:px-2.5 inline-flex items-center justify-center gap-2 rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-white/5 text-gray-700 dark:text-gray-200 hover:border-gray-300 dark:hover:border-white/25 transition-colors">
          <Search size={15} /><span className="hidden md:inline text-meta">Search</span><kbd className="hidden md:inline font-sans text-[11px] text-gray-500 border border-gray-200 dark:border-white/15 rounded px-1">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        {onAction && (
          <button type="button" onClick={onAction} className="btn-primary h-9 md:h-8 whitespace-nowrap">
            <Plus size={14} strokeWidth={2.4} /><span className="hidden md:inline">{actionLabel}</span><span className="md:hidden">New</span>
          </button>
        )}
      </div>
    </div>
  )
}
