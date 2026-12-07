// Today page (/today): running task, in-progress, overdue, due-today and done-today lists, plus today's routines.
// Loads open tasks + tasks completed today, then stays live via realtime (lib/realtimeBatch) and refetches on resume.
// Writes set the legacy `status` text; DB triggers keep status_id / completed_at / task_activity in sync.
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { format, isToday, isBefore, startOfDay, endOfDay } from 'date-fns'
import clsx from 'clsx'
import { ChevronDown, Pause, Play, Check, Plus, SlidersHorizontal } from 'lucide-react'
import PageHeader from '../components/ui/PageHeader'
import Popover from '../components/ui/Popover'
import { supabase, recoverSession, withSessionRetry } from '../lib/supabase'
import { computeTimeLogged, formatDuration } from '../lib/time'
import TaskModal from '../components/tasks/LazyTaskModal'
import { useToast } from '../components/ui/toastContext'
import { useToday } from '../hooks/useToday'
import { useTick } from '../hooks/useTick'
import SwipeCard from '../components/ui/SwipeCard'
import TaskMenu from '../components/board/TaskMenu'
import { StatusIcon, PriorityIcon } from '../components/board/StatusMenu'
import { useTaskActions } from '../hooks/useTaskActions'
import { useStatuses } from '../hooks/useStatuses'
import { statusIdOf } from '../lib/statuses'
import { useOnResume } from '../hooks/useOnResume'
import { subscribeTasks, isNewer } from '../lib/realtimeBatch'
import { isReduced } from '../lib/reduceMotion'
import Expand from '../components/ui/Expand'
import * as m from 'motion/react-m'
import { spring } from '../lib/motion'
import WeekStrip from '../components/today/WeekStrip'
import TodayRoutines from '../components/today/TodayRoutines'

// Today (Ledger): a "Working on" panel for the running task, then one quiet list —
// In progress, Overdue, Due today, Done today (folded). Completing a task pops the
// check, moves it to Done today and fills the progress bar; Undo puts it back.

// Columns selected for every task read here (tags + subtask counts in one round trip).
const SEL = '*, task_tags(tags(id, name, color)), subtasks(id, is_done)'

// Flatten Supabase rows into the shape the UI uses (tags array, subtask counts, time logged, timer flag).
function normalizeTasks(data = []) {
  return data.map(task => ({
    ...task,
    tags:             (task.task_tags || []).map(tt => tt.tags).filter(Boolean),
    subtaskCount:     (task.subtasks || []).length,
    subtaskDoneCount: (task.subtasks || []).filter(s => s.is_done).length,
    timeLoggedMs:     computeTimeLogged(task),
    isTimerActive:    !!task.timer_started_at,
  }))
}
// True for a task completed today (local time).
const doneToday = t => t.status === 'done' && t.completed_at && isToday(new Date(t.completed_at))

const SORT_OPTS = [
  { id: 'deadline',        label: 'Due date' },
  { id: 'priority',        label: 'Priority' },
  { id: 'title',           label: 'Name' },
  { id: 'created_at_desc', label: 'Newest' },
  { id: 'created_at_asc',  label: 'Oldest' },
]
const FILTER_OPTS = [
  { id: 'all',       label: 'All priorities' },
  { id: 'urgent',    label: 'Urgent' },
  { id: 'high',      label: 'High' },
  { id: 'medium',    label: 'Medium' },
  { id: 'low',       label: 'Low' },
  { id: 'recurring', label: 'Recurring only' },
]
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 }

// Sort a copy of `list` by one of SORT_OPTS. Tasks without a deadline go last for "Due date".
function sortTaskList(list, sortBy) {
  const l = [...list]
  if (sortBy === 'deadline') return l.sort((a, b) => !a.deadline ? (b.deadline ? 1 : 0) : !b.deadline ? -1 : new Date(a.deadline) - new Date(b.deadline))
  if (sortBy === 'priority') return l.sort((a, b) => (PRIORITY_RANK[a.priority] ?? 4) - (PRIORITY_RANK[b.priority] ?? 4))
  if (sortBy === 'title') return l.sort((a, b) => a.title.localeCompare(b.title))
  if (sortBy === 'created_at_asc') return l.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
  if (sortBy === 'created_at_desc') return l.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
  return l
}

// Short due text for a row: date when overdue, time when due today, nothing for end-of-day deadlines.
function dueLabel(task, overdue) {
  if (!task.deadline) return null
  const d = new Date(task.deadline)
  if (overdue) return format(d, 'MMM d')
  // Deadlines set by quick add are end-of-day: no time worth showing.
  return d.getHours() === 23 && d.getMinutes() === 59 ? null : format(d, 'p')
}

// Live h:mm:ss for the running task: saved seconds + time since timer_started_at. Ticks every second.
function Clock({ task }) {
  const now = useTick(1000)
  const ms = (task.time_spent_seconds || 0) * 1000 + (task.timer_started_at ? Math.max(0, now - new Date(task.timer_started_at).getTime()) : 0)
  const s = Math.floor(ms / 1000)
  return <>{Math.floor(s / 3600)}:{String(Math.floor(s / 60) % 60).padStart(2, '0')}:{String(s % 60).padStart(2, '0')}</>
}

// One list row. The circle completes (or reopens a done task).
const TodayRow = memo(function TodayRow({ task, status, overdue, completing, onOpen, onComplete, onReopen, actions }) {
  const done = task.status === 'done'
  const tag = task.tags?.[0]
  const due = dueLabel(task, overdue)
  return (
    <SwipeCard
      onSwipeRight={!done ? () => onComplete(task) : null}
      onDelete={() => actions.remove(task)}
      menu={close => <TaskMenu task={task} actions={actions} close={close} />}
    >
      <div
        role="button" tabIndex={0}
        onClick={() => onOpen(task)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(task) } }}
        className={clsx(
          'group grid grid-cols-[22px_1fr] md:grid-cols-[22px_1fr_auto] gap-x-2.5 gap-y-0.5 items-center px-1.5 md:px-1 py-3 md:py-2.5 border-b border-gray-100 dark:border-white/[0.06]',
          'cursor-pointer bg-white dark:bg-gray-950 hover:bg-gray-50 dark:hover:bg-white/[0.03] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-400 transition-colors',
          completing && '!bg-accent-50/60 dark:!bg-accent-500/10',
        )}
      >
        <button type="button" aria-label={done ? 'Mark not done' : 'Complete'}
          onClick={e => { e.stopPropagation(); done ? onReopen(task) : onComplete(task) }}
          className="w-[22px] h-[22px] -m-1 p-1 box-content grid place-items-center rounded-full hover:bg-gray-900/5 dark:hover:bg-white/10">
          <span className={clsx('block', completing && 'check-pop')}><StatusIcon status={completing || status} size={16} /></span>
        </button>
        <span className={clsx('text-body min-w-0 truncate', done ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-gray-100')}>{task.title}</span>
        <span className="col-start-2 md:col-start-3 flex items-center gap-2.5 text-[12px] text-gray-500 dark:text-gray-400 tabular-nums min-w-0">
          {task.priority && task.priority !== 'none' && <PriorityIcon priority={task.priority} />}
          {tag && <span className="inline-flex items-center gap-1.5 truncate"><i className="w-[7px] h-[7px] rounded-[2px] shrink-0" style={{ backgroundColor: tag.color }} />{tag.name}</span>}
          {task.status !== 'done' && task.timeLoggedMs > 0 && <span>{formatDuration(task.timeLoggedMs)}</span>}
          {due && <span className={clsx(overdue && 'text-red-600 dark:text-red-400')}>{due}</span>}
        </span>
      </div>
    </SwipeCard>
  )
})

// Foldable list section with a header and count. tone="red" for Overdue.
function Section({ label, count, tone, folded, onFold, children }) {
  return (
    <section className="mb-5">
      <button type="button" onClick={onFold} aria-expanded={!folded}
        className={clsx('w-full flex items-center gap-2 px-1 py-1.5 text-[12.5px] font-semibold', tone === 'red' ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-300')}>
        {label}<span className="font-medium text-gray-500 dark:text-gray-400 tabular-nums">{count}</span>
        <ChevronDown size={14} className={clsx('ml-auto text-gray-400 transition-transform duration-200', folded && '-rotate-90')} />
      </button>
      <Expand open={!folded}><div className="border-t border-gray-100 dark:border-white/[0.06]">{children}</div></Expand>
    </section>
  )
}

// Today route. Props: session.
export default function TodayPage({ session }) {
  const [tasks, setTasks]             = useState([])
  const [allTags, setAllTags]         = useState([])
  const [loading, setLoading]         = useState(true)
  const [editingTask, setEditingTask] = useState(null)
  const [newTitle, setNewTitle]       = useState('')
  const [sortBy, setSortBy]           = useState(() => localStorage.getItem('tracku_today_sort') || 'deadline')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [tagFilter, setTagFilter]     = useState(() => localStorage.getItem('tracku_today_tag') || 'all')
  const [displayOpen, setDisplayOpen] = useState(false)
  const [folded, setFolded]           = useState(() => ({ done: localStorage.getItem('tracku_today_done_open') !== '1' }))
  const [completing, setCompleting]   = useState({})   // taskId → completed status being animated in
  const addInputRef = useRef(null)
  const addingRef   = useRef(false)
  const fetchSeq    = useRef(0)
  const timers      = useRef({})
  const toast = useToast()
  const today = useToday()                 // re-renders sections at midnight
  const { statuses } = useStatuses(session.user.id)
  useOnResume(() => fetchData())           // realtime drops while backgrounded

  useEffect(() => {
    if (!loading && tagFilter !== 'all' && !allTags.some(t => t.id === tagFilter)) setTagFilter('all')
  }, [loading, allTags, tagFilter])

  useEffect(() => { fetchData() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), [])

  // Ref to the latest handleToggleHold so the "Working on" buttons never call a stale copy.
  const holdRef = useRef(null)
  useLayoutEffect(() => { holdRef.current = task => handleToggleHold(task) })
  const onOpenStable = useCallback(task => setEditingTask(task), [])
  const actions = useTaskActions({ setTasks, onOpen: onOpenStable })

  useEffect(() => {
    // Realtime: drop rows that are archived or were done before today; merge others only if newer
    // (isNewer stops an old echo overwriting a fresher local edit). Tags are kept from local state
    // because realtime rows don't include the task_tags join.
    return subscribeTasks('today-tasks-realtime', session.user.id, {
      onRows: rows => setTasks(prev => {
        let next = prev
        for (const row of rows) {
          if (row.archived || (row.status === 'done' && !doneToday(row))) { next = next.filter(t => t.id !== row.id); continue }
          const [normalized] = normalizeTasks([row])
          next = next.some(t => t.id === normalized.id)
            ? next.map(t => t.id === normalized.id && isNewer(normalized, t) ? { ...t, ...normalized, tags: t.tags } : t)
            : [...next, normalized]
        }
        return next
      }),
      onDelete: id => setTasks(prev => prev.filter(t => t.id !== id)),
    })
  }, [session.user.id])

  async function fetchData() {
    // fetchSeq ignores a slower, older response if fetchData runs twice.
    const reqId = ++fetchSeq.current
    const since = startOfDay(new Date()).toISOString()
    const [{ data: taskData }, { data: tagData }] = await Promise.all([
      supabase.from('tasks').select(SEL)
        .eq('user_id', session.user.id)
        // Everything not done, plus anything completed since local midnight.
        .or(`status.neq.done,completed_at.gte.${since}`)
        .order('deadline', { ascending: true, nullsFirst: false }),
      supabase.from('tags').select('*').order('position', { ascending: true, nullsFirst: false }).order('name'),
    ])
    if (reqId !== fetchSeq.current) return
    setTasks(normalizeTasks((taskData || []).filter(t => t.archived !== true)))
    setAllTags(tagData || [])
    setLoading(false)
  }

  async function handleAddTask() {
    const title = newTitle.trim()
    if (!title || addingRef.current) return
    addingRef.current = true
    setNewTitle('')
    const colTasks = tasks.filter(t => t.status === 'not_started')
    const minPos   = colTasks.length ? Math.min(...colTasks.map(t => t.position ?? 0)) : 0
    // New tasks go to the top of Not started and are due at the end of today.
    const payload = { user_id: session.user.id, title, status: 'not_started', position: minPos - 1000, deadline: endOfDay(new Date()).toISOString() }
    let { data, error } = await supabase.from('tasks').insert(payload).select(SEL).single()
    // One retry after refreshing the session (tokens can expire while the tab sleeps).
    if (error) {
      await recoverSession()
      ;({ data } = await supabase.from("tasks").insert(payload).select(SEL).single())
    }
    addingRef.current = false
    if (!data) {
      setNewTitle(title)
      toast("Couldn't add the task — check your connection", { tone: 'error' })
      return
    }
    // Filtered to a tag? Tag the new task with it, so it doesn't vanish.
    if (tagFilter !== 'all') {
      const tag = allTags.find(t => t.id === tagFilter)
      const { error: e } = await withSessionRetry(() => supabase.from('task_tags').insert({ task_id: data.id, tag_id: tagFilter }))
      if (!e && tag) data = { ...data, task_tags: [{ tags: tag }] }
    }
    const [created] = normalizeTasks([data])
    setTasks(prev => prev.some(t => t.id === created.id) ? prev : [created, ...prev])
  }

  function handleTaskUpdate(updatedRaw) {
    const [normalized] = normalizeTasks([updatedRaw])
    setTasks(prev => prev.map(t => t.id === normalized.id ? { ...t, ...normalized } : t))
    setEditingTask(prev => (prev ? { ...prev, ...normalized } : prev))
  }

  // Refetch on close; drop the task if the modal archived it or it is no longer "today".
  async function handleModalClose() {
    const taskId = editingTask?.id
    setEditingTask(null)
    if (!taskId) return
    const { data } = await supabase.from('tasks').select(SEL).eq('id', taskId).single()
    if (!data) return
    const [normalized] = normalizeTasks([data])
    if (normalized.archived || (normalized.status === 'done' && !doneToday(normalized))) setTasks(prev => prev.filter(t => t.id !== taskId))
    else setTasks(prev => prev.map(t => t.id === normalized.id ? normalized : t))
  }

  // Pause / resume the running task. Pausing banks elapsed seconds into time_spent_seconds and
  // writes a time_logs row (used by Stats). Optimistic local update first, then the DB write.
  async function handleToggleHold(task) {
    const now = new Date()
    if (task.status === 'in_progress') {
      const secs = task.timer_started_at ? Math.max(0, Math.floor((now - new Date(task.timer_started_at)) / 1000)) : 0
      const newTimeSecs = (task.time_spent_seconds || 0) + secs
      setTasks(prev => prev.map(t => t.id === task.id ? { ...t, status: 'on_hold', timer_started_at: null, isTimerActive: false, time_spent_seconds: newTimeSecs, timeLoggedMs: newTimeSecs * 1000 } : t))
      if (task.timer_started_at) {
        supabase.from('time_logs').insert({ task_id: task.id, user_id: task.user_id, started_at: task.timer_started_at, ended_at: now.toISOString(), duration_seconds: secs })
      }
      await withSessionRetry(() => supabase.from('tasks').update({ status: 'on_hold', timer_started_at: null, time_spent_seconds: newTimeSecs }).eq('id', task.id))
    } else if (task.status === 'on_hold') {
      const timerStartedAt = now.toISOString()
      setTasks(prev => prev.map(t => t.id === task.id ? { ...t, status: 'in_progress', timer_started_at: timerStartedAt, isTimerActive: true } : t))
      await withSessionRetry(() => supabase.from('tasks').update({ status: 'in_progress', timer_started_at: timerStartedAt }).eq('id', task.id))
    }
  }

  // Map a task to its custom status (user_statuses) for icons; doneStatus is the user's "done" status.
  const statusOf = useCallback(task => statuses.find(s => s.id === statusIdOf(task, statuses)), [statuses])
  const doneStatus = statuses.find(s => s.legacy === 'done') || statuses.find(s => s.type === 'completed')

  // Completion moment: check pops for a beat, then the task moves to Done today.
  const liveTasks = useRef(tasks)
  useLayoutEffect(() => { liveTasks.current = tasks })
  const complete = useCallback(task => {
    const from = statusOf(task)
    const go = () => {
      setCompleting(c => { const n = { ...c }; delete n[task.id]; return n })
      const cur = liveTasks.current.find(t => t.id === task.id) || task
      actions.setStatus(cur, doneStatus || 'done')
      toast('Completed', { action: { label: 'Undo', onClick: () => actions.setStatus({ ...cur, status_id: doneStatus?.id, status: 'done', timer_started_at: null }, from || 'not_started') } })
    }
    if (!doneStatus || isReduced()) return go()
    clearTimeout(timers.current[task.id])
    setCompleting(c => ({ ...c, [task.id]: doneStatus }))
    // 420 ms lets the check-pop animation play before the row moves to Done today.
    timers.current[task.id] = setTimeout(go, 420)
  }, [actions, doneStatus, statusOf, toast])
  const reopen = useCallback(task => actions.setStatus(task, 'not_started'), [actions])

  function setSort(id) { setSortBy(id); localStorage.setItem('tracku_today_sort', id) }
  function setTag(id) { const v = tagFilter === id ? 'all' : id; setTagFilter(v); localStorage.setItem('tracku_today_tag', v) }
  function toggleFold(id) {
    setFolded(f => {
      const n = { ...f, [id]: !f[id] }
      if (id === 'done') localStorage.setItem('tracku_today_done_open', n.done ? '0' : '1')
      return n
    })
  }

  const matches = t => {
    if (priorityFilter === 'recurring') { if (!t.is_recurring) return false }
    else if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false
    if (tagFilter !== 'all' && !t.tags?.some(tag => tag.id === tagFilter)) return false
    return true
  }
  const filtered = tasks.filter(matches)
  const open = filtered.filter(t => t.status !== 'done' || completing[t.id])
  const active = open.filter(t => t.status === 'in_progress' || t.status === 'on_hold')
  // "Working on" card: the task with a running timer, else an on-hold task that has logged time.
  const now = active.find(t => t.timer_started_at) || active.find(t => t.status === 'on_hold' && t.time_spent_seconds) || null
  const sections = {
    in_progress: sortTaskList(active.filter(t => t !== now), sortBy),
    overdue:     sortTaskList(open.filter(t => !active.includes(t) && t.deadline && isBefore(new Date(t.deadline), today)), sortBy),
    due_today:   sortTaskList(open.filter(t => !active.includes(t) && t.deadline && isToday(new Date(t.deadline))), sortBy),
    done:        filtered.filter(t => doneToday(t) && !completing[t.id]).sort((a, b) => new Date(b.completed_at) - new Date(a.completed_at)),
  }
  const doneCount = sections.done.length
  const total = doneCount + sections.in_progress.length + sections.overdue.length + sections.due_today.length + (now ? 1 : 0)
  const openCount = total - doneCount
  const tagCounts = Object.fromEntries(allTags.map(tag => [tag.id, tasks.filter(t => t.status !== 'done' && t.tags?.some(x => x.id === tag.id) && (t.status === 'in_progress' || t.status === 'on_hold' || (t.deadline && new Date(t.deadline) <= endOfDay(today)))).length]))
  const displayActive = sortBy !== 'deadline' || priorityFilter !== 'all'

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-gray-500">Loading…</div>

  // layout="position": when a task leaves a section, the rest slide into the gap.
  const row = (t, overdue) => (
    <m.div key={t.id} layout="position" transition={spring.gentle}>
      <TodayRow task={t} status={statusOf(t)} overdue={overdue} completing={completing[t.id]}
        onOpen={onOpenStable} onComplete={complete} onReopen={reopen} actions={actions} />
    </m.div>
  )

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <PageHeader title="Today" sub={format(new Date(), 'EEE, MMM d')} count={openCount} actionLabel="New task"
        onAction={() => { setFolded(f => ({ ...f, due_today: false })); requestAnimationFrame(() => addInputRef.current?.focus()) }} />

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-3 md:px-6 pt-4 pb-28 md:pb-12">

          <WeekStrip tasks={tasks} />

          {/* Progress */}
          <div className="flex items-center gap-3 px-1 mb-3 text-[12.5px] text-gray-500 dark:text-gray-400 tabular-nums">
            <span className="whitespace-nowrap">{doneCount} of {total} done</span>
            <span className="flex-1 h-1 rounded-full bg-gray-100 dark:bg-white/10 overflow-hidden">
              <span className="block h-full rounded-full bg-accent-600 dark:bg-accent-400 transition-[width] duration-500 ease-out" style={{ width: `${total ? (doneCount / total) * 100 : 0}%` }} />
            </span>
          </div>

          {/* Tag chips + Display */}
          <div className="flex items-center gap-1.5 mb-4">
            <div className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [mask-image:linear-gradient(to_right,#000_calc(100%-24px),transparent)]">
              {[{ id: 'all', name: 'All' }, ...allTags].map(tag => {
                const on = tagFilter === tag.id
                return (
                  <button key={tag.id} type="button" onClick={() => setTag(tag.id)} aria-pressed={on}
                    className={clsx('shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-meta font-medium whitespace-nowrap transition-colors',
                      on ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-gray-900 dark:border-white' : 'bg-white dark:bg-white/5 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20')}>
                    {tag.color && <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />}
                    {tag.name}
                    {tag.id !== 'all' && <span className={clsx('tabular-nums text-[11px]', on ? 'opacity-70' : 'text-gray-500 dark:text-gray-400')}>{tagCounts[tag.id] || 0}</span>}
                  </button>
                )
              })}
            </div>
            <div className="relative shrink-0">
              <button type="button" onClick={() => setDisplayOpen(o => !o)} aria-label="Display options"
                className={clsx('inline-flex items-center gap-1.5 h-8 px-2.5 md:px-3 rounded-full border text-meta font-medium transition-colors',
                  displayActive ? 'border-accent-300 text-accent-700 bg-accent-50 dark:border-accent-700 dark:text-accent-300 dark:bg-accent-900/20' : 'border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:border-gray-300')}>
                <SlidersHorizontal size={13} /><span className="hidden sm:inline">Display</span>
              </button>
              <Popover open={displayOpen} onClose={() => setDisplayOpen(false)} className="absolute right-0 top-full mt-1.5 z-50 w-56 bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 rounded-xl shadow-lg p-1.5 text-meta">
                <p className="px-2 pt-1 pb-0.5 text-[11px] text-gray-500">Sort by</p>
                {SORT_OPTS.map(o => (
                  <button key={o.id} type="button" onClick={() => setSort(o.id)} className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 text-gray-800 dark:text-gray-100">
                    {o.label}{sortBy === o.id && <Check size={13} className="text-accent-600 dark:text-accent-400" />}
                  </button>
                ))}
                <p className="px-2 pt-2 pb-0.5 text-[11px] text-gray-500">Show</p>
                {FILTER_OPTS.map(o => (
                  <button key={o.id} type="button" onClick={() => setPriorityFilter(o.id)} className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 text-gray-800 dark:text-gray-100">
                    {o.label}{priorityFilter === o.id && <Check size={13} className="text-accent-600 dark:text-accent-400" />}
                  </button>
                ))}
              </Popover>
            </div>
          </div>

          {/* Working on */}
          {now && (
            <div className="mb-5 rounded-2xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.03] px-4 py-3.5 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 items-center">
              <span className={clsx('flex items-center gap-1.5 text-[11.5px] font-semibold', now.timer_started_at ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500')}>
                <span className={clsx('w-1.5 h-1.5 rounded-full', now.timer_started_at ? 'bg-amber-500 animate-pulse' : 'bg-gray-400')} />
                {now.timer_started_at ? 'Working on' : 'On hold'}
              </span>
              <span className={clsx('row-span-2 text-[24px] md:text-[26px] font-semibold tracking-tight tabular-nums', now.timer_started_at ? 'text-gray-900 dark:text-white' : 'text-gray-500')}><Clock task={now} /></span>
              <button type="button" onClick={() => onOpenStable(now)} className="text-left text-[15px] md:text-[16px] font-semibold text-gray-900 dark:text-white leading-snug min-w-0 break-words hover:underline decoration-gray-300 underline-offset-2">{now.title}</button>
              <div className="col-span-2 flex gap-2 mt-2">
                <button type="button" onClick={() => holdRef.current(now)} className="btn-secondary inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-meta font-medium text-gray-700 dark:text-gray-200 hover:border-gray-300 active:scale-95">
                  {now.timer_started_at ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Resume</>}
                </button>
                <button type="button" onClick={() => complete(now)} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-meta font-medium text-gray-700 dark:text-gray-200 hover:border-gray-300 active:scale-95">
                  <Check size={13} /> Done
                </button>
              </div>
            </div>
          )}

          {sections.in_progress.length > 0 && (
            <Section label="In progress" count={sections.in_progress.length} folded={folded.in_progress} onFold={() => toggleFold('in_progress')}>
              {sections.in_progress.map(t => row(t))}
            </Section>
          )}
          {sections.overdue.length > 0 && (
            <Section label="Overdue" tone="red" count={sections.overdue.length} folded={folded.overdue} onFold={() => toggleFold('overdue')}>
              {sections.overdue.map(t => row(t, true))}
            </Section>
          )}
          <Section label="Due today" count={sections.due_today.length} folded={folded.due_today} onFold={() => toggleFold('due_today')}>
            {sections.due_today.map(t => row(t))}
            <label className="flex items-center gap-2.5 px-1.5 md:px-1 py-2.5 text-body text-gray-500 cursor-text">
              <Plus size={16} className="w-[22px] shrink-0" />
              <input ref={addInputRef} value={newTitle} onChange={e => setNewTitle(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddTask() } if (e.key === 'Escape') { setNewTitle(''); e.currentTarget.blur() } }}
                placeholder="Add a task for today" enterKeyHint="done"
                className="flex-1 min-w-0 bg-transparent outline-none text-[16px] md:text-body text-gray-900 dark:text-white placeholder-gray-500" />
            </label>
          </Section>
          <TodayRoutines session={session} />
          {doneCount > 0 && (
            <Section label="Done today" count={doneCount} folded={folded.done} onFold={() => toggleFold('done')}>
              {sections.done.map(t => row(t))}
            </Section>
          )}

          {openCount === 0 && (
            <div className="text-center py-10">
              <p className="text-body font-semibold text-gray-900 dark:text-white">{tagFilter !== 'all' || priorityFilter !== 'all' ? 'Nothing matches these filters' : 'All clear for today'}</p>
              <p className="text-meta text-gray-500 mt-1">{tagFilter !== 'all' || priorityFilter !== 'all' ? 'Try All, or change Display.' : 'Nothing due or in progress.'}</p>
            </div>
          )}
        </div>
      </div>

      {editingTask && (
        <TaskModal
          task={editingTask}
          allTags={allTags}
          onClose={handleModalClose}
          onTaskUpdate={handleTaskUpdate}
          onArchive={id => { setTasks(prev => prev.filter(t => t.id !== id)); setEditingTask(null) }}
        />
      )}
    </div>
  )
}
