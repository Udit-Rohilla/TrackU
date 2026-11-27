// @ts-nocheck
// ============================================================================
//  TrackU — send-reminders (Supabase Edge Function)
//
//  Called every minute by the `tracku-reminders` cron job (see
//  migrations/2026-11-27-phase3-reminders.sql). Works out which reminders are
//  due right now and sends them to each user's ntfy topic, so they arrive even
//  when TrackU is closed on every device.
//
//  Every reminder is "claimed" in the database before it is sent (a flag on the
//  task, or a row in notification_log), so the same reminder can never be sent
//  twice — not by two overlapping runs, not by a retry.
//
//  What gets sent (same rules the app used to apply itself):
//   • one-time task, deadline within 2h          → "Due in 1h 20m."      (once)
//   • one-time task, deadline passed              → "Overdue: …"          (once)
//   • …then every hour while still not done       → "Still overdue: …"    (max 10)
//   • recurring task with a reminder time, on a day it is scheduled and not
//     yet done: 3h, 2h, 1h before → "Reminder in 3h: …", at the time → "Due
//     now: …", then hourly → "Still overdue (2h): …"                     (max 10)
//   • quiet hours 22:00–07:00 (your time): nothing except a recurring reminder
//     time you picked yourself; overnight overdue tasks get one alert at 07:00.
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2'   // (tests stub this line out)

// ── BEGIN copy of src/lib/recurrence.js (keep identical — `npm run check:reminders` verifies) ──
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
// ── END copy of src/lib/recurrence.js ──

const HOUR = 3_600_000
const SOON_MS = 2 * HOUR                 // "due soon" warning window
const OVERDUE_LOOKBACK_MS = 11 * HOUR    // first alert + 10 hourly follow-ups
const MAX_OVERDUE_FOLLOWUPS = 10
const PRE_REMINDER_HOURS = 3
const MAX_RECURRING_OVERDUE = 10
const DEFAULT_TZ = 'Asia/Kolkata'
// Quiet hours (user's local time): no nags overnight. Follow-ups, pre-reminders
// and "due soon" warnings are skipped; a task that goes overdue overnight gets
// its "Overdue" alert at 07:00. A recurring reminder time you picked yourself
// ("Due now") is still sent, even inside quiet hours.
const QUIET_START = 22 * 60
const QUIET_END = 7 * 60
export const isQuiet = mins => mins >= QUIET_START || mins < QUIET_END

// ── Time-zone helpers ────────────────────────────────────────────────────────
// The recurrence maths above works in "local" dates. The server runs in UTC, so
// we hand it each user's wall-clock time instead (a Date whose local fields
// read as the time in the user's zone).

export function safeTz(tz) {
  if (!tz) return DEFAULT_TZ
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz } catch { return DEFAULT_TZ }
}

const fmtCache = new Map()
export function wallClock(ts, tz) {
  let fmt = fmtCache.get(tz)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    fmtCache.set(tz, fmt)
  }
  const p = {}
  for (const part of fmt.formatToParts(new Date(ts))) p[part.type] = part.value
  return new Date(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
}

function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function hhmm(mins) {
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
}

function fmtLeft(ms) {
  const total = Math.max(1, Math.ceil(ms / 60_000))
  const h = Math.floor(total / 60)
  const m = total % 60
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`
}

// ── What to send right now (pure — no database, no network) ─────────────────
// users:   [{ user_id, ntfy_topic, timezone }]
// tasks:   task rows (one-time tasks near their deadline + recurring tasks with a reminder)
// history: recurring_history rows [{ task_id, completed_at }] from the last ~2 days
// Returns [{ user_id, task_id, topic, title, message, priority, tags, claim }]
export function planReminders({ users, tasks, history, now = new Date() }) {
  const nowMs = now.getTime()
  const byUser = new Map(users.filter(u => u.ntfy_topic).map(u => [u.user_id, u]))
  const doneOn = new Map()   // task_id -> Set of completion instants (ms)
  for (const h of history || []) {
    if (!doneOn.has(h.task_id)) doneOn.set(h.task_id, [])
    doneOn.get(h.task_id).push(new Date(h.completed_at).getTime())
  }

  const out = []
  for (const t of tasks) {
    const user = byUser.get(t.user_id)
    if (!user || t.archived) continue
    const base = { user_id: t.user_id, task_id: t.id, topic: user.ntfy_topic }
    const tz = safeTz(user.timezone)
    const nowLocal = wallClock(now, tz)
    const nowMins = nowLocal.getHours() * 60 + nowLocal.getMinutes()
    const quiet = isQuiet(nowMins)

    // One-time tasks
    if (!t.is_recurring) {
      if (t.status === 'done' || !t.deadline) continue
      const deadlineMs = new Date(t.deadline).getTime()
      const left = deadlineMs - nowMs
      if (quiet) continue
      if (left > 0 && left <= SOON_MS && !t.deadline_notified) {
        out.push({ ...base, title: `Due in ${fmtLeft(left)}.`, message: t.title, priority: 4, tags: ['alarm_clock'],
          claim: { type: 'flag', field: 'soon', deadline: t.deadline } })
      } else if (left <= 0 && -left < OVERDUE_LOOKBACK_MS) {
        const n = Math.floor(-left / HOUR)
        const hourSlot = `${new Date(t.deadline).toISOString()}#${n}`
        if (!t.deadline_overdue_notified) {
          out.push({ ...base, title: `Overdue: ${t.title}`, message: 'This task is overdue — mark it done or reschedule.', priority: 4, tags: ['warning'],
            claim: { type: 'flag', field: 'overdue', deadline: t.deadline },
            // A late first alert (e.g. 07:00 after quiet hours) also counts as this hour's follow-up.
            alsoLog: n >= 1 ? { kind: 'overdue_hourly', slot: hourSlot } : null })
        } else {
          if (n >= 1 && n <= MAX_OVERDUE_FOLLOWUPS) {
            out.push({ ...base, title: `Still overdue: ${t.title}`, message: `${n}h overdue — mark it done or reschedule.`, priority: 3, tags: ['warning'],
              claim: { type: 'log', kind: 'overdue_hourly', slot: hourSlot } })
          }
        }
      }
      continue
    }

    // Recurring tasks with a reminder time
    const r = t.recurring_reminder_minutes
    if (r == null || !t.recurrence_type) continue
    const today = toDay(nowLocal)
    const local = {
      ...t,
      created_at: t.created_at ? wallClock(t.created_at, tz) : undefined,
      last_completed_at: t.last_completed_at ? wallClock(t.last_completed_at, tz) : null,
    }
    if (!isRecurringOnDate(local, today)) continue
    if (isCoveredAhead(local, today, today)) continue            // done today / done early for this one
    const todayKey = dateKey(today)
    if ((doneOn.get(t.id) || []).some(ms => dateKey(wallClock(ms, tz)) === todayKey)) continue

    // Created today after its reminder time (new tasks default the reminder to
    // "now") → start from the next occurrence instead of nagging straight away.
    if (local.created_at && dateKey(local.created_at) === todayKey &&
        local.created_at.getHours() * 60 + local.created_at.getMinutes() >= r) continue

    const k = Math.floor((nowMins - r) / 60)                       // -3..-1 before, 0 at, 1.. after
    if (k < -PRE_REMINDER_HOURS || k >= MAX_RECURRING_OVERDUE) continue
    if (quiet && k !== 0) continue

    let title, message, priority = 3, tags = ['repeat']
    if (k < 0) {
      const hoursLeft = Math.ceil((r - nowMins) / 60)
      title = hoursLeft <= 1 ? `Due in ~1h: ${t.title}` : `Reminder in ${hoursLeft}h: ${t.title}`
      message = `Scheduled for ${hhmm(r)}`
    } else if (k === 0) {
      title = `Due now: ${t.title}`
      message = 'Mark this recurring task as done for today.'
      priority = 4
    } else {
      title = `Still overdue (${k}h): ${t.title}`
      message = 'Mark this recurring task as done for today.'
      tags = ['warning']
    }
    out.push({ ...base, title, message, priority, tags, claim: { type: 'log', kind: 'recurring', slot: `${todayKey}#${k}` } })
  }
  return out
}

// ── Delivery ─────────────────────────────────────────────────────────────────

async function claim(db, item) {
  const c = item.claim
  if (c.type === 'flag') {
    const col = c.field === 'overdue' ? 'deadline_overdue_notified' : 'deadline_notified'
    const patch = c.field === 'overdue' ? { deadline_overdue_notified: true, deadline_notified: true } : { deadline_notified: true }
    // Only wins if nobody else claimed it and the deadline hasn't just changed.
    const { data, error } = await db.from('tasks').update(patch)
      .eq('id', item.task_id).eq(col, false).eq('deadline', c.deadline).select('id')
    return !error && data?.length === 1 ? { release: () => db.from('tasks').update({ [col]: false }).eq('id', item.task_id).eq('deadline', c.deadline) } : null
  }
  const { data, error } = await db.from('notification_log')
    .upsert({ user_id: item.user_id, task_id: item.task_id, kind: c.kind, slot: c.slot },
      { onConflict: 'task_id,kind,slot', ignoreDuplicates: true })
    .select('id')
  return !error && data?.length === 1 ? { release: () => db.from('notification_log').delete().eq('id', data[0].id) } : null
}

async function sendNtfy({ topic, title, message, priority, tags }) {
  try {
    const res = await fetch('https://ntfy.sh/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic, title, message, priority, tags }),
      signal: AbortSignal.timeout(8000),
    })
    return res.ok
  } catch {
    return false
  }
}

async function deliver(db, item) {
  const claimed = await claim(db, item)
  if (!claimed) return 'skipped'                 // already sent (or being sent) elsewhere
  if (await sendNtfy(item)) {
    if (item.alsoLog) {
      await db.from('notification_log').upsert(
        { user_id: item.user_id, task_id: item.task_id, ...item.alsoLog },
        { onConflict: 'task_id,kind,slot', ignoreDuplicates: true })
    }
    return 'sent'
  }
  await claimed.release()                        // let the next run try again
  return 'failed'
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function handle(req) {
  const db = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: ok } = await db.rpc('tracku_check_cron_secret', { s: req.headers.get('x-cron-secret') || '' })
  if (ok !== true) return json({ error: 'unauthorized' }, 401)

  const now = new Date()
  const { data: users, error: uErr } = await db.from('user_settings')
    .select('user_id, ntfy_topic, timezone').not('ntfy_topic', 'is', null)
  if (uErr) return json({ error: uErr.message }, 500)
  if (!users.length) return json({ sent: 0 })
  const ids = users.map(u => u.user_id)

  const [oneTime, recurring, history] = await Promise.all([
    db.from('tasks')
      .select('id, user_id, title, status, archived, is_recurring, deadline, deadline_notified, deadline_overdue_notified')
      .in('user_id', ids).eq('is_recurring', false).eq('archived', false).neq('status', 'done')
      .gte('deadline', new Date(now.getTime() - OVERDUE_LOOKBACK_MS).toISOString())
      .lte('deadline', new Date(now.getTime() + SOON_MS).toISOString()),
    db.from('tasks')
      .select('id, user_id, title, archived, is_recurring, recurrence_type, recurrence_config, recurring_reminder_minutes, created_at, last_completed_at, last_due_at')
      .in('user_id', ids).eq('is_recurring', true).eq('archived', false).not('recurring_reminder_minutes', 'is', null),
    db.from('recurring_history')
      .select('task_id, completed_at')
      .in('user_id', ids).eq('was_completed', true)
      .gte('completed_at', new Date(now.getTime() - 48 * HOUR).toISOString()),
  ])
  // One failing query shouldn't stop the other kind of reminder.
  const errors = [oneTime, recurring, history].filter(r => r.error).map(r => r.error.message)
  if (history.error && !recurring.error) recurring.data = []   // can't tell what's done today → stay quiet
  const plan = planReminders({ users, tasks: [...(oneTime.data || []), ...(recurring.data || [])], history: history.data || [], now })
  const results = await Promise.all(plan.map(item => deliver(db, item)))

  // Housekeeping once an hour: forget reminders older than 3 days.
  if (now.getUTCMinutes() === 0) {
    await db.from('notification_log').delete().lt('sent_at', new Date(now.getTime() - 72 * HOUR).toISOString())
  }

  const count = s => results.filter(r => r === s).length
  return json({ sent: count('sent'), failed: count('failed'), skipped: count('skipped'), ...(errors.length ? { errors } : {}) })
}

if (typeof Deno !== 'undefined') Deno.serve(handle)
