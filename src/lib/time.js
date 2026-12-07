// Time-tracking helpers shared by task cards, the board and the timer.

// Total tracked ms: saved seconds plus the running session, if any.
export function computeTimeLogged(task) {
  let ms = (task.time_spent_seconds || 0) * 1000
  if (task.timer_started_at) ms += Date.now() - new Date(task.timer_started_at).getTime()
  return ms
}

// When a task was completed. completed_at is set by a DB trigger on the move to
// Done; updated_at is only a fallback for rows from before that column existed.
export function doneAt(task) {
  return task.completed_at || task.updated_at || null
}

// "42s" / "12m" while running; "12m" / "1h 5m" when stopped; "" for no time.
export function formatDuration(ms, isActive) {
  const totalSec = Math.floor((ms || 0) / 1000)
  if (isActive && totalSec < 60) return `${totalSec}s`
  if (!isActive && totalSec < 60) return totalSec > 0 ? '<1m' : ''
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  return h ? `${h}h ${m}m` : `${m}m`
}
