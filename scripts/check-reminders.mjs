// Checks the send-reminders Edge Function without deploying it:
//  1. its copy of the recurrence maths is identical to src/lib/recurrence.js
//  2. planReminders() sends the right reminders at the right times
// Run: npm run check:reminders
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const fnPath = new URL('../supabase/functions/send-reminders/index.ts', import.meta.url)
const fnSrc = readFileSync(fnPath, 'utf8')
const recSrc = readFileSync(new URL('../src/lib/recurrence.js', import.meta.url), 'utf8')
assert.ok(fnSrc.includes(recSrc), 'send-reminders/index.ts has a stale copy of src/lib/recurrence.js — paste the current file between the BEGIN/END markers')

// Node can't load Deno's `npm:` import — stub it and load the rest as-is.
const importLine = "import { createClient } from 'npm:@supabase/supabase-js@2'"
assert.ok(fnSrc.includes(importLine), 'expected the supabase-js import line')
const tmp = join(mkdtempSync(join(tmpdir(), 'tracku-fn-')), 'index.mjs')
writeFileSync(tmp, fnSrc.replace(importLine, 'const createClient = null'))
const { planReminders, wallClock } = await import(pathToFileURL(tmp).href)

let passed = 0
function check(name, fn) {
  try { fn(); passed++ } catch (e) { console.error(`✗ ${name}\n  ${e.message}`); process.exitCode = 1 }
}

const IST = 'Asia/Kolkata'
const user = { user_id: 'u1', ntfy_topic: 'topic', timezone: IST }
// An instant given as India wall-clock time.
const ist = s => new Date(s + '+05:30')
const plan = (tasks, now, history = [], users = [user]) => planReminders({ users, tasks, history, now })
const titles = (tasks, now, history) => plan(tasks, now, history).map(p => p.title)

const oneTime = (o = {}) => ({ id: 't1', user_id: 'u1', title: 'Pay rent', status: 'not_started', archived: false,
  is_recurring: false, deadline: ist('2026-11-27T18:00:00').toISOString(), deadline_notified: false, deadline_overdue_notified: false, ...o })

const daily = (o = {}) => ({ id: 'r1', user_id: 'u1', title: 'Gym', archived: false, is_recurring: true,
  recurrence_type: 'daily', recurrence_config: {}, recurring_reminder_minutes: 11 * 60 + 30,
  created_at: ist('2026-11-01T10:00:00').toISOString(), last_completed_at: null, last_due_at: null, ...o })

// ── wall clock ──
check('wallClock converts to India time', () => {
  const d = wallClock(new Date('2026-11-27T20:00:00Z'), IST)   // 01:30 next day in India
  assert.equal(d.getDate(), 28); assert.equal(d.getHours(), 1); assert.equal(d.getMinutes(), 30)
})

// ── one-time deadlines ──
check('nothing 3h before the deadline', () => assert.deepEqual(titles([oneTime()], ist('2026-11-27T15:00:00')), []))
check('due-soon warning inside 2h', () => {
  const p = plan([oneTime()], ist('2026-11-27T16:40:00'))
  assert.equal(p.length, 1); assert.equal(p[0].title, 'Due in 1h 20m.'); assert.equal(p[0].claim.field, 'soon')
})
check('no repeat once warned', () => assert.deepEqual(titles([oneTime({ deadline_notified: true })], ist('2026-11-27T17:00:00')), []))
check('overdue alert after the deadline', () => {
  const p = plan([oneTime({ deadline_notified: true })], ist('2026-11-27T18:01:00'))
  assert.equal(p[0].title, 'Overdue: Pay rent'); assert.equal(p[0].claim.field, 'overdue')
})
check('overdue alert even if the soon warning was missed', () =>
  assert.deepEqual(titles([oneTime()], ist('2026-11-27T18:05:00')), ['Overdue: Pay rent']))
check('no follow-up inside the first hour', () =>
  assert.deepEqual(titles([oneTime({ deadline_overdue_notified: true })], ist('2026-11-27T18:30:00')), []))
check('hourly follow-ups, one slot per hour', () => {
  const a = plan([oneTime({ deadline_overdue_notified: true })], ist('2026-11-27T19:05:00'))
  const b = plan([oneTime({ deadline_overdue_notified: true })], ist('2026-11-27T19:55:00'))
  const c = plan([oneTime({ deadline_overdue_notified: true })], ist('2026-11-27T20:00:00'))
  assert.equal(a[0].message, '1h overdue — mark it done or reschedule.')
  assert.equal(a[0].claim.slot, b[0].claim.slot)       // same hour → same slot → sent once
  assert.notEqual(a[0].claim.slot, c[0].claim.slot)
})
check('follow-ups stop after 10', () => {
  const t = oneTime({ deadline_overdue_notified: true, deadline: ist('2026-11-27T10:00:00').toISOString() })
  assert.equal(plan([t], ist('2026-11-27T20:30:00')).length, 1)   // 10h
  assert.equal(plan([t], ist('2026-11-27T21:30:00')).length, 0)   // 11h
})

// ── quiet hours (22:00–07:00 local) ──
const eod = (o = {}) => oneTime({ deadline: ist('2026-11-27T23:59:59').toISOString(), ...o })   // Today-page quick add
check('quiet: no due-soon warning at 22:30', () => assert.deepEqual(titles([eod()], ist('2026-11-27T22:30:00')), []))
check('quiet: no overdue alert at 00:30', () => assert.deepEqual(titles([eod()], ist('2026-11-28T00:30:00')), []))
check('quiet: no follow-ups overnight', () => assert.deepEqual(titles([eod({ deadline_overdue_notified: true })], ist('2026-11-28T03:00:00')), []))
check('overnight overdue → one alert at 07:00 that also fills that hour', () => {
  const p = plan([eod()], ist('2026-11-28T07:00:00'))
  assert.deepEqual(p.map(x => x.title), ['Overdue: Pay rent'])
  assert.deepEqual(p[0].alsoLog, { kind: 'overdue_hourly', slot: `${new Date(eod().deadline).toISOString()}#7` })
  const next = plan([eod({ deadline_overdue_notified: true })], ist('2026-11-28T07:01:00'))
  assert.equal(next[0].claim.slot, p[0].alsoLog.slot)   // same slot → already logged → not sent again
})
check('quiet: a reminder time you set still fires (Due now at 23:00)', () => {
  const late = daily({ recurring_reminder_minutes: 23 * 60 })
  assert.deepEqual(titles([late], ist('2026-11-27T23:00:00')), ['Due now: Gym'])
  assert.deepEqual(titles([late], ist('2026-11-27T21:00:00')), ['Reminder in 2h: Gym'])
  assert.deepEqual(titles([late], ist('2026-11-27T22:00:00')), [])     // pre-reminder inside quiet hours
})

// ── new recurring task (reminder defaults to "now") ──
check('created after its reminder time today → nothing until next time', () => {
  const t = daily({ created_at: ist('2026-11-27T14:05:00').toISOString(), recurring_reminder_minutes: 14 * 60 + 5 })
  assert.deepEqual(titles([t], ist('2026-11-27T14:06:00')), [])
  assert.deepEqual(titles([t], ist('2026-11-28T14:05:00')), ['Due now: Gym'])
})
check('created before its reminder time today → reminds today', () => {
  const t = daily({ created_at: ist('2026-11-27T08:00:00').toISOString() })
  assert.deepEqual(titles([t], ist('2026-11-27T11:30:00')), ['Due now: Gym'])
})
check('old overdue tasks are not dug up', () => assert.deepEqual(titles([oneTime()], ist('2026-11-29T10:00:00')), []))
check('done / archived / no topic → nothing', () => {
  const at = ist('2026-11-27T18:05:00')
  assert.equal(plan([oneTime({ status: 'done' })], at).length, 0)
  assert.equal(plan([oneTime({ archived: true })], at).length, 0)
  assert.equal(plan([oneTime()], at, [], [{ ...user, ntfy_topic: null }]).length, 0)
})

// ── recurring ──
check('nothing before the 3h window', () => assert.deepEqual(titles([daily()], ist('2026-11-27T08:29:00')), []))
check('pre-reminders 3h / 2h / ~1h, then due, then hourly', () => {
  assert.deepEqual(titles([daily()], ist('2026-11-27T08:30:00')), ['Reminder in 3h: Gym'])
  assert.deepEqual(titles([daily()], ist('2026-11-27T09:45:00')), ['Reminder in 2h: Gym'])
  assert.deepEqual(titles([daily()], ist('2026-11-27T10:30:00')), ['Due in ~1h: Gym'])
  assert.deepEqual(titles([daily()], ist('2026-11-27T11:30:00')), ['Due now: Gym'])
  assert.deepEqual(titles([daily()], ist('2026-11-27T13:40:00')), ['Still overdue (2h): Gym'])
})
check('recurring follow-ups stop at quiet hours / after 10', () => {
  assert.equal(plan([daily()], ist('2026-11-27T22:30:00')).length, 0)   // 11:30 reminder, k = 11, quiet anyway
  const early = daily({ recurring_reminder_minutes: 9 * 60 })
  assert.equal(plan([early], ist('2026-11-27T18:00:00')).length, 1)     // k = 9
  assert.equal(plan([early], ist('2026-11-27T19:00:00')).length, 0)     // k = 10
})
check('slot is per day + hour', () => {
  const a = plan([daily()], ist('2026-11-27T11:31:00'))[0].claim.slot
  const b = plan([daily()], ist('2026-11-27T12:29:00'))[0].claim.slot
  const c = plan([daily()], ist('2026-11-28T11:31:00'))[0].claim.slot
  assert.equal(a, b); assert.notEqual(a, c); assert.equal(a, '2026-11-27#0')
})
check('done today (marked in app) → silent', () => {
  const t = daily({ last_completed_at: ist('2026-11-27T07:00:00').toISOString(), last_due_at: '2026-11-27' })
  assert.deepEqual(titles([t], ist('2026-11-27T12:00:00')), [])
})
check('done today (history only) → silent', () => {
  assert.deepEqual(titles([daily()], ist('2026-11-27T12:00:00'), [{ task_id: 'r1', completed_at: ist('2026-11-27T00:10:00').toISOString() }]), [])
})
check('done yesterday → reminds today', () => {
  const t = daily({ last_completed_at: ist('2026-11-26T21:00:00').toISOString(), last_due_at: '2026-11-26' })
  assert.deepEqual(titles([t], ist('2026-11-27T11:30:00'), [{ task_id: 'r1', completed_at: ist('2026-11-26T21:00:00').toISOString() }]), ['Due now: Gym'])
})
check('done late last night (after midnight UTC, before midnight India) counts for the right day', () => {
  // 23:50 India on the 26th = 18:20 UTC on the 26th; 00:20 India on the 27th = 18:50 UTC on the 26th.
  const t = daily({ last_completed_at: ist('2026-11-27T00:20:00').toISOString(), last_due_at: '2026-11-27' })
  assert.deepEqual(titles([t], ist('2026-11-27T11:30:00')), [])
})
check('weekly: only on its days', () => {
  const t = daily({ recurrence_type: 'weekly', recurrence_config: { days: [1] } })   // Mondays
  assert.deepEqual(titles([t], ist('2026-11-27T11:30:00')), [])                      // Fri 27 Nov
  assert.deepEqual(titles([t], ist('2026-11-30T11:30:00')), ['Due now: Gym'])        // Mon 30 Nov
})
check('weekly done early (Sat for Mon) → silent on Monday', () => {
  const t = daily({ recurrence_type: 'weekly', recurrence_config: { days: [1] },
    last_completed_at: ist('2026-11-28T12:00:00').toISOString(), last_due_at: '2026-11-30' })
  assert.deepEqual(titles([t], ist('2026-11-30T11:30:00')), [])
})
check('monthly 31st → last day of a 30-day month', () => {
  const t = daily({ recurrence_type: 'monthly', recurrence_config: { day: 31 } })
  assert.deepEqual(titles([t], ist('2026-11-30T11:30:00')), ['Due now: Gym'])
})
check('not before the task existed', () => {
  const t = daily({ created_at: ist('2026-11-28T08:00:00').toISOString() })
  assert.deepEqual(titles([t], ist('2026-11-27T11:30:00')), [])
})
check('reminder time in another time zone', () => {
  const ny = { ...user, timezone: 'America/New_York' }
  // 11:30 in New York on 27 Nov = 16:30 UTC
  const p = planReminders({ users: [ny], tasks: [daily()], history: [], now: new Date('2026-11-27T16:30:00Z') })
  assert.equal(p[0]?.title, 'Due now: Gym')
})
check('bad time zone falls back to India time', () => {
  const p = planReminders({ users: [{ ...user, timezone: 'Not/AZone' }], tasks: [daily()], history: [], now: ist('2026-11-27T11:30:00') })
  assert.equal(p[0]?.title, 'Due now: Gym')
})
check('recurring without reminder time → nothing', () =>
  assert.deepEqual(titles([daily({ recurring_reminder_minutes: null })], ist('2026-11-27T11:30:00')), []))

console.log(`${passed} checks passed${process.exitCode ? ', some FAILED' : ''}`)
