// Single source of truth for recurring-task date maths.
// Used by the Recurring page, the Calendar and the notification checker so they
// can never disagree about which days a task falls on.
//
// Rules
// - An occurrence never falls before the day the task was created.
// - Monthly "day 31" falls on the last day of shorter months (30th, Feb 28/29).
// - Yearly "Feb 29" falls on Feb 28 in non-leap years.
// - Weekly with no days picked falls on the weekday the task was created.
// - A completion records which occurrence it was for (tasks.last_due_at), so
//   finishing early doesn't make the same occurrence due again and finishing
//   late doesn't skip the next one.

export function toDay(d) {
  const x = new Date(d)
  return new Date(x.getFullYear(), x.getMonth(), x.getDate())
}

function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}

function daysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate()
}

function startDay(task) {
  return toDay(task.created_at || Date.now())
}

function weeklyDays(task) {
  const days = task.recurrence_config?.days
  if (Array.isArray(days) && days.length) return days
  return [startDay(task).getDay()]
}

function monthlyDay(task) {
  return task.recurrence_config?.day || startDay(task).getDate()
}

function yearlyMonthDay(task) {
  const s = startDay(task)
  return {
    month: (task.recurrence_config?.month || s.getMonth() + 1) - 1,
    day: task.recurrence_config?.day || s.getDate(),
  }
}

// Does the schedule (ignoring the start bound) fall on this date?
function matchesSchedule(task, date) {
  switch (task.recurrence_type) {
    case 'daily':
      return true
    case 'weekly':
      return weeklyDays(task).includes(date.getDay())
    case 'monthly': {
      const want = Math.min(monthlyDay(task), daysInMonth(date.getFullYear(), date.getMonth()))
      return date.getDate() === want
    }
    case 'yearly': {
      const { month, day } = yearlyMonthDay(task)
      if (date.getMonth() !== month) return false
      return date.getDate() === Math.min(day, daysInMonth(date.getFullYear(), month))
    }
    default:
      return false
  }
}

export function isRecurringOnDate(task, date) {
  const d = toDay(date)
  if (d < startDay(task)) return false
  return matchesSchedule(task, d)
}

// First occurrence on or after `from` (inclusive). Scans at most ~2 years.
export function nextOccurrenceOnOrAfter(task, from) {
  let d = toDay(from)
  const s = startDay(task)
  if (d < s) d = s
  for (let i = 0; i < 800; i++) {
    if (matchesSchedule(task, d)) return d
    d = addDays(d, 1)
  }
  return null
}

// The occurrence the task is currently waiting on.
// `last_due_at` is the occurrence the last completion was for (set by markDone).
//  - finished early  (due the 15th, done the 3rd) → next is the one after the 15th
//  - finished on time or late                    → next is the first one after today
// Without `last_due_at` (completions from before it existed) we assume the
// completion covered the first occurrence on or after that day — the old
// behaviour — so existing streaks aren't suddenly treated as overdue and reset.
export function getNextDueDate(task) {
  if (!task.last_completed_at) return nextOccurrenceOnOrAfter(task, startDay(task))
  const doneDay = toDay(task.last_completed_at)
  const coveredDue = task.last_due_at
    ? toDay(task.last_due_at + 'T00:00:00')
    : (nextOccurrenceOnOrAfter(task, doneDay) || doneDay)
  const after = coveredDue > doneDay ? coveredDue : doneDay
  return nextOccurrenceOnOrAfter(task, addDays(after, 1))
}

// Sensible schedule for a freshly created recurring task, so it isn't
// "overdue" the next day and notifications know which days it runs on.
export function defaultRecurrenceConfig(type, now = new Date()) {
  switch (type) {
    case 'weekly':  return { days: [now.getDay()] }
    case 'monthly': return { day: now.getDate() }
    case 'yearly':  return { month: now.getMonth() + 1, day: now.getDate() }
    default:        return {}
  }
}

// Is `date`'s occurrence already taken care of? True for days from today up to
// (not including) the next due date — e.g. a Monday task finished on Saturday
// shouldn't remind you or show as due on Monday.
export function isCoveredAhead(task, date, today = toDay(new Date())) {
  const d = toDay(date)
  if (d < today) return false
  const next = getNextDueDate(task)
  return !!next && d < next
}
