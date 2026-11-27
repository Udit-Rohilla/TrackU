import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { format, isToday, isBefore, endOfDay } from 'date-fns'
import clsx from 'clsx'
import Popover from '../components/ui/Popover'
import { supabase, recoverSession, withSessionRetry } from '../lib/supabase'
import { computeTimeLogged } from '../lib/time'
import { TaskCardDisplay } from '../components/board/TaskCard'
import TaskModal from '../components/tasks/TaskModal'
import { useToast } from '../components/ui/toastContext'
import { useToday } from '../hooks/useToday'
import SwipeCard from '../components/ui/SwipeCard'
import TaskMenu from '../components/board/TaskMenu'
import { useTaskActions } from '../hooks/useTaskActions'
import { useOnResume } from '../hooks/useOnResume'
import { subscribeTasks, isNewer } from '../lib/realtimeBatch'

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

const SECTIONS = [
  { id: 'in_progress', label: 'In Progress', dot: 'bg-amber-400', emptyText: 'Nothing in progress' },
  { id: 'due_today',   label: 'Due Today',   dot: 'bg-blue-400',  emptyText: null },
  { id: 'overdue',     label: 'Overdue',     dot: 'bg-red-500',   emptyText: null },
]

const SORT_OPTS = [
  { id: 'deadline',        label: 'Deadline' },
  { id: 'priority',        label: 'Priority' },
  { id: 'title',           label: 'Name' },
  { id: 'created_at_asc',  label: 'Date created ↑' },
  { id: 'created_at_desc', label: 'Date created ↓' },
]

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 }

const FILTER_OPTS = [
  { id: 'all',       label: 'All' },
  { id: 'urgent',    label: 'Urgent' },
  { id: 'high',      label: 'High' },
  { id: 'medium',    label: 'Medium' },
  { id: 'low',       label: 'Low' },
  { id: 'recurring', label: 'Recurring' },
]

function sortTaskList(list, sortBy) {
  if (sortBy === 'deadline') {
    return [...list].sort((a, b) => {
      if (!a.deadline && !b.deadline) return 0
      if (!a.deadline) return 1
      if (!b.deadline) return -1
      return new Date(a.deadline) - new Date(b.deadline)
    })
  }
  if (sortBy === 'priority') {
    return [...list].sort((a, b) =>
      (PRIORITY_RANK[a.priority] ?? 4) - (PRIORITY_RANK[b.priority] ?? 4)
    )
  }
  if (sortBy === 'title') {
    return [...list].sort((a, b) => a.title.localeCompare(b.title))
  }
  if (sortBy === 'created_at_asc')  return [...list].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
  if (sortBy === 'created_at_desc') return [...list].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
  return list
}

// Memoised row: re-renders only when its own task changes.
const TodayCard = memo(function TodayCard({ task, onOpen, onHold, actions }) {
  return (
    <SwipeCard
      onSwipeRight={task.status !== 'done' ? () => actions.setStatus(task, 'done') : null}
      onDelete={() => actions.remove(task)}
      menu={close => <TaskMenu task={task} actions={actions} close={close} />}
    >
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(task)}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(task) } }}
      className="cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
    >
      {/* The display only shows the hold button for in-progress / on-hold tasks. */}
      <TaskCardDisplay task={task} onHold={onHold} />
    </div>
    </SwipeCard>
  )
})

export default function TodayPage({ session }) {
  const [tasks, setTasks]               = useState([])
  const [allTags, setAllTags]           = useState([])
  const [loading, setLoading]           = useState(true)
  const [editingTask, setEditingTask]   = useState(null)
  const [searchQuery, setSearchQuery]   = useState('')
  const [addingTask, setAddingTask]     = useState(false)
  const [newTitle, setNewTitle]         = useState('')
  const [sortBy, setSortBy]             = useState(() => localStorage.getItem('tracku_today_sort') || 'deadline')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [tagFilter, setTagFilter]       = useState(() => localStorage.getItem('tracku_today_tag') || 'all')
  const [sortOpen, setSortOpen]         = useState(false)
  const [filterOpen, setFilterOpen]     = useState(false)
  const addInputRef = useRef(null)
  const addingRef   = useRef(false)
  const fetchSeq    = useRef(0)
  const toast = useToast()
  const today = useToday()                 // re-renders sections at midnight
  useOnResume(() => fetchData())           // realtime drops while backgrounded

  // A saved tag filter for a tag that no longer exists would hide everything.
  useEffect(() => {
    if (!loading && tagFilter !== 'all' && !allTags.some(t => t.id === tagFilter)) setTagFilter('all')
  }, [loading, allTags, tagFilter])

  useEffect(() => { if (addingTask) addInputRef.current?.focus() }, [addingTask])

  // Running timers tick inside their own <LiveTimer>, not by re-rendering the page.
  useEffect(() => { fetchData() }, [])

  // Stable handlers so memoised cards don't re-render on every page render.
  const holdRef = useRef(null)
  useLayoutEffect(() => { holdRef.current = task => handleToggleHold(task) })
  const onHoldStable = useCallback(task => holdRef.current(task), [])
  const onOpenStable = useCallback(task => setEditingTask(task), [])
  const actions = useTaskActions({ setTasks, onOpen: onOpenStable })

  useEffect(() => {
    return subscribeTasks('today-tasks-realtime', session.user.id, {
      onRows: rows => setTasks(prev => {
        let next = prev
        for (const row of rows) {
          if (row.archived || row.status === 'done') { next = next.filter(t => t.id !== row.id); continue }
          const [normalized] = normalizeTasks([row])
          // Added if new here (e.g. reopened from Done on another device).
          next = next.some(t => t.id === normalized.id)
            ? next.map(t => t.id === normalized.id && isNewer(normalized, t) ? normalized : t)
            : [...next, normalized]
        }
        return next
      }),
      onDelete: id => setTasks(prev => prev.filter(t => t.id !== id)),
    })
  }, [session.user.id])

  async function fetchData() {
    const reqId = ++fetchSeq.current
    const [{ data: taskData }, { data: tagData }] = await Promise.all([
      supabase
        .from('tasks')
        .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
        .eq('user_id', session.user.id)
        .neq('status', 'done')
        .order('deadline', { ascending: true, nullsLast: true }),
      supabase.from('tags').select('*').order('position', { ascending: true, nullsFirst: false }).order('name'),
    ])
    if (reqId !== fetchSeq.current) return      // a newer fetch is on its way
    setTasks(normalizeTasks((taskData || []).filter(t => t.archived !== true)))
    setAllTags(tagData || [])
    setLoading(false)
  }

  async function handleAddTask() {
    const title = newTitle.trim()
    if (!title) { setAddingTask(false); return }
    // Enter and the keyboard-dismiss blur can both fire — only one insert.
    if (addingRef.current) return
    addingRef.current = true
    setNewTitle('')
    const colTasks = tasks.filter(t => t.status === 'not_started')
    const minPos   = colTasks.length ? Math.min(...colTasks.map(t => t.position ?? 0)) : 0
    const position = minPos - 1000
    const payload = { user_id: session.user.id, title, status: 'not_started', position, deadline: endOfDay(new Date()).toISOString() }
    const sel = '*, task_tags(tags(id, name, color)), subtasks(id, is_done)'
    let { data, error } = await supabase.from('tasks').insert(payload).select(sel).single()
    if (error) {
      // Likely an expired token after the PWA resumed — refresh and retry once.
      await recoverSession()
      ;({ data, error } = await supabase.from('tasks').insert(payload).select(sel).single())
    }
    addingRef.current = false
    if (!data) {
      setNewTitle(title)   // give the text back so nothing is lost
      toast("Couldn't add the task — check your connection", { tone: 'error' })
      return
    }
    const [created] = normalizeTasks([data])
    setTasks(prev => prev.some(t => t.id === created.id) ? prev : [created, ...prev])
    setAddingTask(false)
  }

  function handleTaskUpdate(updatedRaw) {
    const [normalized] = normalizeTasks([updatedRaw])
    setTasks(prev => prev.map(t => t.id === normalized.id ? { ...t, ...normalized } : t))
    // The modal always sends task_tags, so normalized tags are authoritative (even when empty).
    setEditingTask(prev => (prev ? { ...prev, ...normalized } : prev))
  }

  async function handleModalClose() {
    const taskId = editingTask?.id
    setEditingTask(null)
    if (!taskId) return
    const { data } = await supabase
      .from('tasks')
      .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
      .eq('id', taskId).single()
    if (data) {
      const [normalized] = normalizeTasks([data])
      if (normalized.status === 'done') {
        setTasks(prev => prev.filter(t => t.id !== taskId))
      } else {
        setTasks(prev => prev.map(t => t.id === normalized.id ? normalized : t))
      }
    }
  }

  async function handleToggleHold(task) {
    const now = new Date()
    if (task.status === 'in_progress') {
      const secs = task.timer_started_at
        ? Math.max(0, Math.floor((now - new Date(task.timer_started_at)) / 1000))
        : 0
      const newTimeSecs = (task.time_spent_seconds || 0) + secs
      setTasks(prev => prev.map(t => t.id === task.id ? {
        ...t,
        status: 'on_hold',
        timer_started_at: null,
        isTimerActive: false,
        time_spent_seconds: newTimeSecs,
        timeLoggedMs: newTimeSecs * 1000,
      } : t))
      if (task.timer_started_at) {
        supabase.from('time_logs').insert({
          task_id: task.id, user_id: task.user_id,
          started_at: task.timer_started_at, ended_at: now.toISOString(),
          duration_seconds: secs,
        })
      }
      await withSessionRetry(() => supabase.from('tasks').update({
        status: 'on_hold',
        timer_started_at: null,
        time_spent_seconds: newTimeSecs,
      }).eq('id', task.id))
    } else if (task.status === 'on_hold') {
      const timerStartedAt = now.toISOString()
      setTasks(prev => prev.map(t => t.id === task.id ? {
        ...t,
        status: 'in_progress',
        timer_started_at: timerStartedAt,
        isTimerActive: true,
      } : t))
      await withSessionRetry(() => supabase.from('tasks').update({
        status: 'in_progress',
        timer_started_at: timerStartedAt,
      }).eq('id', task.id))
    }
  }

  function handleSortChange(id) {
    setSortBy(id)
    localStorage.setItem('tracku_today_sort', id)
  }

  function handleTagFilterChange(id) {
    setTagFilter(id)
    localStorage.setItem('tracku_today_tag', id)
  }

  // `today` comes from useToday() so the sections roll over at midnight.

  const filtered = tasks.filter(t => {
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      const match = t.title.toLowerCase().includes(q) ||
        t.tags?.some(tag => tag.name.toLowerCase().includes(q)) ||
        t.notes?.toLowerCase().includes(q)
      if (!match) return false
    }
    if (priorityFilter === 'recurring') { if (!t.is_recurring) return false }
    else if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false
    if (tagFilter !== 'all' && !t.tags?.some(tag => tag.id === tagFilter)) return false
    return true
  })

  const sections = {
    in_progress: sortTaskList(filtered.filter(t => t.status === 'in_progress' || t.status === 'on_hold'), sortBy),
    due_today:   sortTaskList(filtered.filter(t => t.status !== 'in_progress' && t.status !== 'on_hold' && t.deadline && isToday(new Date(t.deadline))), sortBy),
    overdue:     sortTaskList(filtered.filter(t => t.status !== 'in_progress' && t.status !== 'on_hold' && t.deadline && isBefore(new Date(t.deadline), today)), sortBy),
  }

  const totalCount = sections.in_progress.length + sections.due_today.length + sections.overdue.length
  const sortActive   = sortBy !== 'deadline'
  const filterActive = priorityFilter !== 'all'

  if (loading) return (
    <div className="flex items-center justify-center h-full text-sm text-gray-400">Loading…</div>
  )

  return (
    <div className="flex flex-col h-full overflow-hidden">

      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 md:px-6 py-3.5 border-b border-gray-100 dark:border-gray-800 shrink-0">
        <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
          <h1 className="text-title text-gray-900 dark:text-white">Today</h1>
          <span className="hidden sm:inline text-xs text-gray-400 dark:text-gray-500 font-medium whitespace-nowrap">{format(new Date(), 'MMM d')}</span>
          <span className="text-xs bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 px-2 py-0.5 rounded-full font-medium whitespace-nowrap tabular-nums">
            {totalCount} {totalCount === 1 ? 'task' : 'tasks'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative min-w-0">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-xs pointer-events-none">⌕</span>
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search…"
              className={`pl-7 ${searchQuery ? 'pr-8' : 'pr-2.5'} py-1.5 text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg outline-none focus:border-accent-400 text-gray-900 dark:text-white placeholder-gray-400 w-[6.5rem] focus:w-36 transition-[width] md:w-40 md:focus:w-52`}
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} className="absolute right-0.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-600 text-xs" aria-label="Clear search">✕</button>
            )}
          </div>
          <button
            onClick={() => setAddingTask(true)}
            className="btn-primary whitespace-nowrap"
          ><span className="md:hidden">+ New</span><span className="hidden md:inline">+ New Task</span></button>
        </div>
      </div>

      {/* Tag + control strip */}
      <div className="flex items-center border-b border-gray-100 dark:border-gray-800 shrink-0">
        {/* Tag tabs — scrollable */}
        <div className="flex items-center flex-1 overflow-x-auto min-w-0" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
          <div className="flex items-center px-6 min-w-max">
            <button
              onClick={() => handleTagFilterChange('all')}
              className={clsx(
                'px-3 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 -mb-px transition-all duration-200',
                tagFilter === 'all'
                  ? 'border-accent-600 text-accent-600 dark:text-accent-400'
                  : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200',
              )}
            >All</button>
            {allTags.map(tag => (
              <button
                key={tag.id}
                onClick={() => handleTagFilterChange(tag.id)}
                className={clsx(
                  'px-3 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 -mb-px transition-all duration-200',
                  tagFilter === tag.id
                    ? 'border-accent-600 text-accent-600 dark:text-accent-400'
                    : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200',
                )}
              >
                <span className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle" style={{ backgroundColor: tag.color }} />
                {tag.name}
              </button>
            ))}
          </div>
        </div>

        {/* Sort + Filter buttons — fixed right */}
        <div className="flex items-center gap-1.5 px-3 py-2 shrink-0 border-l border-gray-100 dark:border-gray-800">

          {/* Sort dropdown */}
          <div className="relative">
            <button
              onClick={() => { setSortOpen(o => !o); setFilterOpen(false) }}
              className={clsx(
                'flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border font-medium transition-all',
                sortActive
                  ? 'border-accent-200 text-accent-600 bg-accent-50 dark:border-accent-800 dark:text-accent-400 dark:bg-accent-900/20'
                  : 'border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400 hover:border-gray-300 hover:text-gray-600 dark:hover:border-gray-600 dark:hover:text-gray-300',
              )}
            >
              <span>↕</span>
              <span>Sort{sortActive ? ` · ${SORT_OPTS.find(o => o.id === sortBy)?.label}` : ''}</span>
            </button>
            <Popover open={sortOpen} onClose={() => setSortOpen(false)} className="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 rounded-xl shadow-lg py-1 min-w-[152px]">
                {SORT_OPTS.map(o => (
                  <button
                    key={o.id}
                    onClick={() => { handleSortChange(o.id); setSortOpen(false) }}
                    className={clsx(
                      'w-full text-left flex items-center gap-2 px-3 py-2 text-xs transition-colors',
                      sortBy === o.id
                        ? 'text-accent-600 dark:text-accent-400 font-medium'
                        : 'text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800',
                    )}
                  >
                    <span className={clsx('w-3 text-center', sortBy === o.id ? 'text-accent-600 dark:text-accent-400' : 'opacity-0')}>✓</span>
                    {o.label}
                  </button>
                ))}
            </Popover>
          </div>

          {/* Filter (priority) dropdown */}
          <div className="relative">
            <button
              onClick={() => { setFilterOpen(o => !o); setSortOpen(false) }}
              className={clsx(
                'flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border font-medium transition-all',
                filterActive
                  ? 'border-accent-200 text-accent-600 bg-accent-50 dark:border-accent-800 dark:text-accent-400 dark:bg-accent-900/20'
                  : 'border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400 hover:border-gray-300 hover:text-gray-600 dark:hover:border-gray-600 dark:hover:text-gray-300',
              )}
            >
              <span>⊟</span>
              <span>Filter{filterActive ? ` · ${FILTER_OPTS.find(o => o.id === priorityFilter)?.label}` : ''}</span>
            </button>
            <Popover open={filterOpen} onClose={() => setFilterOpen(false)} className="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 rounded-xl shadow-lg py-1 min-w-[152px]">
                {FILTER_OPTS.map(o => (
                  <button
                    key={o.id}
                    onClick={() => { setPriorityFilter(o.id); setFilterOpen(false) }}
                    className={clsx(
                      'w-full text-left flex items-center gap-2 px-3 py-2 text-xs transition-colors',
                      priorityFilter === o.id
                        ? 'text-accent-600 dark:text-accent-400 font-medium'
                        : 'text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800',
                    )}
                  >
                    <span className={clsx('w-3 text-center', priorityFilter === o.id ? 'text-accent-600 dark:text-accent-400' : 'opacity-0')}>✓</span>
                    {o.label}
                  </button>
                ))}
            </Popover>
          </div>

        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="max-w-2xl mx-auto space-y-8">

          {addingTask && (
            <div className="animate-fade-up bg-white dark:bg-gray-800 rounded-xl border-2 border-accent-300 dark:border-accent-700 px-4 py-3 shadow-sm">
              <input
                ref={addInputRef}
                value={newTitle}
                onChange={e => setNewTitle(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleAddTask()
                  if (e.key === 'Escape') { setNewTitle(''); setAddingTask(false) }
                }}
                onBlur={() => { if (newTitle.trim()) handleAddTask(); else { setNewTitle(''); setAddingTask(false) } }}
                placeholder="Task title…"
                className="w-full text-sm bg-transparent text-gray-900 dark:text-white outline-none placeholder-gray-300 dark:placeholder-gray-600"
              />
              <p className="text-xs text-gray-300 dark:text-gray-600 mt-1.5">↵ Add · Esc Cancel · Deadline set to today</p>
            </div>
          )}

          {totalCount === 0 && !addingTask ? (
            <div className="flex flex-col items-center justify-center h-64 gap-2">
              <div className="text-2xl">✦</div>
              <p className="text-sm font-medium text-gray-500 dark:text-gray-400">
                {searchQuery || filterActive || tagFilter !== 'all' ? 'No tasks match your filters' : "You're all caught up"}
              </p>
              <p className="text-xs text-gray-300 dark:text-gray-600">
                {!searchQuery && !filterActive && tagFilter === 'all' && 'Nothing in progress or due today'}
              </p>
            </div>
          ) : (
            SECTIONS.map(section => {
              const sectionTasks = sections[section.id]
              if (sectionTasks.length === 0 && !section.emptyText) return null
              return (
                <div key={section.id}>
                  <div className="flex items-center gap-2 mb-3">
                    <span className={clsx('w-2 h-2 rounded-full shrink-0', section.dot)} />
                    <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                      {section.label}
                    </span>
                    <span className="text-xs text-gray-300 dark:text-gray-600 tabular-nums">{sectionTasks.length}</span>
                  </div>
                  {sectionTasks.length === 0 ? (
                    <p className="text-xs text-gray-300 dark:text-gray-700 pl-4">{section.emptyText}</p>
                  ) : (
                    <div className="space-y-2">
                      {sectionTasks.map(task => (
                        <TodayCard key={task.id} task={task} onOpen={onOpenStable} onHold={onHoldStable} actions={actions} />
                      ))}
                    </div>
                  )}
                </div>
              )
            })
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
