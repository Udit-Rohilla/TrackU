// ⌘K palette: jump to pages, run quick commands (theme etc.) and search tasks
// by title. Opened from AppShell / PageHeader; mounted only while open.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import {
  Search, LayoutGrid, Sun, CalendarDays, Repeat2, BarChart2, Settings,
  Plus, Moon, Circle, CheckCircle2, CornerDownLeft, NotebookPen, FilePlus2,
} from 'lucide-react'
import * as m from 'motion/react-m'
import { supabase } from '../lib/supabase'
import { spring } from '../lib/motion'
import { applyTheme } from '../lib/appearance'

const PAGES = [
  { id: 'nav-board',     label: 'Board',     to: '/',          icon: LayoutGrid   },
  { id: 'nav-today',     label: 'Today',     to: '/today',     icon: Sun          },
  { id: 'nav-calendar',  label: 'Calendar',  to: '/calendar',  icon: CalendarDays },
  { id: 'nav-notes',     label: 'Notes',     to: '/notes',     icon: NotebookPen  },
  { id: 'nav-recurring', label: 'Routines',  to: '/recurring', icon: Repeat2      },
  { id: 'nav-dashboard', label: 'Stats',     to: '/dashboard', icon: BarChart2    },
  { id: 'nav-settings',  label: 'Settings',  to: '/settings',  icon: Settings     },
]

const STATUS_LABEL = { not_started: 'Not started', in_progress: 'In progress', on_hold: 'On hold', done: 'Done' }

// session: Supabase session (for the task search). onClose: close the palette.
export default function CommandPalette({ session, onClose }) {
  const navigate = useNavigate()
  const [query, setQuery]     = useState('')
  const [tasks, setTasks]     = useState([])
  const [active, setActive]   = useState(0)
  const inputRef = useRef(null)
  const listRef  = useRef(null)
  const activeRef = useRef(0)

  // Mounted only while open, so state starts fresh each time.
  useEffect(() => { requestAnimationFrame(() => inputRef.current?.focus()) }, [])

  // Task search (debounced) — title match, most recently touched first
  useEffect(() => {
    const q = query.trim()
    if (!q) return
    let cancelled = false
    const t = setTimeout(async () => {
      const safe = q.replace(/[%_,()]/g, ' ')
      const { data } = await supabase
        .from('tasks')
        .select('id, title, status')
        .eq('user_id', session.user.id)
        .neq('archived', true)
        .ilike('title', `%${safe}%`)
        .order('updated_at', { ascending: false })
        .limit(6)
      if (!cancelled) { setTasks(data || []); activeRef.current = 0; setActive(0) }
    }, 140)
    return () => { cancelled = true; clearTimeout(t) }
  }, [query, session.user.id])

  const items = useMemo(() => {
    const q = query.trim().toLowerCase()
    const match = label => !q || label.toLowerCase().includes(q)
    const dark = document.documentElement.classList.contains('dark')

    const actions = [
      { id: 'act-new', label: 'New task', hint: 'Board', icon: Plus, run: () => navigate('/?add=1') },
      { id: 'act-note', label: 'New note', hint: 'Notes', icon: FilePlus2, run: () => navigate('/notes?new=1') },
      { id: 'act-theme', label: dark ? 'Switch to light mode' : 'Switch to dark mode', icon: dark ? Sun : Moon, run: () => applyTheme(dark ? 'light' : 'dark') },
    ].filter(a => match(a.label))

    const out = []
    // An exact-ish action match ("new note") beats "Create task “new note”".
    if (q && actions.length) actions.forEach(a => out.push({ group: 'Actions', ...a }))
    if (q) {
      out.push({ group: 'Create', id: 'create', label: `Create task “${query.trim()}”`, icon: Plus,
        run: () => navigate('/?new=' + encodeURIComponent(query.trim())) })
    }
    if (q) tasks.forEach(t => out.push({
      group: 'Tasks', id: 'task-' + t.id, label: t.title, hint: STATUS_LABEL[t.status] || t.status,
      icon: t.status === 'done' ? CheckCircle2 : Circle,
      run: () => navigate('/?task=' + t.id),
    }))
    PAGES.filter(p => match(p.label)).forEach(p => out.push({
      group: 'Go to', id: p.id, label: p.label, icon: p.icon, run: () => navigate(p.to),
    }))
    if (!q) actions.forEach(a => out.push({ group: 'Actions', ...a }))
    return out
  }, [query, tasks, navigate])

  // Keep the highlighted row in view
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function run(item) {
    onClose()
    item?.run()
  }

  function onKeyDown(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); activeRef.current = Math.min(activeRef.current + 1, items.length - 1); setActive(activeRef.current) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); activeRef.current = Math.max(activeRef.current - 1, 0); setActive(activeRef.current) }
    else if (e.key === 'Enter') { e.preventDefault(); run(items[activeRef.current]) }
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }

  let lastGroup = null

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center px-4 pt-[14vh]" onMouseDown={onClose}>
      <m.div className="absolute inset-0 bg-black/15 dark:bg-black/40 backdrop-blur-[6px]"
        initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.15 } }} exit={{ opacity: 0, transition: { duration: 0.15 } }} />
      <m.div
        initial={{ opacity: 0, scale: 0.96, y: -8 }}
        animate={{ opacity: 1, scale: 1, y: 0, transition: spring.snappy }}
        exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
        role="dialog"
        aria-label="Command palette"
        onMouseDown={e => e.stopPropagation()}
        className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-white/60 dark:border-white/10
                   bg-white/80 dark:bg-gray-900/80 backdrop-blur-2xl backdrop-saturate-150 shadow-2xl"
      >
        <div className="flex items-center gap-2.5 px-4 border-b border-gray-900/5 dark:border-white/10">
          <Search size={16} className="text-gray-500 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => { setQuery(e.target.value); activeRef.current = 0; setActive(0) }}
            onKeyDown={onKeyDown}
            placeholder="Search tasks, jump to a page, or run a command…"
            className="flex-1 bg-transparent py-3.5 text-body text-gray-900 dark:text-white placeholder-gray-400 outline-none"
          />
          <kbd className="font-mono text-label text-gray-500 border border-gray-200 dark:border-white/10 rounded px-1.5 py-0.5">esc</kbd>
        </div>

        <div ref={listRef} className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.length === 0 && (
            <p className="px-3 py-6 text-center text-meta text-gray-500">No matches</p>
          )}
          {items.map((item, idx) => {
            const showHeader = item.group !== lastGroup
            lastGroup = item.group
            const Icon = item.icon
            return (
              <div key={item.id}>
                {showHeader && <p className="eyebrow px-2.5 pt-2.5 pb-1">{item.group}</p>}
                <button
                  data-idx={idx}
                  onMouseMove={() => { activeRef.current = idx; setActive(idx) }}
                  onClick={() => run(item)}
                  className={clsx(
                    'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-body transition-colors',
                    idx === active
                      ? 'bg-gray-900/[0.06] dark:bg-white/10 text-gray-900 dark:text-white'
                      : 'text-gray-600 dark:text-gray-300',
                  )}
                >
                  <Icon size={15} className={idx === active ? 'text-accent-600 dark:text-accent-400' : 'text-gray-500'} />
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.hint && <span className="text-meta text-gray-500 shrink-0">{item.hint}</span>}
                  {idx === active && <CornerDownLeft size={13} className="text-gray-500 shrink-0" />}
                </button>
              </div>
            )
          })}
        </div>
      </m.div>
    </div>
  )
}
