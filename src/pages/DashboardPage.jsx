// Stats page (/dashboard). Reads tasks, time_logs, recurring_history and tags straight from
// Supabase (RLS limits rows to the signed-in user) and computes everything client-side.
import { useState, useEffect, useMemo, useRef } from 'react'
import { format, subDays, startOfDay, isSameDay } from 'date-fns'
import clsx from 'clsx'
import { supabase } from '../lib/supabase'
import { useToday } from '../hooks/useToday'
import { useOnResume } from '../hooks/useOnResume'
import { useStatuses } from '../hooks/useStatuses'
import { buildLog } from '../lib/routineLog'
import Segmented from '../components/ui/Segmented'

// Stats (Ledger): one period at a time (Week · Month · 3 months), each number
// compared with the period before. Done per day (tasks + routines), time by tag,
// routine rates, where the time went, and a few plain-language insights.

const PERIODS = [
  { id: 'week', label: 'Week', days: 7, cmp: 'last week' },
  { id: 'month', label: 'Month', days: 30, cmp: 'previous 30 days' },
  { id: 'q', label: '3 months', days: 91, cmp: 'previous 3 months' },
]
// One day in milliseconds.
const DAY = 864e5

// Seconds → "1h 05m" / "12m".
function dur(sec) {
  if (!sec) return '0m'
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60)
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}
// Whole-number percent, or null when there is nothing to divide by.
const pctOf = (a, b) => b ? Math.round(a / b * 100) : null

// Stats route. Props: session. Refetches on period change, at midnight (useToday) and on app resume.
export default function DashboardPage({ session }) {
  const uid = session.user.id
  const { statuses } = useStatuses(uid)
  const [period, setPeriod] = useState(() => localStorage.getItem('tracku_stats_period') || 'week')
  const [raw, setRaw] = useState(null)
  const seq = useRef(0)
  const today = useToday()
  const P = PERIODS.find(p => p.id === period) || PERIODS[0]

  async function load() {
    // seq guards against out-of-order responses when the period is switched quickly.
    const id = ++seq.current
    // Fetch two periods' worth so each number can be compared with the one before.
    const since = startOfDay(subDays(new Date(), P.days * 2 - 1)).toISOString()
    const [done, logs, routines, hist, active, tags] = await Promise.all([
      // Relies on DB triggers: tasks.status mirrors status_id and completed_at is set on done.
      supabase.from('tasks').select('*, task_tags(tags(id, name, color))').eq('user_id', uid).eq('status', 'done').neq('archived', true).gte('completed_at', since),
      supabase.from('time_logs').select('task_id, started_at, ended_at, duration_seconds').eq('user_id', uid).gte('ended_at', since),
      supabase.from('tasks').select('*').eq('user_id', uid).eq('is_recurring', true).neq('archived', true),
      supabase.from('recurring_history').select('*').eq('user_id', uid).gte('completed_at', since),
      supabase.from('tasks').select('id, title, deadline, status').eq('user_id', uid).neq('status', 'done').neq('archived', true),
      supabase.from('tags').select('*'),
    ])
    // Tasks behind the time logs (for titles and tags).
    const ids = [...new Set((logs.data || []).map(l => l.task_id).filter(Boolean))]
    const logTasks = ids.length ? (await supabase.from('tasks').select('id, title, is_recurring, task_tags(tags(id, name, color))').in('id', ids)).data || [] : []
    if (id !== seq.current) return
    setRaw({ done: done.data || [], logs: logs.data || [], routines: (routines.data || []).filter(t => !t.archived), hist: hist.data || [], active: active.data || [], tags: tags.data || [], logTasks })
  }

  useEffect(() => { load() }, [uid, today, period]) // eslint-disable-line react-hooks/exhaustive-deps
  useOnResume(() => load())

  const s = useMemo(() => {
    if (!raw) return null
    // "Canceled"-type custom statuses are stored as status 'done' too; exclude them from "done".
    const canceled = new Set(statuses.filter(st => st.type === 'canceled').map(st => st.id))
    const now = new Date()
    const end = now.getTime()
    const start = startOfDay(subDays(now, P.days - 1)).getTime()
    const pStart = start - P.days * DAY
    const inCur = t => t >= start && t <= end, inPrev = t => t >= pStart && t < start
    const done = raw.done.filter(t => !t.is_recurring && t.completed_at && !canceled.has(t.status_id))
    const doneAt = t => new Date(t.completed_at).getTime()
    const cur = done.filter(t => inCur(doneAt(t))), prev = done.filter(t => inPrev(doneAt(t)))

    // Seconds of a time log inside [from, to]. Logs with bad timestamps count whole by end time.
    const secs = (l, from, to) => {
      const a = new Date(l.started_at).getTime(), b = new Date(l.ended_at).getTime()
      if (!Number.isFinite(a) || !Number.isFinite(b)) return (b >= from && b <= to) ? (l.duration_seconds || 0) : 0
      return Math.max(0, Math.floor((Math.min(b, to) - Math.max(a, from)) / 1000))
    }
    const timeCur = raw.logs.reduce((n, l) => n + secs(l, start, end), 0)
    const timePrev = raw.logs.reduce((n, l) => n + secs(l, pStart, start), 0)

    // Routines: occurrences in each period.
    const logs = raw.routines.map(r => ({ r, log: buildLog(r, raw.hist, P.days * 2) }))
    // [done, due] routine occurrences in a window. Today's not-yet-done run is not a miss.
    const occ = (from, to) => { let d = 0, a = 0; logs.forEach(({ log }) => log.forEach(e => { const t = e.date.getTime(); if (t >= from && t <= to && (!e.today || e.done)) { a++; if (e.done) d++ } })); return [d, a] }
    const [rd, ra] = occ(start, end), [prd, pra] = occ(pStart, start - 1)

    const onTime = list => { const w = list.filter(t => t.deadline); return pctOf(w.filter(t => doneAt(t) <= new Date(t.deadline).setHours(23, 59, 59, 999)).length, w.length) }

    // Buckets: days (week/month) or weeks (3 months).
    const weekly = P.id === 'q'
    const nB = weekly ? 13 : P.days, size = weekly ? 7 * DAY : DAY
    const bStart = weekly ? end - nB * 7 * DAY : start
    const buckets = Array.from({ length: nB }, (_, i) => {
      const from = weekly ? startOfDay(new Date(bStart + i * size + DAY)).getTime() : start + i * DAY
      const to = from + size - 1
      return {
        from, label: weekly ? (i === nB - 1 ? 'This wk' : format(from, 'MMM d')) : isSameDay(from, now) ? 'Today' : format(from, P.id === 'week' ? 'EEE' : 'd'),
        today: !weekly && isSameDay(from, now) || (weekly && i === nB - 1),
        t: cur.filter(t => doneAt(t) >= from && doneAt(t) <= to).length,
        r: raw.hist.filter(h => h.was_completed !== false && new Date(h.completed_at).getTime() >= from && new Date(h.completed_at).getTime() <= to).length,
      }
    })
    // Squash a series into n bins for the small KPI sparkline.
    const spark = (vals, n = 8) => { const out = Array(n).fill(0); vals.forEach((v, i) => { out[Math.min(n - 1, Math.floor(i / vals.length * n))] += v }); return out }

    // Time by tag + top tasks.
    const tmap = Object.fromEntries(raw.logTasks.map(t => [t.id, t]))
    const byTag = {}, byTask = {}
    raw.logs.forEach(l => {
      const sec = secs(l, start, end); if (!sec) return
      const t = tmap[l.task_id], tag = t?.task_tags?.[0]?.tags
      // Time is attributed to the task's first tag only.
      const k = tag ? tag.id : 'none'
      byTag[k] = byTag[k] || { name: tag?.name || 'No tag', color: tag?.color || '#a1a1aa', sec: 0 }
      byTag[k].sec += sec
      if (t) { byTask[t.id] = byTask[t.id] || { title: t.title, tag: tag?.name, sec: 0 }; byTask[t.id].sec += sec }
    })
    const tags = Object.values(byTag).sort((a, b) => b.sec - a.sec)
    const top = Object.values(byTask).sort((a, b) => b.sec - a.sec).slice(0, 5)

    const routines = logs.map(({ r, log }) => {
      const inP = log.filter(e => e.date.getTime() >= start && (!e.today || e.done))
      return { id: r.id, title: r.title, rate: pctOf(inP.filter(e => e.done).length, inP.length), runs: log.filter(e => !e.today || e.done).slice(0, 12).reverse(), missed7: log.slice(0, 8).filter(e => !e.today && !e.done).length }
    }).filter(r => r.rate != null).sort((a, b) => b.rate - a.rate)

    // Insights.
    const ins = []
    const best = (weekly ? [] : buckets).reduce((m, b) => (b.t + b.r > (m?.t ?? -1) + (m?.r ?? 0) ? b : m), null)
    if (best && best.t + best.r > 0) ins.push({ icon: '🏆', text: <><b>{format(best.from, 'EEEE, MMM d')}</b> was your best day: {best.t + best.r} done.</> })
    const slip = routines.filter(r => r.missed7 >= 3).sort((a, b) => b.missed7 - a.missed7)[0]
    if (slip) ins.push({ icon: '📉', text: <><b>{slip.title}</b> is slipping: {slip.missed7} misses lately.</> })
    const overdue = raw.active.filter(t => t.deadline && new Date(t.deadline).getTime() < end).sort((a, b) => new Date(a.deadline) - new Date(b.deadline))
    if (overdue.length) ins.push({ icon: '⏰', text: <><b>{overdue.length} {overdue.length === 1 ? 'task' : 'tasks'}</b> overdue, oldest from {format(new Date(overdue[0].deadline), 'MMM d')}.</> })
    if (!ins.length) ins.push({ icon: '✨', text: <>Nothing overdue and no routine slipping. Nice.</> })

    return {
      kpis: [
        { k: 'Tasks done', v: cur.length, d: cur.length - prev.length, fmt: n => n, spark: spark(buckets.map(b => b.t)) },
        { k: 'Time tracked', v: dur(timeCur), d: timeCur - timePrev, fmt: n => dur(Math.abs(n)), spark: spark(buckets.map(() => 1)), noSpark: true },
        { k: 'Routine hit rate', v: pctOf(rd, ra), u: '%', d: (pctOf(rd, ra) ?? 0) - (pctOf(prd, pra) ?? 0), fmt: n => Math.abs(n) + '%', spark: spark(buckets.map(b => b.r)), na: ra === 0 },
        { k: 'On time', v: onTime(cur), u: '%', d: (onTime(cur) ?? 0) - (onTime(prev) ?? 0), fmt: n => Math.abs(n) + '%', spark: null, na: onTime(cur) == null },
      ],
      buckets, total: buckets.reduce((n, b) => n + b.t + b.r, 0), timeCur, tags, top, routines: routines.slice(0, 6), ins,
    }
  }, [raw, statuses, P])

  function pick(id) { setPeriod(id); localStorage.setItem('tracku_stats_period', id) }

  const seg = <Segmented value={period} onChange={pick} options={PERIODS.map(p => [p.id, p.label])} full className="md:w-auto" />
  const card = 'rounded-2xl border border-gray-200 dark:border-white/10 px-4 py-3.5 min-w-0'

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex flex-wrap md:flex-nowrap items-center gap-x-2.5 gap-y-2 px-4 md:px-6 py-2.5 md:py-0 md:h-14 border-b border-gray-100 dark:border-gray-800 shrink-0">
        <h1 className="text-title text-gray-900 dark:text-white">Stats</h1>
        <span className="text-meta text-gray-500 dark:text-gray-400">vs {P.cmp}</span>
        <span className="flex-1" />
        <div className="w-full md:w-auto">{seg}</div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {!s ? <p className="p-6 text-meta text-gray-500">Loading…</p> : (
          <div className="max-w-6xl mx-auto px-3 md:px-6 pt-4 pb-28 md:pb-10 grid grid-cols-1 md:grid-cols-12 gap-2.5 md:gap-3.5">
            {/* KPIs */}
            <div className="md:col-span-12 grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3.5">
              {s.kpis.map(k => {
                const up = k.d > 0, flat = !k.d
                return (
                  <div key={k.k} className={card}>
                    <p className="text-[12px] text-gray-500 dark:text-gray-400">{k.k}</p>
                    <p className="text-[22px] md:text-[26px] font-[650] tracking-[-0.025em] tabular-nums text-gray-900 dark:text-white mt-0.5">
                      {k.na ? '—' : k.v}{!k.na && k.u && <span className="text-[14px] font-medium text-gray-500">{k.u}</span>}
                    </p>
                    {!k.na && (
                      <p className={clsx('text-[11.5px] mt-0.5 tabular-nums', flat ? 'text-gray-500' : up ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300')}>
                        {flat ? 'Same as' : `${up ? '▲' : '▼'} ${k.fmt(k.d)}`} <span className="text-gray-500 dark:text-gray-400">{flat ? '' : 'vs'} {P.cmp}</span>
                      </p>
                    )}
                    {k.spark && !k.noSpark && (
                      <div className="mt-2 h-[22px] flex items-end gap-[2px]" aria-hidden>
                        {(() => { const mx = Math.max(...k.spark, 1); return k.spark.map((v, i) => <i key={i} className={clsx('flex-1 rounded-[2px]', i === k.spark.length - 1 ? 'bg-accent-600 dark:bg-accent-400' : 'bg-accent-200 dark:bg-accent-900')} style={{ height: `${Math.max(8, v / mx * 100)}%` }} />) })()}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Insights */}
            <div className="md:col-span-12 flex flex-col md:flex-row gap-2 md:gap-2.5">
              {s.ins.map((x, i) => <div key={i} className="flex-1 rounded-xl bg-gray-50 dark:bg-white/[0.04] px-3.5 py-2.5 text-[13px] leading-snug text-gray-700 dark:text-gray-200 [&_b]:font-semibold [&_b]:text-gray-900 dark:[&_b]:text-white">{x.icon} {x.text}</div>)}
            </div>

            {/* Done per day */}
            <div className={clsx(card, 'md:col-span-8')}>
              <p className="flex justify-between items-baseline text-[13px] font-semibold text-gray-900 dark:text-white mb-2">Done per {P.id === 'q' ? 'week' : 'day'}<span className="text-[12px] font-medium text-gray-500">{s.total} total</span></p>
              {(() => {
                const mx = Math.max(...s.buckets.map(b => b.t + b.r), 1)
                return (
                  <>
                    <div className="relative h-[150px] md:h-[170px] flex items-end gap-[3px] md:gap-1.5 border-b border-gray-100 dark:border-white/[0.08]">
                      {[1, 0.5].map(f => <span key={f} className="absolute inset-x-0 border-t border-dashed border-gray-100 dark:border-white/[0.06]" style={{ bottom: `${f * 100}%` }}><b className="absolute right-0 -top-3.5 text-[10px] font-medium text-gray-500">{Math.round(mx * f)}</b></span>)}
                      {s.buckets.map(b => (
                        <div key={b.from} className="group relative flex-1 h-full flex flex-col justify-end">
                          <span className="hidden group-hover:block absolute bottom-[calc(100%+4px)] left-1/2 -translate-x-1/2 z-10 whitespace-nowrap rounded-md bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-[11px] px-1.5 py-1">{format(b.from, P.id === 'q' ? "'Week of' MMM d" : 'EEE, MMM d')}: {b.t} tasks · {b.r} routines</span>
                          <div className="rounded-t-[3px] bg-accent-200 dark:bg-accent-900" style={{ height: `${b.r / mx * 100}%` }} />
                          <div className={clsx('bg-accent-600 dark:bg-accent-400', !b.r && 'rounded-t-[3px]')} style={{ height: `${b.t / mx * 100}%` }} />
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-[3px] md:gap-1.5 mt-1.5">
                      {s.buckets.map((b, i) => <span key={b.from} className={clsx('flex-1 text-center text-[10.5px] truncate', b.today ? 'text-accent-600 dark:text-accent-400 font-semibold' : 'text-gray-500')}>{P.id === 'month' && i % 5 && !b.today ? '' : <span className={clsx(P.id !== 'week' && i % 10 && !b.today && 'hidden md:inline')}>{b.label}</span>}</span>)}
                    </div>
                    <div className="flex gap-3.5 text-[11.5px] text-gray-500 mt-2.5">
                      <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-[2px] bg-accent-600 dark:bg-accent-400" />Tasks</span>
                      <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-[2px] bg-accent-200 dark:bg-accent-900" />Routines</span>
                    </div>
                  </>
                )
              })()}
            </div>

            {/* Time by tag */}
            <div className={clsx(card, 'md:col-span-4')}>
              <p className="flex justify-between items-baseline text-[13px] font-semibold text-gray-900 dark:text-white mb-2">Time by tag<span className="text-[12px] font-medium text-gray-500 tabular-nums">{dur(s.timeCur)}</span></p>
              {s.tags.length === 0 ? <p className="text-meta text-gray-500 py-4">No time tracked in this period. Start a timer from any task.</p>
                : s.tags.map(t => (
                  <div key={t.name} className="grid grid-cols-[88px_1fr_44px] gap-2.5 items-center text-[12.5px] py-1.5">
                    <span className="flex items-center gap-1.5 min-w-0"><i className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: t.color }} /><span className="truncate text-gray-800 dark:text-gray-100">{t.name}</span></span>
                    <span className="h-2 rounded-full bg-gray-100 dark:bg-white/[0.06] overflow-hidden"><i className="block h-full rounded-full" style={{ width: `${pctOf(t.sec, s.timeCur)}%`, background: t.color }} /></span>
                    <span className="text-right text-gray-500 tabular-nums">{pctOf(t.sec, s.timeCur)}%</span>
                  </div>
                ))}
            </div>

            {/* Routines */}
            <div className={clsx(card, 'md:col-span-6')}>
              <p className="flex justify-between items-baseline text-[13px] font-semibold text-gray-900 dark:text-white mb-1">Routines<span className="text-[12px] font-medium text-gray-500">last 12 runs</span></p>
              {s.routines.length === 0 ? <p className="text-meta text-gray-500 py-4">No routines due in this period.</p>
                : s.routines.map(r => (
                  <div key={r.id} className="grid grid-cols-[1fr_auto_40px] gap-2.5 items-center py-2 border-b last:border-b-0 border-gray-100 dark:border-white/[0.06] text-[13px]">
                    <span className="truncate text-gray-800 dark:text-gray-100">{r.title}</span>
                    <span className="flex gap-[2px]">{r.runs.map(e => <i key={e.key} className={clsx('w-2 h-2 rounded-[2px]', e.done ? 'bg-accent-600 dark:bg-accent-400' : 'bg-gray-200 dark:bg-white/10')} />)}</span>
                    <span className="text-right tabular-nums font-semibold text-gray-700 dark:text-gray-200">{r.rate}%</span>
                  </div>
                ))}
            </div>

            {/* Where the time went */}
            <div className={clsx(card, 'md:col-span-6')}>
              <p className="flex justify-between items-baseline text-[13px] font-semibold text-gray-900 dark:text-white mb-1">Where the time went<span className="text-[12px] font-medium text-gray-500">top {s.top.length || 5}</span></p>
              {s.top.length === 0 ? <p className="text-meta text-gray-500 py-4">Nothing tracked yet in this period.</p>
                : s.top.map(t => (
                  <div key={t.title} className="flex justify-between gap-3 py-2 border-b last:border-b-0 border-gray-100 dark:border-white/[0.06] text-[13px]">
                    <span className="min-w-0"><span className="block truncate text-gray-800 dark:text-gray-100">{t.title}</span>{t.tag && <span className="block text-[11.5px] text-gray-500">{t.tag}</span>}</span>
                    <span className="shrink-0 text-gray-500 tabular-nums">{dur(t.sec)}</span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
