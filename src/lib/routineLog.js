import { format } from 'date-fns'
import { supabase, withSessionRetry } from '../lib/supabase'
import { isRecurringOnDate, getNextDueDate, toDay } from './recurrence'

// Routine history, per occurrence. A routine's log is built from its schedule
// (which days it was due) and recurring_history rows:
//   was_completed = true  → done (completed_at = when)
//   was_completed = false → missed, kept only to hold a comment
// A completion counts for the occurrence whose window it falls in (from that
// due day up to the next one), so finishing a weekly task on Tuesday still
// fills Monday's occurrence.

const DAY = 864e5
const key = d => format(d, 'yyyy-MM-dd')

// Newest first: [{ date, done, row, today }] for the last `days` days.
export function buildLog(task, rows = [], days = 84) {
  const today = toDay(new Date())
  const due = []
  for (let i = 0; i < days; i++) {
    const d = new Date(today.getTime() - i * DAY)
    if (isRecurringOnDate(task, d)) due.push(toDay(d))
  }
  const mine = rows.filter(r => r.task_id === task.id)
  // due is newest first: window for due[i] is [due[i], due[i-1]) (or until tomorrow for the newest)
  return due.map((d, i) => {
    const end = i === 0 ? new Date(today.getTime() + DAY) : due[i - 1]
    const inWin = mine.filter(r => { const t = new Date(r.completed_at); return t >= d && t < end })
    const doneRow = inWin.find(r => r.was_completed !== false)
    const row = doneRow || inWin[0] || null
    return { date: d, key: key(d), done: !!doneRow, row, today: d.getTime() === today.getTime() }
  })
}

// Last `n` finished occurrences for the row squares: today counts only once done.
export function lastRuns(log, n = 7) {
  return log.filter(e => !e.today || e.done).slice(0, n).reverse()
}

// Share of finished occurrences that were done (0..1), or null if none.
export function rate(log) {
  const past = log.filter(e => !e.today || e.done)
  return past.length ? Math.round(past.filter(e => e.done).length / past.length * 100) : null
}

// Share of the last 7 days' occurrences (all routines) that were done.
export function weekRate(logs) {
  const cut = Date.now() - 7 * DAY
  let done = 0, all = 0
  logs.forEach(log => log.forEach(e => { if (e.date.getTime() > cut && (!e.today || e.done)) { all++; if (e.done) done++ } }))
  return all ? Math.round(done / all * 100) : null
}

// recurring_history rows for the last `days` days (one task if taskId given).
export function fetchHistory(uid, days = 84, taskId) {
  const since = new Date(Date.now() - (days + 7) * DAY).toISOString()
  let q = supabase.from('recurring_history').select('*').eq('user_id', uid).gte('completed_at', since).order('completed_at', { ascending: false })
  if (taskId) q = q.eq('task_id', taskId)
  return q
}

// Fix a past (or today's) occurrence: mark done / missed, or set its comment.
// Returns the new row (or null when deleted) so callers can update local state.
export async function setRun(task, entry, { done, note }) {
  const row = entry.row
  const nextNote = note !== undefined ? (note || null) : (row?.note ?? null)
  const nextDone = done !== undefined ? done : !!entry.done
  if (!nextDone && !nextNote) {           // plain miss: nothing to keep
    if (row) {
      const { error } = await withSessionRetry(() => supabase.from('recurring_history').delete().eq('id', row.id))
      if (error) return { error }
    }
    return { row: null }
  }
  if (row) {
    const patch = { was_completed: nextDone, note: nextNote }
    const { data, error } = await withSessionRetry(() => supabase.from('recurring_history').update(patch).eq('id', row.id).select().single())
    return error ? { error } : { row: data }
  }
  // New row: done/missed for that day at noon (or now for today).
  const at = entry.today ? new Date() : new Date(entry.date.getTime() + 12 * 3600e3)
  const { data, error } = await withSessionRetry(() => supabase.from('recurring_history').insert({
    task_id: task.id, user_id: task.user_id, due_at: entry.date.toISOString(),
    completed_at: at.toISOString(), was_completed: nextDone, note: nextNote,
  }).select().single())
  return error ? { error } : { row: data }
}

// Today's completion (same rules as before: on-time keeps the streak going).
// Returns { error, undo } — undo puts the task and history back.
export async function completeToday(task, note = '') {
  const now = new Date()
  const nextDue = getNextDueDate(task)
  const onTime = !nextDue || toDay(now) <= nextDue
  const updates = {
    last_completed_at: now.toISOString(),
    last_completion_note: note || null,
    last_due_at: nextDue ? format(nextDue, 'yyyy-MM-dd') : null,
    streak_count: onTime ? (task.streak_count || 0) + 1 : 1,
    status: 'not_started',
  }
  const previous = {
    last_completed_at: task.last_completed_at ?? null,
    last_completion_note: task.last_completion_note ?? null,
    last_due_at: task.last_due_at ?? null,
    streak_count: task.streak_count || 0,
    status: task.status,
  }
  const { error } = await withSessionRetry(() => supabase.from('tasks').update(updates).eq('id', task.id))
  if (error) return { error }
  const { data: hist, error: histErr } = await withSessionRetry(() => supabase.from('recurring_history').insert({
    task_id: task.id, user_id: task.user_id,
    due_at: nextDue?.toISOString() || now.toISOString(),
    completed_at: now.toISOString(), was_completed: true, note: note || null,
  }).select().single())
  if (histErr) {
    await withSessionRetry(() => supabase.from('tasks').update(previous).eq('id', task.id))
    return { error: histErr }
  }
  const undo = async () => {
    await withSessionRetry(() => supabase.from('tasks').update(previous).eq('id', task.id))
    if (hist?.id) await withSessionRetry(() => supabase.from('recurring_history').delete().eq('id', hist.id))
    return previous
  }
  return { updates, previous, row: hist, undo }
}
