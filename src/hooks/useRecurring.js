// Recurring page data: the user's recurring tasks, live via realtime, plus
// complete / undo / note actions and schedule labels. Date maths lives in
// lib/recurrence.js (mirrors iOS Rec in Recurrence.swift) — don't duplicate it here.

import { useState, useEffect, useRef } from 'react'
import { useToday } from './useToday'
import { useOnResume } from './useOnResume'
import { supabase, withSessionRetry } from '../lib/supabase'
import { getNextDueDate, defaultRecurrenceConfig, toDay } from '../lib/recurrence'
import { completeToday, fetchHistory } from '../lib/routineLog'
import { subscribeTasks, isNewer } from '../lib/realtimeBatch'

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return s[(v - 20) % 10] || s[v] || s[0]
}

// Drop duplicate rows (joins can repeat a task) and flatten tags.
function normalizeRecurring(data = []) {
  const seen = new Set()
  return data
    .filter(t => { if (seen.has(t.id)) return false; seen.add(t.id); return true })
    .map(task => ({
      ...task,
      tags: (task.task_tags || []).map(tt => tt.tags).filter(Boolean),
    }))
}

export { getNextDueDate }

// 'done_today' | 'overdue' | 'due_today' | 'due_tomorrow' | 'upcoming', in local time.
export function getDueStatus(task) {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const tomorrow = new Date(today)
  tomorrow.setDate(tomorrow.getDate() + 1)

  if (task.last_completed_at) {
    const d = new Date(task.last_completed_at)
    if (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() === today.getTime()) {
      return 'done_today'
    }
  }

  const nextDue = getNextDueDate(task)
  if (nextDue < today) return 'overdue'
  if (nextDue.getTime() === today.getTime()) return 'due_today'
  if (nextDue.getTime() === tomorrow.getTime()) return 'due_tomorrow'
  return 'upcoming'
}

// Human label for the schedule, e.g. "Every Mon, Wed" or "Monthly on the 3rd".
export function getScheduleLabel(task) {
  switch (task.recurrence_type) {
    case 'daily': return 'Every day'
    case 'weekly': {
      const days = (task.recurrence_config?.days || []).sort((a, b) => a - b)
      if (!days.length) return 'Every week'
      return 'Every ' + days.map(d => WEEKDAY_NAMES[d]).join(', ')
    }
    case 'monthly': {
      const day = task.recurrence_config?.day
      if (!day) return 'Every month'
      return `${day}${ordinal(day)} each month`
    }
    case 'yearly': {
      const month = task.recurrence_config?.month
      const day = task.recurrence_config?.day
      if (!month || !day) return 'Every year'
      return `${MONTH_NAMES[month - 1]} ${day} each year`
    }
    default: return ''
  }
}

// Recurring tasks for the user, kept fresh at midnight, on resume and via realtime.
export function useRecurring(session) {
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [history, setHistory] = useState([])   // recurring_history, last ~12 weeks
  const completing = useRef(new Set())

  const today = useToday()
  // Load, re-evaluate at midnight, and resync when the app returns to the foreground.
  useEffect(() => { fetchTasks() }, [session.user.id, today])
  useOnResume(() => fetchTasks())

  useEffect(() => {
    if (!session?.user?.id) return

    return subscribeTasks('recurring-tasks-realtime', session.user.id, {
      onRows: rows => setTasks(prev => {
        let next = prev
        for (const row of rows) {
          if (row.archived || !row.is_recurring) { next = next.filter(t => t.id !== row.id); continue }
          const [normalized] = normalizeRecurring([row])
          next = next.some(t => t.id === normalized.id)
            ? next.map(t => t.id === normalized.id && isNewer(normalized, t) ? normalized : t)
            : [...next, normalized]
        }
        return next
      }),
      onDelete: id => setTasks(prev => prev.filter(t => t.id !== id)),
    })
  }, [session.user.id])

  async function fetchTasks() {
    const { data } = await supabase
      .from('tasks')
      .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
      .eq('user_id', session.user.id)
      .eq('is_recurring', true)
      .order('created_at', { ascending: true })

    const normalized = normalizeRecurring((data || []).filter(t => t.archived !== true))
    const { data: hist } = await fetchHistory(session.user.id)
    setHistory(hist || [])
    setTasks(normalized)
    setLoading(false)
    resetOverdueStreaks(normalized)
  }

  async function resetOverdueStreaks(taskList) {
    const toReset = taskList.filter(t => t.streak_count > 0 && getDueStatus(t) === 'overdue')
    if (!toReset.length) return
    for (const task of toReset) {
      await supabase.from('tasks').update({ streak_count: 0 }).eq('id', task.id)
    }
    const ids = new Set(toReset.map(t => t.id))
    setTasks(prev => prev.map(t => ids.has(t.id) ? { ...t, streak_count: 0 } : t))
  }

  // Today's completion. Returns { error, undo } so the page can offer Undo.
  async function markDone(taskId, note = '') {
    const task = tasks.find(t => t.id === taskId)
    if (!task) return
    if (getDueStatus(task) === 'done_today') return   // already completed today — don't double count
    if (completing.current.has(taskId)) return { error: null }   // double tap
    completing.current.add(taskId)
    let res
    try { res = await completeToday(task, note) } finally { completing.current.delete(taskId) }
    if (res.error) { console.error('markDone failed:', res.error.message); return { error: res.error } }
    setTasks(prev => prev.map(t => t.id === taskId ? { ...t, ...res.updates } : t))
    if (res.row) setHistory(h => [res.row, ...h])
    const undo = async () => {
      const prevVals = await res.undo()
      setTasks(prev => prev.map(t => t.id === taskId ? { ...t, ...prevVals } : t))
      setHistory(h => h.filter(r => r.id !== res.row?.id))
    }
    return { error: null, undo }
  }

  // Save a note on today's completion (asked for right after ticking).
  async function noteToday(taskId, note) {
    const row = history.find(r => r.task_id === taskId && r.was_completed !== false && toDay(r.completed_at).getTime() === toDay(new Date()).getTime())
    if (!row || !note) return
    setHistory(h => h.map(r => r.id === row.id ? { ...r, note } : r))
    setTasks(prev => prev.map(t => t.id === taskId ? { ...t, last_completion_note: note } : t))
    await withSessionRetry(() => supabase.from('recurring_history').update({ note }).eq('id', row.id))
    await withSessionRetry(() => supabase.from('tasks').update({ last_completion_note: note }).eq('id', taskId))
  }

  function handleTaskUpdate(updatedRaw) {
    const [normalized] = normalizeRecurring([updatedRaw])
    if (!normalized.is_recurring) {
      setTasks(prev => prev.filter(t => t.id !== normalized.id))
    } else {
      setTasks(prev => prev.map(t => t.id === normalized.id ? { ...t, ...normalized } : t))
    }
  }

  async function addTask(recurrenceType, title) {
    if (!title?.trim()) return
    const now = new Date()
    const { data } = await withSessionRetry(() => supabase
      .from('tasks')
      .insert({
        user_id: session.user.id,
        title: title.trim(),
        status: 'not_started',
        is_recurring: true,
        recurrence_type: recurrenceType,
        recurrence_config: defaultRecurrenceConfig(recurrenceType, now),
        // Auto-set the reminder to now so the task notifies without extra setup;
        // changeable via the time picker. Weekly/monthly/yearly default to today's
        // weekday / date so the task is scheduled straight away.
        recurring_reminder_minutes: now.getHours() * 60 + now.getMinutes(),
      })
      .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
      .single())
    if (data) {
      const [normalized] = normalizeRecurring([data])
      setTasks(prev => prev.some(t => t.id === normalized.id) ? prev : [...prev, normalized])
      return true
    }
    return false
  }

  function handleArchive(taskId) {
    setTasks(prev => prev.filter(t => t.id !== taskId))
  }

  return { tasks, history, loading, markDone, noteToday, addTask, handleTaskUpdate, handleArchive }
}
