// Board page (/board): the Kanban view, one column per user status.
// Loads tasks once, then stays live via Supabase realtime (lib/realtimeBatch).
// Writes are optimistic; DB triggers keep tasks.status/status_id in sync, set
// completed_at and log task_activity. Board rules mirror the iOS app (../TrackU-iOS).
import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { createPortal } from 'react-dom'
import {
  DndContext, DragOverlay, closestCenter, pointerWithin, rectIntersection,
  PointerSensor, TouchSensor, useSensor, useSensors,
  defaultDropAnimationSideEffects, MeasuringStrategy, useDroppable,
} from '@dnd-kit/core'
import { StatusIcon } from '../components/board/StatusMenu'
import { arrayMove } from '@dnd-kit/sortable'
import clsx from 'clsx'
import PageHeader from '../components/ui/PageHeader'
import Popover from '../components/ui/Popover'
import * as m from 'motion/react-m'
import { animate } from 'motion'
import { spring } from '../lib/motion'
import { supabase, withSessionRetry, touchTask } from '../lib/supabase'
import { computeTimeLogged, doneAt } from '../lib/time'
import KanbanColumn from '../components/board/KanbanColumn'
import { TaskCardDisplay } from '../components/board/TaskCard'
import TaskModal from '../components/tasks/LazyTaskModal'
import { useToast } from '../components/ui/toastContext'
import { useTaskActions, TaskActionsProvider } from '../hooks/useTaskActions'
import { useOnResume } from '../hooks/useOnResume'
import { subscribeTasks, isNewer } from '../lib/realtimeBatch'
import { useTick } from '../hooks/useTick'
import SortableTagStrip from '../components/board/SortableTagStrip'
import ColumnTabs from '../components/board/ColumnTabs'
import { useStatuses } from '../hooks/useStatuses'
import { statusIdOf, statusPatch, legacyOf, isClosed } from '../lib/statuses'
import { mergeTasks, syncTasks, taskPageSize } from '../lib/taskSync'


const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }
const FILTER_OPTS = [
  { id: 'all',       label: 'All' },
  { id: 'urgent',    label: 'Urgent' },
  { id: 'high',      label: 'High' },
  { id: 'medium',    label: 'Medium' },
  { id: 'low',       label: 'Low' },
  { id: 'recurring', label: 'Recurring' },
]
const SORT_OPTS = [
  { id: 'position',        label: 'Custom order' },
  { id: 'priority',        label: 'Priority' },
  { id: 'deadline',        label: 'Deadline' },
  { id: 'created_at_asc',  label: 'Date created ↑' },
  { id: 'created_at_desc', label: 'Date created ↓' },
]

// Flattens a task row (with joined task_tags + subtasks) into the card shape:
// tags[], subtask counts, total logged time and a running-timer flag.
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

// Board page. Props: session (Supabase auth session; its user id scopes queries).
export default function BoardPage({ session }) {
  return <AccountBoard key={session.user.id} session={session} />
}

function AccountBoard({ session }) {
  const toast = useToast()
  const nowMinute = useTick(60_000)
  const [board, setBoard] = useState(() => ({ owner: session.user.id, rows: [], cursor: null }))
  const tasks = board.rows
  const setTasks = useCallback(update => setBoard(current => {
    const rows = typeof update === 'function' ? update(current.rows) : update
    return rows === current.rows ? current : { ...current, rows }
  }), [])
  const [allTags, setAllTags]           = useState([])
  const [activeFilter, setActiveFilter] = useState(() => localStorage.getItem('tracku_board_default') || 'all')
  const [sortBy, setSortBy]             = useState(() => localStorage.getItem('tracku_board_sort') || 'position')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [filterKey, setFilterKey]       = useState(0)
  const [sortOpen, setSortOpen]         = useState(false)
  const [filterOpen, setFilterOpen]     = useState(false)
  const searchQuery = ''   // page search moved to ⌘K (header search button)
  const [activeTask, setActiveTask]     = useState(null)
  const [dragWidth, setDragWidth] = useState(null)
  const [dropIndicator, setDropIndicator] = useState(null)
  // { colId, beforeId? } — line above beforeId; or { colId, atEnd } — line at bottom
  const [addingToColumn, setAddingToColumn] = useState(null)
  const [editingTask, setEditingTask]   = useState(null)
  const [loading, setLoading]           = useState(true)
  const [newTag, setNewTag]             = useState(null)
  const tasksRef       = useRef(tasks)
  const syncRequest = useRef(null)
  const indicatorRef   = useRef(null)
  const newTagInputRef = useRef(null)
  const pointerY       = useRef(null)   // live cursor Y during a drag
  const columnsRef     = useRef(null)   // phone column pager
  // Statuses = columns (v2). colOf maps a task to its column; refs let the
  // memoised collision detector see the current statuses.
  const { statuses } = useStatuses(session.user.id)
  const colOf = useCallback(t => statusIdOf(t, statuses), [statuses])
  const colIdsRef = useRef(new Set())
  const colOfRef  = useRef(colOf)
  colOfRef.current = colOf
  const firstOpenId = (statuses.find(st => st.type === 'unstarted') || statuses.find(st => !isClosed(st)) || statuses[0]).id

  const isTouchDevice = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  const sensors = useSensors(
    ...( isTouchDevice
      // Press-and-hold to start a drag so a normal swipe still scrolls the list.
      // A finger is reported through the same pointerCoordinates, so the cursor
      // tracking + drop precision work identically to desktop.
      ? [useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } })]
      : [useSensor(PointerSensor, { activationConstraint: { distance: 8 } })]
    ),
  )

  // Drop: the card glides into its slot with a little settle, and the lift
  // (scale + tilt) springs back down at the same time.
  const dropAnimation = {
    duration: 320,
    easing: 'cubic-bezier(0.2, 1.2, 0.4, 1)',
    sideEffects: args => {
      const cleanup = defaultDropAnimationSideEffects({ styles: { active: { opacity: '0.3' } } })(args)
      const lifted = args.dragOverlay.node.querySelector('[data-lift]')
      if (lifted) animate(lifted, { scale: 1, rotate: 0 }, spring.snappy)
      return cleanup
    },
  }

  useEffect(() => { tasksRef.current = tasks }, [tasks])

  // Deep links from the ⌘K palette / Dashboard: ?task=<id> opens a task,
  // ?new=<title> quick-creates one in Not Started.
  const [searchParams, setSearchParams] = useSearchParams()
  const handledParams = useRef('')
  useEffect(() => {
    if (loading) return
    const key = searchParams.toString()
    if (!key) { handledParams.current = ''; return }   // params cleared → allow the same link again
    if (handledParams.current === key) return
    handledParams.current = key
    const taskId = searchParams.get('task')
    const newTitle = searchParams.get('new')
    if (taskId) {
      const t = tasks.find(t => t.id === taskId)
      if (t) setEditingTask(t)
    } else if (newTitle?.trim()) {
      handleAddTask(firstOpenId, newTitle.trim())
    } else if (searchParams.get('add')) {
      setAddingToColumn(firstOpenId)
    }
    setSearchParams({}, { replace: true })
  }, [loading, searchParams])
  useEffect(() => {
    fetchTasks()
    fetchTags()
    return () => syncRequest.current?.abort()
  }, [])
  // Realtime drops while an iPhone PWA is backgrounded — resync on return.
  useOnResume(() => fetchTasks())

  // Realtime sync — picks up changes made on other devices/sessions
  useEffect(() => {
    // Realtime sync — picks up changes from other devices; refetches changed
    // rows in batches (with tags + subtask counts).
    return subscribeTasks('tasks-realtime', session.user.id, {
      onRows: rows => setTasks(prev => {
        let next = prev
        for (const row of rows) {
          if (row.archived) { next = next.filter(t => t.id !== row.id); continue }
          const [normalized] = normalizeTasks([row])
          next = next.some(t => t.id === normalized.id)
            ? next.map(t => t.id === normalized.id && isNewer(normalized, t) ? normalized : t)
            : [normalized, ...next]
        }
        return next
      }),
      onDelete: id => setTasks(prev => prev.filter(t => t.id !== id)),
    })
  }, [session.user.id, setTasks])

  // Running timers tick inside their own <LiveTimer>; the board doesn't re-render per second.
  // Stable callbacks so memoised cards skip re-rendering when the board does.
  const holdRef = useRef(null)
  useLayoutEffect(() => { holdRef.current = task => handleToggleHold(task) })
  const onHoldStable = useCallback(task => holdRef.current(task), [])
  const taskActions = useTaskActions({ setTasks, onOpen: setEditingTask })

  // Reminders (due soon / overdue / recurring) are sent by the server — see
  // supabase/functions/send-reminders — so they arrive with the app closed
  // and never twice from two devices.

  // First load and app resume read only changed task IDs after the owner cursor.
  async function fetchTasks() {
    const owner = session.user.id
    syncRequest.current?.abort()
    const request = new AbortController()
    syncRequest.current = request
    const { signal } = request
    const before = board
    const list = () => supabase.from('tasks')
      .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
      .eq('user_id', owner).eq('archived', false)
    try {
      const result = await syncTasks({
        owner, before, signal,
        changes: async after => {
          const { data, error } = await supabase.rpc('tasks_sync_changes', {
            p_expected_owner: owner, p_after_revision: after, p_limit: taskPageSize,
          }).abortSignal(signal)
          if (error) throw error
          return data
        },
        fetchRows: async ids => {
          const { data, error } = await list().in('id', ids).abortSignal(signal)
          if (error) throw error
          return data || []
        },
        fullPage: async from => {
          const { data, error } = await list().order('id').range(from, from + taskPageSize - 1).abortSignal(signal)
          if (error) throw error
          return data || []
        },
      })
      if (signal.aborted) return
      const pull = { ...result, rows: normalizeTasks(result.rows) }
      setBoard(current => mergeTasks(before, current, pull))
    } catch {
      if (!signal.aborted) toast("Couldn't refresh tasks. Try again when connected.", { tone: 'error' })
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }

  // Loads tags in strip order; resets the saved default filter if that tag is gone.
  async function fetchTags() {
    const { data } = await supabase.from('tags').select('*')
      .order('position', { ascending: true, nullsFirst: false })
      .order('name')
    const tags = data || []
    setAllTags(tags)
    const saved = localStorage.getItem('tracku_board_default')
    if (saved && saved !== 'all' && !tags.find(t => t.id === saved)) {
      setActiveFilter('all')
      localStorage.setItem('tracku_board_default', 'all')
    }
  }

  // Saves the new tag order as positions 100, 200, ... (one update per tag, errors ignored).
  async function handleTagsReorder(reordered) {
    setAllTags(reordered)
    await Promise.all(reordered.map((tag, i) =>
      supabase.from('tags').update({ position: (i + 1) * 100 }).eq('id', tag.id)
    ))
  }

  async function handleCreateTag() {
    const name = newTag?.name?.trim()
    if (!name) { setNewTag(null); return }
    const color = newTag.color || '#7C3AED'
    const { data } = await supabase.from('tags').insert({ name, color, user_id: session.user.id }).select().single()
    if (data) setAllTags(prev => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)))
    setNewTag(null)
  }

  // Called by TaskModal after each save; merges the row into the board and the open modal.
  function handleTaskUpdate(updatedRaw) {
    const [normalized] = normalizeTasks([updatedRaw])
    setTasks(prev => prev.map(t => t.id === normalized.id ? { ...t, ...normalized } : t))
    // Every caller passes task_tags (DB row or the modal's optimistic tag list),
    // so the normalized tags are authoritative — including "no tags".
    setEditingTask(prev => (prev ? { ...prev, ...normalized } : prev))
  }

  // On close, refetch the task so its card shows final tags and subtask counts.
  async function handleModalClose() {
    const taskId = editingTask?.id
    setEditingTask(null)
    if (!taskId) return
    const { data } = await supabase.from('tasks').select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)').eq('id', taskId).single()
    if (data) {
      const [normalized] = normalizeTasks([data])
      setTasks(prev => prev.map(t => t.id === normalized.id ? normalized : t))
    }
  }

  // Creates a task at the top of a column (smallest position - 1000).
  // Adding straight into a Started column also starts its timer.
  async function handleAddTask(statusId, title, tagIds = []) {
    // statusId: a status (column) id; old callers may still pass a legacy key.
    const st = statuses.find(x => x.id === statusId) || statuses.find(x => x.legacy === statusId) || statuses[0]
    const colTasks = tasks.filter(t => colOf(t) === st.id)
    const minPos   = colTasks.length ? Math.min(...colTasks.map(t => t.position ?? 0)) : 0
    const position = minPos - 1000
    const timerUpdate = legacyOf(st) === 'in_progress' ? { timer_started_at: new Date().toISOString() } : {}
    const { data } = await withSessionRetry(() => supabase
      .from('tasks')
      .insert({ user_id: session.user.id, title, ...statusPatch(st), position, ...timerUpdate })
      .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
      .single())
    if (!data) { toast("Couldn't create the task — check your connection", { tone: 'error' }); return }
    if (tagIds.length > 0) {
      await supabase.from('task_tags').insert(tagIds.map(tag_id => ({ task_id: data.id, tag_id })))
      touchTask(data.id)  // re-emit so other devices refetch with the tags attached
      const { data: fresh } = await supabase.from('tasks').select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)').eq('id', data.id).single()
      if (fresh) { upsertTask(normalizeTasks([fresh])[0]); return }
    }
    upsertTask(normalizeTasks([data])[0])
  }

  // Add or replace by id — the realtime INSERT echo may have added it already.
  function upsertTask(task) {
    setTasks(prev => prev.some(t => t.id === task.id)
      ? prev.map(t => t.id === task.id ? task : t)
      : [task, ...prev])
  }

  function handleFilterChange(id) {
    if (id === activeFilter) return
    setActiveFilter(id)
    setFilterKey(k => k + 1)
  }

  function handleSortChange(sort) {
    setSortBy(sort)
    localStorage.setItem('tracku_board_sort', sort)
  }

  // Pause/resume from a card. in_progress -> on_hold banks the running seconds
  // into time_spent_seconds and logs a time_logs row; on_hold -> in_progress
  // restarts the timer. Only legacy `status` is written; the DB trigger fills status_id.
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

  // Orders one column by the chosen sort; 'position' is the hand-made order.
  function sortTaskList(list) {
    if (sortBy === 'position') return [...list].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'priority':        return (PRIORITY_ORDER[a.priority] ?? 4) - (PRIORITY_ORDER[b.priority] ?? 4)
        case 'deadline':
          if (!a.deadline && !b.deadline) return 0
          if (!a.deadline) return 1
          if (!b.deadline) return -1
          return new Date(a.deadline) - new Date(b.deadline)
        case 'created_at_asc':  return new Date(a.created_at) - new Date(b.created_at)
        case 'created_at_desc': return new Date(b.created_at) - new Date(a.created_at)
        default:                return 0
      }
    })
  }

  const filteredTasks = tasks.filter(t => {
    if (activeFilter !== 'all' && !t.tags?.some(tag => tag.id === activeFilter)) return false
    if (priorityFilter === 'recurring') { if (!t.is_recurring) return false }
    else if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      return t.title.toLowerCase().includes(q) ||
        t.tags?.some(tag => tag.name.toLowerCase().includes(q)) ||
        t.notes?.replace(/<[^>]+>/g, ' ').toLowerCase().includes(q)
    }
    return true
  })

  // Re-evaluated every minute so cards leave the Done column once they're 7 days old.
  const doneCutoff = new Date(nowMinute - 168 * 60 * 60 * 1000)

  // Open tasks per tag for the tag chips (shown on the chips, not dependent on the current tag).
  const tagCounts = { all: 0 }
  tasks.forEach(t => {
    const st = statuses.find(x => x.id === colOf(t))
    if (isClosed(st)) return
    tagCounts.all++
    t.tags?.forEach(tg => { tagCounts[tg.id] = (tagCounts[tg.id] || 0) + 1 })
  })

  // One column per status. Completed/canceled columns keep the last 7 days.
  const tasksByStatus = Object.fromEntries(statuses.map(st => [st.id, sortTaskList(filteredTasks.filter(t =>
    colOf(t) === st.id && (!isClosed(st) || (doneAt(t) && new Date(doneAt(t)) >= doneCutoff))))]))
  // Empty statuses are hidden (they'd only take space) — except the one you're adding to,
  // and the first open status when the whole board is empty.
  // The three core columns always show (even empty); other statuses only when they have tasks.
  const ALWAYS = ['not_started', 'in_progress', 'done']
  let columns = statuses.filter(st => ALWAYS.includes(st.legacy) || tasksByStatus[st.id].length || st.id === addingToColumn)
  if (!columns.length) columns = [statuses.find(st => !isClosed(st)) || statuses[0]]
  colIdsRef.current = new Set(statuses.map(st => st.id))
  // While dragging, hidden (empty) statuses become drop targets in a floating bar at the
  // bottom — no layout change, so nothing shifts or auto-scrolls under the card.
  // Always mounted (so the drag system measures them at pickup); only visible while dragging.
  const dropOnly = statuses.filter(st => !columns.includes(st))

  const visibleCount = columns.reduce((n, st) => n + tasksByStatus[st.id].length, 0)

  // Prefer the card under the pointer; in a gap/padding, snap to the nearest card
  // in THAT column; only fall back to the column droppable when it's empty. This
  // stops closestCenter from picking the whole column (which made drops jump to
  // the very top or bottom when no card center happened to be closest).
  const collisionDetectionStrategy = useCallback((args) => {
    if (args.pointerCoordinates) pointerY.current = args.pointerCoordinates.y
    // The floating "Move to" bar is position:fixed; check it directly by hit-testing.
    if (args.pointerCoordinates) {
      const { x, y } = args.pointerCoordinates
      const el = document.elementsFromPoint(x, y).find(n => n.dataset?.dropStatus)
      const c = el && args.droppableContainers.find(d => d.id === el.dataset.dropStatus)
      if (c) return [{ id: c.id, data: { droppableContainer: c, value: 0 } }]
    }
    const hits = pointerWithin(args)
    const pointerHits = hits.length ? hits : rectIntersection(args)

    const taskHit = pointerHits.find(h => !colIdsRef.current.has(h.id))
    if (taskHit) return [taskHit]

    const colHit = pointerHits.find(h => colIdsRef.current.has(h.id))
    if (colHit) {
      const inCol = new Set(
        tasksRef.current
          .filter(t => colOfRef.current(t) === colHit.id)
          .map(t => t.id)
      )
      const within = args.droppableContainers.filter(c => inCol.has(c.id))
      if (within.length) {
        const closest = closestCenter({ ...args, droppableContainers: within })
        if (closest.length) return closest
      }
      return [colHit]
    }
    return closestCenter(args)
  }, [])

  function handleDragStart({ active }) {
    // Keep the floating copy exactly the size of the card you picked up.
    setDragWidth(active.rect.current.initial?.width ?? null)
    setActiveTask(tasks.find(t => t.id === active.id) ?? null)
  }

  function setIndicator(val) {
    setDropIndicator(val)
    indicatorRef.current = val
  }

  // Runs on every pointer move during a drag (onDragMove fires continuously,
  // unlike onDragOver which only fires when the hovered card changes). We compute
  // the insertion point from the live cursor Y and only re-render when it actually
  // changes — so the line tracks the cursor without spamming renders.
  function handleDragMove({ active, over }) {
    const same = (a, b) => a === b ||
      (!!a && !!b && a.colId === b.colId && a.beforeId === b.beforeId && !!a.atEnd === !!b.atEnd)
    const apply = val => { if (!same(val, indicatorRef.current)) setIndicator(val) }

    if (!over) { apply(null); return }

    const activeRect = active.rect.current.translated
    const overRect   = over.rect
    // Follow the cursor, not the dragged card's body, so the drop line sits exactly
    // where the pointer is. Fall back to the card center if the pointer is unknown.
    const refY = pointerY.current ?? (activeRect ? activeRect.top + activeRect.height / 2 : null)

    if (colIdsRef.current.has(over.id)) {
      const colId = over.id
      const colTasks = tasks
        .filter(t => colOf(t) === colId && t.id !== active.id)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))

      if (colTasks.length > 0 && refY !== null && overRect) {
        const colMidY = overRect.top + overRect.height / 2
        if (refY < colMidY) { apply({ colId, beforeId: colTasks[0].id }); return }
      }
      apply({ colId, atEnd: true })
      return
    }

    const overTask = tasks.find(t => t.id === over.id)
    if (!overTask) return

    const colId = colOf(overTask)
    if (!overRect || refY === null) return

    const before = refY < (overRect.top + overRect.height / 2)
    if (before) {
      apply({ colId, beforeId: over.id })
    } else {
      const col = tasks
        .filter(t => colOf(t) === colId)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      const next = col[col.findIndex(t => t.id === over.id) + 1]
      if (next && next.id !== active.id) {
        apply({ colId, beforeId: next.id })
      } else {
        apply({ colId, atEnd: true })
      }
    }
  }

  // Commits a drop. Cross-column: change status, place at the indicator,
  // start/stop the timer. Same column: renumber positions (Custom order only).
  // Both update the UI first and roll back via failDrop() if a write fails.
  async function handleDragEnd({ active, over }) {
    const indicator = indicatorRef.current   // ref always has latest value
    setActiveTask(null)
    setIndicator(null)
    if (!over || active.id === over.id) return

    const dragged = tasks.find(t => t.id === active.id)
    if (!dragged) return

    const overIsColumn  = colIdsRef.current.has(over.id)
    const draggedColId  = colOf(dragged)
    const overTask      = tasks.find(t => t.id === over.id)
    const targetColId   = indicator?.colId ?? (overIsColumn ? over.id : (overTask ? colOf(overTask) : draggedColId))
    const target        = statuses.find(st => st.id === targetColId)
    const targetLegacy  = legacyOf(target)
    const isCrossColumn = draggedColId !== targetColId

    // Tasks in a column sorted by position, excluding the dragged task
    const colTasksExcl = colId => tasks
      .filter(t => colOf(t) === colId && t.id !== active.id)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))

    // Derive new position from indicator. Returns null when two neighbours are
    // too close to fit a whole number between them (the column then gets renumbered).
    const computePos = colTasks => {
      if (indicator?.beforeId) {
        const idx = colTasks.findIndex(t => t.id === indicator.beforeId)
        if (idx === 0) return (colTasks[0].position ?? 0) - 1000
        if (idx > 0) {
          const a = colTasks[idx - 1].position ?? (idx * 1000)
          const b = colTasks[idx].position     ?? ((idx + 1) * 1000)
          if (b - a < 2) return null
          return Math.round((a + b) / 2)
        }
      }
      return (colTasks[colTasks.length - 1]?.position ?? 0) + 1000
    }

    // Snapshot for rollback if the server rejects the change (e.g. the token
    // expired while the PWA was in the background and the retry also failed).
    const snapshot = tasksRef.current
    const failDrop = () => {
      setTasks(snapshot)
      toast("Couldn't move that task — check your connection", { tone: 'error' })
      fetchTasks()
    }

    if (isCrossColumn) {
      const now           = new Date()
      const targetColTasks = colTasksExcl(targetColId)
      let newPosition      = computePos(targetColTasks)
      // No room between neighbours → renumber the target column around the drop.
      let renumbered = null
      if (newPosition === null) {
        const idx = targetColTasks.findIndex(t => t.id === indicator.beforeId)
        const order = [...targetColTasks.slice(0, idx), dragged, ...targetColTasks.slice(idx)]
        renumbered = order
          .map((t, i) => ({ id: t.id, position: (i + 1) * 1000, old: t.position }))
          .filter(r => r.id !== dragged.id && r.position !== r.old)
        newPosition = (idx + 1) * 1000
      }

      let optimistic = {
        ...statusPatch(target), position: newPosition,
        // completed_at is set by the DB trigger; mirror it so the card stays in
        // the Done column's 7-day window before the realtime echo arrives.
        completed_at: targetLegacy === 'done' ? now.toISOString() : null,
        timer_started_at: dragged.timer_started_at,
        time_spent_seconds: dragged.time_spent_seconds || 0,
      }
      if (targetLegacy === 'in_progress' && dragged.timer_started_at) {
        // Started → another Started status: the running timer carries on.
      } else if (targetLegacy === 'in_progress') {
        optimistic.timer_started_at = now.toISOString()
        optimistic.isTimerActive    = true
        optimistic.timeLoggedMs     = (dragged.time_spent_seconds || 0) * 1000
      } else if (dragged.status === 'in_progress' && dragged.timer_started_at) {
        const secs = Math.max(0, Math.floor((now - new Date(dragged.timer_started_at)) / 1000))
        optimistic.time_spent_seconds = (dragged.time_spent_seconds || 0) + secs
        optimistic.timer_started_at   = null
        optimistic.isTimerActive      = false
        optimistic.timeLoggedMs       = optimistic.time_spent_seconds * 1000
      }

      const updated = { ...dragged, ...optimistic }
      const renumberMap = new Map((renumbered || []).map(r => [r.id, r.position]))
      setTasks(prev => {
        const rest = prev
          .filter(t => t.id !== active.id)
          .map(t => renumberMap.has(t.id) ? { ...t, position: renumberMap.get(t.id) } : t)
        if (indicator?.beforeId) {
          const idx = rest.findIndex(t => t.id === indicator.beforeId)
          if (idx >= 0) return [...rest.slice(0, idx), updated, ...rest.slice(idx)]
        }
        return [...rest, updated]
      })

      // Send only timer fields that change; completed_at is left to the DB trigger.
      const dbUpdates = { ...statusPatch(target), position: newPosition }
      if (targetLegacy === 'in_progress') {
        if (!dragged.timer_started_at) dbUpdates.timer_started_at = optimistic.timer_started_at
      } else if (dragged.status === 'in_progress' && dragged.timer_started_at) {
        dbUpdates.timer_started_at   = null
        dbUpdates.time_spent_seconds = optimistic.time_spent_seconds
      }
      const { error } = await withSessionRetry(() => supabase.from('tasks').update(dbUpdates).eq('id', active.id))
      if (error) { failDrop(); return }
      // Log the finished timer session only once the task update has landed.
      if (dbUpdates.timer_started_at === null && dragged.timer_started_at) {
        const { error: logErr } = await withSessionRetry(() => supabase.from('time_logs').insert({
          task_id: dragged.id, user_id: dragged.user_id,
          started_at: dragged.timer_started_at, ended_at: now.toISOString(),
          duration_seconds: optimistic.time_spent_seconds - (dragged.time_spent_seconds || 0),
        }))
        if (logErr) console.error('time log failed:', logErr.message)
      }
      if (renumbered?.length) {
        const results = await Promise.all(renumbered.map(({ id, position }) =>
          withSessionRetry(() => supabase.from('tasks').update({ position }).eq('id', id))))
        if (results.some(r => r.error)) failDrop()
      }
      return
    }

    // Same-column reorder — runs whether over is a task or the column droppable area.
    // Only in Custom order: in Priority/Deadline/Date sorts the column's order
    // is computed, so a manual position would be invisible.
    if (!isCrossColumn && sortBy !== 'position') {
      toast('Switch Sort to “Custom order” to reorder cards by hand')
      return
    }
    if (!isCrossColumn) {
      const fullCol = [...tasks.filter(t => colOf(t) === targetColId)].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))

      const oldIdx = fullCol.findIndex(t => t.id === active.id)
      let newIdx   = fullCol.length - 1
      if (indicator?.beforeId) {
        const rawIdx = fullCol.findIndex(t => t.id === indicator.beforeId)
        if (rawIdx !== -1) newIdx = oldIdx < rawIdx ? rawIdx - 1 : rawIdx
      }

      if (oldIdx !== -1 && newIdx !== -1 && oldIdx !== newIdx) {
        const reordered    = arrayMove(fullCol, oldIdx, newIdx)
        const withNewPos   = reordered.map((t, i) => ({ ...t, position: (i + 1) * 1000 }))
        // Only write rows whose position actually changed — writing every row
        // (including hidden old Done tasks) is wasteful and floods realtime.
        const posUpdates   = withNewPos
          .filter((t, i) => t.position !== reordered[i].position)
          .map(t => ({ id: t.id, position: t.position }))

        // Apply positions immediately — no second setState needed
        setTasks(prev => [
          ...prev.filter(t => colOf(t) !== targetColId),
          ...withNewPos,
        ])

        const results = await Promise.all(posUpdates.map(({ id, position }) =>
          withSessionRetry(() => supabase.from('tasks').update({ position }).eq('id', id))
        ))
        if (results.some(r => r.error)) failDrop()
      }
    }
  }

  if (loading) return (
    <div className="flex items-center justify-center h-full text-sm text-gray-500">Loading…</div>
  )

  return (
    <div className="flex flex-col h-full overflow-hidden">

      {/* Header */}
      <PageHeader title="Board" count={visibleCount} actionLabel="New task" onAction={() => setAddingToColumn(firstOpenId)} />

      {/* Tag strip + Sort/Filter buttons */}
      <div className="flex items-center border-b border-gray-100 dark:border-gray-800 shrink-0">
        {/* Tags — scrollable */}
        <div className="flex items-center flex-1 overflow-x-auto min-w-0" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none',
          // Soft fade at the edge so it reads as "more →", not cut off.
          maskImage: 'linear-gradient(to right, #000 calc(100% - 28px), transparent)', WebkitMaskImage: 'linear-gradient(to right, #000 calc(100% - 28px), transparent)' }}>
          <div className="flex items-center gap-1.5 px-4 md:px-6 py-2 min-w-max">
            {/* All button — not sortable */}
            <button
              onClick={() => handleFilterChange('all')}
              className={clsx(
                'shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-meta font-medium whitespace-nowrap transition-colors duration-150',
                activeFilter === 'all' ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-gray-900 dark:border-white' : 'bg-white dark:bg-white/5 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20',
              )}
            >All<span className={clsx('tabular-nums text-[11px]', activeFilter === 'all' ? 'opacity-70' : 'text-gray-500')}>{tagCounts.all}</span></button>

            {/* Sortable tags */}
            <SortableTagStrip
              tags={allTags}
              activeFilter={activeFilter}
              onFilterChange={handleFilterChange}
              onTagsReorder={handleTagsReorder}
              counts={tagCounts}
              newTag={newTag}
              setNewTag={setNewTag}
              onCreateTag={handleCreateTag}
              newTagInputRef={newTagInputRef}
            />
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
                sortBy !== 'position'
                  ? 'border-accent-200 text-accent-600 bg-accent-50 dark:border-accent-800 dark:text-accent-400 dark:bg-accent-900/20'
                  : 'border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400 hover:border-gray-300 hover:text-gray-600 dark:hover:border-gray-600 dark:hover:text-gray-300',
              )}
            >
              <svg className="shrink-0" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="8" y1="3" x2="8" y2="21" />
                <polyline points="3 8 8 3 13 8" />
                <line x1="16" y1="21" x2="16" y2="3" />
                <polyline points="21 16 16 21 11 16" />
              </svg>
              <span className="hidden md:inline">Sort{sortBy !== 'position' ? ` · ${SORT_OPTS.find(o => o.id === sortBy)?.label}` : ''}</span>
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
                priorityFilter !== 'all'
                  ? 'border-accent-200 text-accent-600 bg-accent-50 dark:border-accent-800 dark:text-accent-400 dark:bg-accent-900/20'
                  : 'border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-400 hover:border-gray-300 hover:text-gray-600 dark:hover:border-gray-600 dark:hover:text-gray-300',
              )}
            >
              <svg className="shrink-0" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 4h18l-7 8.5V20l-4-2v-5.5L3 4z" />
              </svg>
              <span className="hidden md:inline">Filter{priorityFilter !== 'all' ? ` · ${FILTER_OPTS.find(o => o.id === priorityFilter)?.label}` : ''}</span>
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

      {/* Phone: which column you're on, tap to jump */}
      <ColumnTabs
        key={'tabs' + filterKey}
        columns={columns.map(st => ({ id: st.id, label: st.name }))}
        counts={Object.fromEntries(columns.map(st => [st.id, tasksByStatus[st.id].length]))}
        scrollerRef={columnsRef}
      />
      {/* Kanban columns */}
      <TaskActionsProvider value={taskActions}>
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetectionStrategy}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={handleDragStart}
        onDragMove={handleDragMove}
        onDragOver={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={() => { setActiveTask(null); setIndicator(null) }}
      >
        <div
          key={filterKey}
          ref={columnsRef}
          className="flex flex-1 overflow-x-auto animate-fade-up snap-x snap-mandatory md:snap-none md:gap-3 md:px-6 md:py-5"
          style={{ scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}
        >
          {columns.map(col => (
            <div
              key={col.id}
              className={`basis-full shrink-0 grow-0 min-w-0 snap-start snap-always overflow-y-auto px-4 py-4 h-full md:h-auto md:snap-align-none md:overflow-visible md:p-0 md:basis-[340px] md:w-[340px]`}
            >
              <KanbanColumn
                id={col.id}
                label={col.name}
                status={col}
                tasks={tasksByStatus[col.id]}
                onAddTask={handleAddTask}
                onCardClick={setEditingTask}
                onHold={onHoldStable}
                isAdding={addingToColumn === col.id}
                onStartAdding={() => setAddingToColumn(col.id)}
                onStopAdding={() => setAddingToColumn(null)}
                allTags={allTags}
                activeFilterTagId={activeFilter}
                dropIndicator={dropIndicator?.colId === col.id ? dropIndicator : null}
              />
            </div>
          ))}
        </div>
        {dropOnly.length > 0 && createPortal(
          <div aria-hidden={!activeTask} className={clsx('fixed inset-x-0 mx-auto w-fit bottom-[calc(76px+env(safe-area-inset-bottom))] md:bottom-6 z-[70] flex items-center gap-2 p-1.5 rounded-2xl bg-white/95 dark:bg-gray-900/95 backdrop-blur border border-gray-200 dark:border-white/10 shadow-xl transition-opacity duration-150',
            activeTask ? 'opacity-100' : 'opacity-0 pointer-events-none')}>
            <span className="pl-2 pr-1 text-meta text-gray-500">Move to</span>
            {dropOnly.map(st => <DropZone key={st.id} status={st} />)}
          </div>,
          document.body,
        )}
        <DragOverlay dropAnimation={dropAnimation}>
          {activeTask ? (
            // Lift: the picked-up card grows and tilts slightly with a spring.
            <m.div data-lift style={{ width: dragWidth || undefined }} initial={{ scale: 1, rotate: 0 }} animate={{ scale: 1.02, rotate: 1 }} transition={spring.snappy}>
              <TaskCardDisplay task={activeTask} isOverlay />
            </m.div>
          ) : null}
        </DragOverlay>
      </DndContext>
      </TaskActionsProvider>

      {editingTask && (
        <TaskModal
          task={editingTask}
          allTags={allTags}
          onClose={handleModalClose}
          onTaskUpdate={handleTaskUpdate}
          onArchive={(taskId) => { setTasks(prev => prev.filter(t => t.id !== taskId)); setEditingTask(null) }}
        />
      )}
    </div>
  )
}

// A status with no cards, offered as a drop target while dragging.
function DropZone({ status }) {
  const { setNodeRef, isOver } = useDroppable({ id: status.id })
  return (
    <div ref={setNodeRef} data-drop-status={status.id}
      className={clsx('h-10 px-3 inline-flex items-center gap-2 rounded-xl border text-body font-medium transition-colors',
        isOver ? 'border-accent-500 bg-accent-50 text-accent-700 dark:bg-accent-500/15 dark:text-accent-300' : 'border-dashed border-gray-300 dark:border-white/15 text-gray-700 dark:text-gray-200')}>
      <StatusIcon status={status} />{status.name}
    </div>
  )
}
