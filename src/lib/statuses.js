// Task statuses (v2). Each user names and orders their own statuses; every
// status has a TYPE that tells the app what it means. The four built-ins keep a
// `legacy` key matching the old tasks.status text, which reminders, completed_at,
// Today and Dashboard still read. The DB trigger keeps status_id ↔ status in sync.

export const STATUS_TYPES = [
  { id: 'backlog',   label: 'Backlog' },
  { id: 'unstarted', label: 'Not started' },
  { id: 'started',   label: 'Started' },
  { id: 'completed', label: 'Completed' },
  { id: 'canceled',  label: 'Canceled' },
]

// Before the v2 SQL is run (or if the fetch fails) the app runs on these.
export const FALLBACK_STATUSES = [
  { id: 'not_started', name: 'Not started', type: 'unstarted', color: '#8b8b98', position: 1, legacy: 'not_started', virtual: true },
  { id: 'in_progress', name: 'In progress', type: 'started',   color: '#eab308', position: 2, legacy: 'in_progress', virtual: true },
  { id: 'on_hold',     name: 'On hold',     type: 'started',   color: '#f97316', position: 3, legacy: 'on_hold',     virtual: true },
  { id: 'done',        name: 'Done',        type: 'completed', color: '#6d28d9', position: 4, legacy: 'done',        virtual: true },
]

// The old status text a status maps to.
export function legacyOf(s) {
  if (!s) return 'not_started'
  if (s.legacy) return s.legacy
  return s.type === 'started' ? 'in_progress' : (s.type === 'completed' || s.type === 'canceled') ? 'done' : 'not_started'
}

const TYPE_FOR_LEGACY = { not_started: 'unstarted', in_progress: 'started', on_hold: 'started', done: 'completed' }

// Which status (column) a task is in. Trusts tasks.status when it disagrees with
// status_id — that's an optimistic change written the old way (Today, task menu,
// task window) that the DB trigger hasn't echoed back yet.
export function statusIdOf(task, statuses) {
  const byId = task.status_id && statuses.find(s => s.id === task.status_id)
  if (byId && legacyOf(byId) === task.status) return byId.id
  const exact = statuses.find(s => s.legacy === task.status)
  if (exact) return exact.id
  const t = TYPE_FOR_LEGACY[task.status] || 'unstarted'
  return (statuses.find(s => s.type === t) || statuses[0])?.id
}

// The columns to write when moving a task to status `s`.
export function statusPatch(s) {
  return s.virtual ? { status: legacyOf(s) } : { status_id: s.id, status: legacyOf(s) }
}

export const isClosed = s => s?.type === 'completed' || s?.type === 'canceled'
