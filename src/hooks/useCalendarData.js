import { useState, useEffect } from 'react'
import { format, startOfDay } from 'date-fns'
import { supabase, withSessionRetry } from '../lib/supabase'
import { computeTimeLogged } from '../lib/time'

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

export function isRecurringOnDate(task, date) {
  const { recurrence_type, recurrence_config } = task
  switch (recurrence_type) {
    case 'daily':   return true
    case 'weekly':  return (recurrence_config?.days || []).includes(date.getDay())
    case 'monthly': return recurrence_config?.day === date.getDate()
    case 'yearly': {
      return recurrence_config?.month === date.getMonth() + 1 &&
             recurrence_config?.day   === date.getDate()
    }
    default: return false
  }
}

export function getDayData(date, tasks) {
  const dateStr = format(date, 'yyyy-MM-dd')
  const today   = startOfDay(new Date())
  const isPast  = startOfDay(date) < today

  // Regular done tasks (non-recurring, or recurring manually set to done)
  const recentDone = tasks.filter(t =>
    !t._isHistory &&
    t.status === 'done' &&
    t.updated_at &&
    format(new Date(t.updated_at), 'yyyy-MM-dd') === dateStr
  )

  // Virtual history entries synthesized from recurring_history table
  const historyDone = tasks.filter(t =>
    t._isHistory &&
    t.updated_at &&
    format(new Date(t.updated_at), 'yyyy-MM-dd') === dateStr
  )

  const completed = [...recentDone, ...historyDone]

  // Track real task IDs that already have a history completion on this date
  // so they don't also show up in the recurring (scheduled) slot
  const historyTaskIds = new Set(historyDone.map(t => t._sourceTaskId).filter(Boolean))

  const deadlines = tasks.filter(t =>
    !t._isHistory && !t.archived && t.status !== 'done' &&
    t.deadline &&
    format(new Date(t.deadline), 'yyyy-MM-dd') === dateStr &&
    !isPast
  )

  const overdue = tasks.filter(t =>
    !t._isHistory && !t.archived && t.status !== 'done' &&
    t.deadline &&
    format(new Date(t.deadline), 'yyyy-MM-dd') === dateStr &&
    isPast
  )

  const excludeIds = new Set([
    ...completed.map(t => t.id),
    ...deadlines.map(t => t.id),
    ...overdue.map(t => t.id),
  ])

  const recurring = tasks.filter(t =>
    !t._isHistory &&
    t.is_recurring && !t.archived &&
    !excludeIds.has(t.id) &&
    !historyTaskIds.has(t.id) &&
    isRecurringOnDate(t, date)
  )

  return { completed, deadlines, overdue, recurring }
}

export function useCalendarData(session) {
  const [tasks, setTasks]     = useState([])
  const [allTags, setAllTags] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => { fetchAll() }, [session.user.id])

  useEffect(() => {
    const channel = supabase
      .channel('calendar-tasks-realtime')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tasks', filter: `user_id=eq.${session.user.id}` }, async payload => {
        // Refetch the joined row — payload.new is the bare tasks row without
        // task_tags/subtasks, which would otherwise wipe tags & subtask counts.
        const { data } = await supabase
          .from('tasks')
          .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
          .eq('id', payload.new.id)
          .single()
        if (!data || data.archived) return
        const [normalized] = normalizeTasks([data])
        setTasks(prev => prev.some(t => t.id === normalized.id)
          ? prev.map(t => t.id === normalized.id ? { ...t, ...normalized } : t)
          : [...prev, normalized]
        )
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tasks', filter: `user_id=eq.${session.user.id}` }, async payload => {
        const { data } = await supabase
          .from('tasks')
          .select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)')
          .eq('id', payload.new.id)
          .single()
        if (!data || data.archived) {
          setTasks(prev => prev.filter(t => t.id !== payload.new.id))
          return
        }
        const [normalized] = normalizeTasks([data])
        setTasks(prev => prev.some(t => t.id === normalized.id)
          ? prev.map(t => t.id === normalized.id ? { ...t, ...normalized } : t)
          : [...prev, normalized]
        )
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'tasks', filter: `user_id=eq.${session.user.id}` }, payload => {
        setTasks(prev => prev.filter(t => t.id !== payload.old.id))
      })
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [session.user.id])

  async function fetchAll() {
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

    if (data) {
      const [normalized] = normalizeTasks([data])
      setTasks(prev => [...prev, normalized])
    }
  }

  return { tasks, allTags, loading, handleTaskUpdate, addTask }
}
