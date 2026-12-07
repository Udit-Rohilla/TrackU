// Calendar page data: every task plus recurring_history, kept live via realtime.
// getDayData() buckets tasks per day (done / history / due) with a per-array cache.
// Recurring days come from lib/recurrence.js (mirrors iOS Recurrence.swift).

import { useState, useEffect, useRef } from 'react'
import { useToday } from './useToday'
import { useOnResume } from './useOnResume'
import { format, startOfDay } from 'date-fns'
import { supabase, withSessionRetry } from '../lib/supabase'
import { computeTimeLogged, doneAt } from '../lib/time'
import { isRecurringOnDate, isCoveredAhead } from '../lib/recurrence'
import { subscribeTasks, isNewer } from '../lib/realtimeBatch'

// Flatten the joined Supabase row (tags, subtask counts, timer) for the UI.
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

export { isRecurringOnDate }

// ── Day index ────────────────────────────────────────────────────────────────
// Bucket tasks by day ONCE per tasks array, then answer each calendar cell from
// the buckets (and cache the answer). Previously every cell re-scanned every
// task ~5 times, and a month view has 42 cells.
const dayIndexCache = new WeakMap()   // tasks array -> { todayKey, byDay, recurringTasks, cache }

function dayKey(d) {
  return format(d, 'yyyy-MM-dd')
}

function buildIndex(tasks, todayKey) {
  const byDay = new Map()   // key -> { done:[], history:[], due:[] }
  const bucket = k => {
    let b = byDay.get(k)
    if (!b) { b = { done: [], history: [], due: [] }; byDay.set(k, b) }
    return b
  }
  const recurringTasks = []
  for (const t of tasks) {
    if (t._isHistory) {
      if (t.updated_at) bucket(dayKey(new Date(t.updated_at))).history.push(t)
      continue
    }
    if (t.archived) continue
    if (t.status === 'done') {
      if (doneAt(t)) bucket(dayKey(new Date(doneAt(t)))).done.push(t)
    } else if (t.deadline) {
      bucket(dayKey(new Date(t.deadline))).due.push(t)
    }
    if (t.is_recurring) recurringTasks.push(t)
  }
  return { todayKey, byDay, recurringTasks, cache: new Map() }
}

const EMPTY = { done: [], history: [], due: [] }

// What to show on one calendar day: { completed, due, ... } for `date`.
// Index is cached per tasks array, so call it freely while rendering.
export function getDayData(date, tasks) {
  const today   = startOfDay(new Date())
  const todayKey = dayKey(today)
  let index = dayIndexCache.get(tasks)
  // Rebuild when the array changes or the day rolls over ("past" depends on today).
  if (!index || index.todayKey !== todayKey) {
    index = buildIndex(tasks, todayKey)
    dayIndexCache.set(tasks, index)
  }
  const dateStr = dayKey(date)
  const hit = index.cache.get(dateStr)
  if (hit) return hit

  const isPast  = startOfDay(date) < today
  const b = index.byDay.get(dateStr) || EMPTY

  const completed = [...b.done, ...b.history]
  // Real task IDs that already have a history completion on this date, so they
  // don't also show up in the recurring (scheduled) slot.
  const historyTaskIds = new Set(b.history.map(t => t._sourceTaskId).filter(Boolean))
  const deadlines = isPast ? [] : b.due
  const overdue   = isPast ? b.due : []

  const excludeIds = new Set([...completed, ...deadlines, ...overdue].map(t => t.id))
  const recurring = index.recurringTasks.filter(t =>
    !excludeIds.has(t.id) &&
    !historyTaskIds.has(t.id) &&
    isRecurringOnDate(t, date) &&
    !isCoveredAhead(t, date, today)
  )

  const result = { completed, deadlines, overdue, recurring }
  index.cache.set(dateStr, result)
  return result
}

// Loads tasks + history for the signed-in user and keeps them in sync
// (realtime batches, midnight rollover, app resume). session = Supabase session.
export function useCalendarData(session) {
  const [tasks, setTasks]     = useState([])
  const [allTags, setAllTags] = useState([])
  const [loading, setLoading] = useState(true)

  const fetchSeq = useRef(0)
  const histTimer = useRef(null)
  const today = useToday()
  // Load, reload at midnight, and resync when the app comes back to the foreground.
  useEffect(() => { fetchAll() }, [session.user.id, today])
  useOnResume(() => fetchAll())

  useEffect(() => {
    const unsubscribe = subscribeTasks('calendar-tasks-realtime', session.user.id, {
      onRows: rows => setTasks(prev => {
        let next = prev
        for (const row of rows) {
          if (row.archived) { next = next.filter(t => t._isHistory || t.id !== row.id); continue }
          const [normalized] = normalizeTasks([row])
          next = next.some(t => !t._isHistory && t.id === normalized.id)
            ? next.map(t => !t._isHistory && t.id === normalized.id && isNewer(normalized, t) ? { ...t, ...normalized } : t)
            : [...next, normalized]
        }
        return next
      }),
      onDelete: id => setTasks(prev => prev.filter(t => t._isHistory || t.id !== id)),
    })
    // Recurring completions made on another device/page → refresh the done dots.
    const histChannel = supabase
      .channel('calendar-history-realtime')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'recurring_history', filter: `user_id=eq.${session.user.id}` }, () => {
        clearTimeout(histTimer.current)
        histTimer.current = setTimeout(fetchAll, 400)
      })
      .subscribe()

    return () => { clearTimeout(histTimer.current); unsubscribe(); supabase.removeChannel(histChannel) }
  }, [session.user.id])

  async function fetchAll() {
    const reqId = ++fetchSeq.current
    const [{ data: taskData }, { data: tagData }, { data: histData }] = await Promise.all([
      supabase
        .from('tasks')
        .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: true }),
      supabase.from('tags').select('*').order('name'),
      supabase
        .from('recurring_history')
        .select('*, tasks(id, title, is_recurring, recurrence_type, recurrence_config, archived)')
        .eq('user_id', session.user.id)
        .eq('was_completed', true)
        .order('completed_at', { ascending: false }),
    ])

    if (reqId !== fetchSeq.current) return      // a newer fetch is on its way
    const normalizedTasks = normalizeTasks(taskData || [])

    // Synthesize a virtual "done" task for every recurring_history completion.
    // These carry _isHistory=true so getDayData can distinguish them from real tasks,
    // and _sourceTaskId so the parent task isn't also shown as "scheduled" on the same day.
    const historyVirtual = (histData || []).map(h => ({
      id:            `hist_${h.id}`,
      title:         h.tasks?.title || 'Recurring task',
      status:        'done',
      updated_at:    h.completed_at,
      is_recurring:  true,
      archived:      false,
      tags:          [],
      deadline:      null,
      _isHistory:    true,
      _sourceTaskId: h.task_id,
    }))

    setTasks([...normalizedTasks, ...historyVirtual])
    setAllTags(tagData || [])
    setLoading(false)
  }

  function handleTaskUpdate(updatedRaw) {
    const [normalized] = normalizeTasks([updatedRaw])
    if (normalized.archived) {
      setTasks(prev => prev.filter(t => t._isHistory || t.id !== normalized.id))
      return
    }
    setTasks(prev => prev.map(t =>
      !t._isHistory && t.id === normalized.id ? { ...t, ...normalized } : t
    ))
  }

  async function addTask(date, title) {
    const now = new Date()
    // Deadline = the target day at the current clock time
    const deadline = new Date(date)
    deadline.setHours(now.getHours(), now.getMinutes(), 0, 0)

    const { data } = await withSessionRetry(() => supabase
      .from('tasks')
      .insert({ user_id: session.user.id, title, status: 'not_started', deadline: deadline.toISOString() })
      .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
      .single())

    if (!data) return false
    const [normalized] = normalizeTasks([data])
    // The realtime INSERT echo may already have added it.
    setTasks(prev => prev.some(t => t.id === normalized.id) ? prev : [...prev, normalized])
    return true
  }

  return { tasks, allTags, loading, handleTaskUpdate, addTask }
}
