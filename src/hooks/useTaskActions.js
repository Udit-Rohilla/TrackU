import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react'
import { supabase, withSessionRetry } from '../lib/supabase'
import { useToast } from '../components/ui/toastContext'
import { legacyOf, statusPatch } from '../lib/statuses'

// Quick actions used by card gestures (swipe, long-press / right-click menu):
// change status, change priority, delete with Undo. Optimistic update, then the
// write; on failure the card is put back as it was and a toast explains.
// Timer rules match the board drag: entering In Progress starts the timer,
// leaving it stops the timer and logs the session. `completed_at` is set by a
// DB trigger — mirrored locally so Done cards stay in their 7-day window.

// Built-in statuses / priorities for quick menus (custom statuses: useStatuses).
export const STATUS_OPTIONS = [
  { id: 'not_started', label: 'Not Started' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'done',        label: 'Done' },
]
export const PRIORITY_OPTIONS = ['urgent', 'high', 'medium', 'low', 'none']

const TaskActionsContext = createContext(null)
// Pages provide their actions so deep cards can call them without prop drilling.
export const TaskActionsProvider = TaskActionsContext.Provider
export const useTaskActionsContext = () => useContext(TaskActionsContext)

// Patch that stops a running timer and adds the elapsed seconds to time_spent.
function stopTimer(task, now) {
  if (!task.timer_started_at) return null
  const secs = Math.max(0, Math.floor((now - new Date(task.timer_started_at)) / 1000))
  return { secs, total: (task.time_spent_seconds || 0) + secs }
}

// setTasks: the page's task list setter (optimistic edits); onOpen: open a task;
// onRemoved: called after a delete. Returns { setStatus, setPriority, remove, ... }.
export function useTaskActions({ setTasks, onOpen, onRemoved }) {
  const toast = useToast()
  const live = useRef({})
  useLayoutEffect(() => { live.current = { setTasks, onOpen, onRemoved, toast } })

  return useMemo(() => {
    const put = task => live.current.setTasks(prev => prev.map(t => t.id === task.id ? task : t))
    const patch = (id, p) => live.current.setTasks(prev => prev.map(t => t.id === id ? { ...t, ...p } : t))
    const fail = (old, msg) => {
      live.current.setTasks(prev => prev.some(t => t.id === old.id) ? prev.map(t => t.id === old.id ? old : t) : [...prev, old])
      live.current.toast(msg, { tone: 'error' })
    }
    const logSession = (task, now, secs) => withSessionRetry(() => supabase.from('time_logs').insert({
      task_id: task.id, user_id: task.user_id,
      started_at: task.timer_started_at, ended_at: now.toISOString(), duration_seconds: secs,
    }))

    // `target`: a legacy key ('done', …) or a status row (v2 custom statuses).
    async function setStatus(task, target) {
      const st = typeof target === 'object' ? target : null
      const status = st ? legacyOf(st) : target
      const from = task.status === 'on_hold' ? 'in_progress' : task.status
      if (st ? (task.status_id === st.id && task.status === status) : from === status) return
      const now = new Date()
      const db = st ? statusPatch(st) : { status }
      const local = { ...db, completed_at: status === 'done' ? (task.completed_at || now.toISOString()) : null }
      const stopped = status !== 'in_progress' ? stopTimer(task, now) : null
      if (status === 'in_progress' && !task.timer_started_at) {
        db.timer_started_at = local.timer_started_at = now.toISOString()
        local.isTimerActive = true
        local.timeLoggedMs = (task.time_spent_seconds || 0) * 1000
      } else if (stopped) {
        db.timer_started_at = local.timer_started_at = null
        db.time_spent_seconds = local.time_spent_seconds = stopped.total
        local.isTimerActive = false
        local.timeLoggedMs = stopped.total * 1000
      }
      patch(task.id, local)
      const { error } = await withSessionRetry(() => supabase.from('tasks').update(db).eq('id', task.id))
      if (error) { fail(task, "Couldn't update that task — check your connection"); return }
      if (stopped) logSession(task, now, stopped.secs)
    }

    async function setPriority(task, priority) {
      if (task.priority === priority) return
      patch(task.id, { priority })
      const { error } = await withSessionRetry(() => supabase.from('tasks').update({ priority }).eq('id', task.id))
      if (error) fail(task, "Couldn't update that task — check your connection")
    }

    // Same as the task window's Delete: archive, stop a running timer, Undo toast.
    async function remove(task) {
      const now = new Date()
      const db = { archived: true }
      const stopped = stopTimer(task, now)
      if (stopped) { db.timer_started_at = null; db.time_spent_seconds = stopped.total }
      live.current.setTasks(prev => prev.filter(t => t.id !== task.id))
      live.current.onRemoved?.(task.id)
      const { error } = await withSessionRetry(() => supabase.from('tasks').update(db).eq('id', task.id))
      if (error) { fail(task, "Couldn't delete the task — check your connection"); return }
      if (stopped) logSession(task, now, stopped.secs)
      const restored = stopped ? { ...task, timer_started_at: null, isTimerActive: false, time_spent_seconds: stopped.total, timeLoggedMs: stopped.total * 1000 } : task
      live.current.toast('Task deleted', {
        action: {
          label: 'Undo',
          onClick: async () => {
            live.current.setTasks(prev => prev.some(t => t.id === task.id) ? prev : [...prev, restored])
            const { error: e } = await withSessionRetry(() => supabase.from('tasks').update({ archived: false }).eq('id', task.id))
            if (e) {
              live.current.setTasks(prev => prev.filter(t => t.id !== task.id))
              live.current.toast("Couldn't restore the task — check your connection", { tone: 'error' })
            }
          },
        },
      })
    }

    return { setStatus, setPriority, remove, open: t => live.current.onOpen?.(t), put }
  }, [])
}
