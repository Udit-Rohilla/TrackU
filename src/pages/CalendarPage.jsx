// Calendar page (/calendar): week or month view of tasks by deadline, plus a day list.
// Desktop (>=1280px) shows grid + side day list; smaller screens use swipeable phone views.
// Data comes from useCalendarData (tasks, routine history, tags). View/filter choices persist in localStorage.
import { useState, useRef, useMemo } from 'react'
import { format, addMonths, subMonths, addWeeks, subWeeks, startOfWeek, endOfWeek, startOfDay, isSameDay, isSameMonth } from 'date-fns'
import clsx from 'clsx'
import { Check, ChevronLeft, ChevronRight, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { weekOpts } from '../lib/weekStart'
import { supabase } from '../lib/supabase'
import { useCalendarData } from '../hooks/useCalendarData'
import { useStatuses } from '../hooks/useStatuses'
import SwipePager from '../components/calendar/SwipePager'
import Popover from '../components/ui/Popover'
import TaskModal from '../components/tasks/LazyTaskModal'
import { DeskWeek, MonthGrid, DayList, PhoneWeek } from '../components/calendar/CalendarViews'
import Segmented from '../components/ui/Segmented'
import { useLocation } from 'react-router-dom'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
// Options for the "Display" popover. Filter logic lives in `filtered` below.
const STATUS_FILTERS = [
  { id: 'all', label: 'Any status' }, { id: 'in_progress', label: 'In progress' },
  { id: 'overdue', label: 'Overdue' }, { id: 'done', label: 'Done' },
]
const RECURRING_FILTERS = [{ id: 'all', label: 'All tasks' }, { id: 'recurring', label: 'Recurring only' }, { id: 'one_time', label: 'One-time only' }]

// Calendar route. Props: session (Supabase session).
export default function CalendarPage({ session }) {
  const { tasks, allTags, loading, handleTaskUpdate, addTask } = useCalendarData(session)
  const { statuses } = useStatuses(session.user.id)
  // Week columns need room: below 1280 px the calendar uses the phone layout.
  const isDesktop = useMediaQuery('(min-width: 1280px)')

  const [view, setView]           = useState(() => localStorage.getItem('tracku_calendar_view') === 'month' ? 'month' : 'week')
  // Opened from Today's week strip with a day → start on that day.
  const fromDay = useLocation().state?.date
  const [anchor, setAnchor]       = useState(() => fromDay ? new Date(fromDay) : new Date())
  const [selected, setSelected]   = useState(() => startOfDay(fromDay ? new Date(fromDay) : new Date()))
  const [inspected, setInspected] = useState(null)
  const [displayOpen, setDisplayOpen] = useState(false)
  const [tagFilter, setTagFilter] = useState('all')
  const [recurringFilter, setRecurringFilter] = useState(() => localStorage.getItem('tracku_cal_recurring') || 'all')
  const [fold, setFoldState] = useState(() => localStorage.getItem('tracku_cal_fold_routines') !== '0')
  const toggleFold = () => setFoldState(v => { localStorage.setItem('tracku_cal_fold_routines', v ? '0' : '1'); return !v })
  const [statusFilter, setStatusFilter] = useState(() => localStorage.getItem('tracku_cal_status') || 'all')

  // Apply tag / type / status filters. `_isHistory` rows are past routine completions
  // (not real tasks), so they only show when the filters could include done recurring items.
  const filtered = useMemo(() => tasks.filter(t => {
    if (t._isHistory) return recurringFilter !== 'one_time' && statusFilter !== 'in_progress' && statusFilter !== 'overdue' && tagFilter === 'all'
    if (tagFilter !== 'all' && !t.tags?.some(tag => tag.id === tagFilter)) return false
    if (recurringFilter === 'recurring' && !t.is_recurring) return false
    if (recurringFilter === 'one_time' && t.is_recurring) return false
    if (statusFilter === 'done' && t.status !== 'done') return false
    if (statusFilter === 'in_progress' && t.status !== 'in_progress' && t.status !== 'on_hold') return false
    if (statusFilter === 'overdue' && !(t.deadline && startOfDay(new Date(t.deadline)) < startOfDay(new Date()) && t.status !== 'done')) return false
    return true
  }), [tasks, tagFilter, recurringFilter, statusFilter])

  // Direction of the last page step (+1 / -1), read by SwipePager to slide the right way.
  const pageDir = useRef(0)
  const step = n => {
    pageDir.current = n
    setAnchor(d => view === 'month' ? (n > 0 ? addMonths(d, 1) : subMonths(d, 1)) : (n > 0 ? addWeeks(d, 1) : subWeeks(d, 1)))
  }
  const goToday = () => { const t = new Date(); setAnchor(t); setSelected(startOfDay(t)) }
  const changeView = v => { setView(v); localStorage.setItem('tracku_calendar_view', v) }
  // In month view, picking a day in another month also pages to that month.
  const select = day => { setSelected(day); if (!isSameMonth(day, anchor) && view === 'month') { pageDir.current = day > anchor ? 1 : -1; setAnchor(day) } }
  const setRec = v => { setRecurringFilter(v); localStorage.setItem('tracku_cal_recurring', v) }
  const setStat = v => { setStatusFilter(v); localStorage.setItem('tracku_cal_status', v) }

  // TaskModal sends raw rows (task_tags join); flatten tags so the open modal stays in sync.
  function onModalUpdate(raw) {
    handleTaskUpdate(raw)
    const tags = (raw.task_tags || []).map(tt => tt.tags).filter(Boolean)
    setInspected(prev => (prev ? { ...prev, ...raw, tags } : prev))
  }
  // Refetch the task once on close so subtasks/tags edited in the modal are fresh in the grid.
  async function onModalClose() {
    const id = inspected?.id
    setInspected(null)
    if (!id) return
    const { data } = await supabase.from('tasks').select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)').eq('id', id).single()
    if (data) handleTaskUpdate(data)
  }

  const range = view === 'month' ? format(anchor, 'MMMM yyyy') : `${format(startOfWeek(anchor, weekOpts()), 'MMM d')} – ${format(endOfWeek(anchor, weekOpts()), 'MMM d, yyyy')}`
  const displayActive = recurringFilter !== 'all' || statusFilter !== 'all' || !fold
  // "New task" just focuses the day list's add input (desktop aside or phone list).
  const newTask = () => { setSelected(s => s || startOfDay(new Date())); requestAnimationFrame(() => document.querySelector('[data-cal-add] input, label input[placeholder^="Add a task for"]')?.focus()) }

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-gray-500">Loading…</div>

  const seg = <Segmented value={view} onChange={changeView} options={[['week', 'Week'], ['month', 'Month']]} />
  const nav = (
    <div className="inline-flex h-8 rounded-lg border border-gray-200 dark:border-white/10 overflow-hidden text-meta text-gray-700 dark:text-gray-200">
      <button type="button" onClick={() => step(-1)} aria-label="Previous" className="w-8 grid place-items-center hover:bg-gray-50 dark:hover:bg-white/5"><ChevronLeft size={15} /></button>
      <button type="button" onClick={goToday} className="px-2.5 border-x border-gray-200 dark:border-white/10 hover:bg-gray-50 dark:hover:bg-white/5 font-medium">Today</button>
      <button type="button" onClick={() => step(1)} aria-label="Next" className="w-8 grid place-items-center hover:bg-gray-50 dark:hover:bg-white/5"><ChevronRight size={15} /></button>
    </div>
  )
  const chip = (id, label, color) => {
    const on = tagFilter === id
    return (
      <button key={id} type="button" onClick={() => setTagFilter(on && id !== 'all' ? 'all' : id)} aria-pressed={on}
        className={clsx('shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-meta font-medium whitespace-nowrap transition-colors',
          on ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-gray-900 dark:border-white' : 'bg-white dark:bg-white/5 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-white/10 hover:border-gray-300')}>
        {color && <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />}{label}
      </button>
    )
  }
  const display = (
    <div className="relative shrink-0">
      <button type="button" onClick={() => setDisplayOpen(o => !o)} aria-label="Display options"
        className={clsx('inline-flex items-center gap-1.5 h-8 px-2.5 md:px-3 rounded-full border text-meta font-medium',
          displayActive ? 'border-accent-300 text-accent-700 bg-accent-50 dark:border-accent-700 dark:text-accent-300 dark:bg-accent-900/20' : 'border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200')}>
        <SlidersHorizontal size={13} /><span className="hidden sm:inline">Display</span>
      </button>
      <Popover open={displayOpen} onClose={() => setDisplayOpen(false)} className="absolute right-0 top-full mt-1.5 z-50 w-52 bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 rounded-xl shadow-lg p-1.5 text-meta">
        <p className="px-2 pt-1 pb-0.5 text-[11px] text-gray-500">Status</p>
        {STATUS_FILTERS.map(o => <button key={o.id} type="button" onClick={() => setStat(o.id)} className="w-full flex justify-between px-2 py-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 text-gray-800 dark:text-gray-100">{o.label}{statusFilter === o.id && <Check size={13} className="text-accent-600 dark:text-accent-400" />}</button>)}
        <p className="px-2 pt-2 pb-0.5 text-[11px] text-gray-500">Type</p>
        {RECURRING_FILTERS.map(o => <button key={o.id} type="button" onClick={() => setRec(o.id)} className="w-full flex justify-between px-2 py-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 text-gray-800 dark:text-gray-100">{o.label}{recurringFilter === o.id && <Check size={13} className="text-accent-600 dark:text-accent-400" />}</button>)}
        <div className="my-1 border-t border-gray-100 dark:border-white/10" />
        <button type="button" onClick={toggleFold} role="menuitemcheckbox" aria-checked={fold} className="w-full flex justify-between px-2 py-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 text-gray-800 dark:text-gray-100">Fold routines into one line{fold && <Check size={13} className="text-accent-600 dark:text-accent-400" />}</button>
      </Popover>
    </div>
  )
  const chips = (
    <div className="flex items-center gap-1.5">
      <div className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none] [mask-image:linear-gradient(to_right,#000_calc(100%-24px),transparent)]">
        {chip('all', 'All')}{allTags.map(t => chip(t.id, t.name, t.color))}
      </div>
      {display}
    </div>
  )

  const modal = inspected && (
    <TaskModal key={inspected.id} task={inspected} allTags={allTags} onClose={onModalClose} onTaskUpdate={onModalUpdate}
      onArchive={id => { handleTaskUpdate({ id, archived: true }); setInspected(null) }} />
  )

  // ── Desktop ──
  if (isDesktop) return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex items-center gap-2.5 px-6 h-14 border-b border-gray-100 dark:border-gray-800 shrink-0">
        <h1 className="text-title text-gray-900 dark:text-white">Calendar</h1>
        <span className="text-meta text-gray-500 dark:text-gray-400 tabular-nums whitespace-nowrap truncate min-w-0">{range}</span>
        <span className="flex-1" />
        {nav}{seg}
        <button type="button" onClick={() => window.dispatchEvent(new Event('tracku:palette'))} className="h-8 px-2.5 inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-white/5 text-gray-700 dark:text-gray-200">
          <Search size={15} /><span className="text-meta">Search</span><kbd className="font-sans text-[11px] text-gray-500 border border-gray-200 dark:border-white/15 rounded px-1">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        <button type="button" onClick={newTask} className="btn-primary h-8 whitespace-nowrap"><Plus size={14} strokeWidth={2.4} />New task</button>
      </div>
      <div className="px-6 py-2.5 border-b border-gray-100 dark:border-gray-800 shrink-0">{chips}</div>
      <div className="flex flex-1 min-h-0">
        {view === 'week'
          ? <DeskWeek fold={fold} date={anchor} tasks={filtered} statuses={statuses} selected={selected} onSelect={setSelected} onOpen={setInspected} />
          : <MonthGrid fold={fold} date={anchor} tasks={filtered} selected={selected} onSelect={select} />}
        <aside className="w-[300px] shrink-0 border-l border-gray-100 dark:border-white/[0.06] flex flex-col min-h-0" data-cal-add>
          <DayList fold={fold} day={selected} tasks={filtered} statuses={statuses} onOpen={setInspected} onAdd={addTask} />
        </aside>
      </div>
      {modal}
    </div>
  )

  // ── Phone ──
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-4 pt-3 pb-2 shrink-0 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-[24px] font-[650] tracking-[-0.02em] text-gray-900 dark:text-white leading-tight">{format(anchor, 'MMMM')}</h1>
            <p className="text-[12.5px] text-gray-500 dark:text-gray-400 tabular-nums">{view === 'month' ? format(anchor, 'yyyy') : `Week of ${format(startOfWeek(anchor, weekOpts()), 'MMM d')}`}</p>
          </div>
          {nav}
        </div>
        <div className="flex items-center gap-2">{seg}<div className="flex-1 min-w-0">{chips}</div></div>
      </div>
      <div className="flex-1 overflow-y-auto border-t border-gray-100 dark:border-white/[0.06] pb-28">
        {/* pageKey changes on every week/month step so SwipePager animates the new page in. */}
        <SwipePager className="min-h-full" pageKey={view + format(view === 'week' ? startOfWeek(anchor, weekOpts()) : anchor, 'yyyy-MM')+ (view === 'week' ? format(startOfWeek(anchor, weekOpts()), 'dd') : '')} dirRef={pageDir} onNext={() => step(1)} onPrev={() => step(-1)}>
          {view === 'week'
            ? <PhoneWeek fold={fold} openDay={fromDay ? new Date(fromDay) : null} key={format(startOfWeek(anchor, weekOpts()), 'yyyy-MM-dd')} date={anchor} tasks={filtered} statuses={statuses} onOpen={setInspected} onAdd={addTask} />
            : (
              <div className="pt-2">
                <MonthGrid fold={fold} date={anchor} tasks={filtered} selected={selected} onSelect={select} phone />
                <div className="border-t border-gray-100 dark:border-white/[0.06] mx-1">
                  <p className="px-4 pt-3 text-[13px] font-semibold text-gray-900 dark:text-white">
                    {isSameDay(selected, new Date()) ? 'Today' : format(selected, 'EEEE')}, {format(selected, 'MMM d')}
                  </p>
                  <DayList fold={fold} day={selected} tasks={filtered} statuses={statuses} onOpen={setInspected} onAdd={addTask} header={false} />
                </div>
              </div>
            )}
        </SwipePager>
      </div>
      {modal}
    </div>
  )
}
