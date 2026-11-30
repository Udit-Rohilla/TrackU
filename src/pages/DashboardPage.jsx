import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { format, subDays, isToday, startOfDay, endOfDay, formatDistanceToNowStrict } from 'date-fns'
import clsx from 'clsx'
import {
  ArrowRight, ChevronRight, Plus, Sun, CalendarDays, Repeat2, Settings, LayoutGrid,
  CheckCircle2, AlertCircle, Clock,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useToday } from '../hooks/useToday'
import { useOnResume } from '../hooks/useOnResume'
import { useStatuses } from '../hooks/useStatuses'

function formatDuration(seconds) {
  if (!seconds || seconds < 60) return `${seconds || 0}s`
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (h === 0) return `${m}m`
  return `${h}h ${m}m`
}

function StatCard({ label, value, sub, subTone = 'muted', icon: Icon }) {
  return (
    <div className="card p-4 flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="eyebrow">{label}</span>
        {Icon && <Icon size={13} className="text-gray-300 dark:text-gray-500" />}
      </div>
      <span className="text-display tabular-nums text-gray-900 dark:text-white">{value}</span>
      {sub && (
        <span className={clsx('text-meta', {
          muted: 'text-gray-500 dark:text-gray-400',
          good:  'text-green-600 dark:text-green-400',
          bad:   'text-red-500 dark:text-red-400',
        }[subTone])}>{sub}</span>
      )}
    </div>
  )
}

function Collapsible({ title, summary, children }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2.5 px-4 py-3 text-left"
        aria-expanded={open}
      >
        <ChevronRight size={14} className={clsx('text-gray-500 transition-transform duration-200', open && 'rotate-90')} />
        <span className="text-body font-semibold text-gray-900 dark:text-white">{title}</span>
        <span className="text-meta text-gray-500 dark:text-gray-400 truncate">{summary}</span>
      </button>
      {open && <div className="px-4 pb-4 animate-fade-up">{children}</div>}
    </div>
  )
}

export default function DashboardPage({ session }) {
  // Canceled statuses share the legacy 'done' text (so reminders stop) but must not
  // count as completed here. `*` instead of naming status_id: works before the v2 SQL too.
  const { statuses } = useStatuses(session.user.id)
  const canceledRef = useRef(new Set())
  useLayoutEffect(() => { canceledRef.current = new Set(statuses.filter(st => st.type === 'canceled').map(st => st.id)) })
  const [loading, setLoading]       = useState(true)
  const [stats, setStats]           = useState(null)
  const [weeklyData, setWeeklyData] = useState([])
  const [topStreaks, setTopStreaks]  = useState([])
  const [actionItems, setActionItems] = useState([])
  const [inProgressList, setInProgressList] = useState([])
  const navigate = useNavigate()
  const refetchTimer = useRef(null)
  const fetchSeq = useRef(0)

  const today = useToday()
  // Refetch on load, at midnight, and whenever the app comes back to the
  // foreground (catches other devices and running-timer drift realtime can't).
  useEffect(() => { fetchAll() }, [session.user.id, today])
  useOnResume(() => fetchAll())

  // Live updates while the page is open. Stats are aggregates, so any task change
  // triggers a full (debounced) recompute rather than patching a single row.
  useEffect(() => {
    const channel = supabase
      .channel('dashboard-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `user_id=eq.${session.user.id}` }, () => {
        clearTimeout(refetchTimer.current)
        refetchTimer.current = setTimeout(fetchAll, 500)
      })
      .subscribe()
    return () => {
      clearTimeout(refetchTimer.current)
      supabase.removeChannel(channel)
    }
  }, [session.user.id])

  async function fetchAll() {
    const todayStart = startOfDay(new Date()).toISOString()
    const weekStart  = subDays(new Date(), 6)
    weekStart.setHours(0, 0, 0, 0)

    const reqId = ++fetchSeq.current
    const [
      { data: allActiveTasks },
      { data: doneWeekTasks },
      { data: timeLogs },
      { data: recurringTasks },
    ] = await Promise.all([
      supabase
        .from('tasks')
        .select('id, title, status, deadline, time_spent_seconds, timer_started_at')
        .eq('user_id', session.user.id)
        .neq('status', 'done')
        .neq('archived', true),
      // "Done" is when the task was completed (completed_at), not when it was
      // last edited — editing or reordering a done task must not count it again.
      supabase
        .from('tasks')
        .select('*')
        .eq('user_id', session.user.id)
        .eq('status', 'done')
        .neq('archived', true)
        .gte('completed_at', weekStart.toISOString()),
      supabase
        .from('time_logs')
        .select('started_at, ended_at, duration_seconds')
        .eq('user_id', session.user.id)
        .gte('ended_at', todayStart),
      supabase
        .from('tasks')
        .select('id, title, streak_count, recurrence_type')
        .eq('user_id', session.user.id)
        .eq('is_recurring', true)
        .neq('archived', true)
        .gt('streak_count', 0)
        .order('streak_count', { ascending: false })
        .limit(5),
    ])

    if (reqId !== fetchSeq.current) return          // a newer fetch is already on its way

    const nowMs = Date.now()
    const dayStartMs = startOfDay(new Date()).getTime()
    const inProgressTasks = (allActiveTasks || []).filter(t => t.status === 'in_progress')
    // One definition everywhere: overdue = past its deadline and not done.
    const overdueTasks    = (allActiveTasks || []).filter(t =>
      t.deadline && new Date(t.deadline).getTime() < nowMs
    )

    // Only the part of each session that happened today counts.
    const timeLoggedToday = (timeLogs || []).reduce((sum, l) => {
      const start = new Date(l.started_at).getTime()
      const end   = new Date(l.ended_at).getTime()
      if (!Number.isFinite(start) || !Number.isFinite(end)) return sum + (l.duration_seconds || 0)
      return sum + Math.max(0, Math.floor((end - Math.max(start, dayStartMs)) / 1000))
    }, 0)
    // Plus timers running right now, again only from midnight onward.
    const runningTime = (allActiveTasks || []).reduce((sum, t) => {
      if (!t.timer_started_at) return sum
      const start = Math.max(new Date(t.timer_started_at).getTime(), dayStartMs)
      return sum + Math.max(0, Math.floor((nowMs - start) / 1000))
    }, 0)

    // Build weekly chart data (last 7 days incl. today)
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = subDays(new Date(), 6 - i)
      d.setHours(0, 0, 0, 0)
      return d
    })
    const weekly = days.map(day => ({
      label: isToday(day) ? 'Today' : format(day, 'EEE'),
      isToday: isToday(day),
      count: (doneWeekTasks || []).filter(t => !canceledRef.current.has(t.status_id)).filter(t => {
        const td = new Date(t.completed_at)
        td.setHours(0, 0, 0, 0)
        return td.getTime() === day.getTime()
      }).length,
    }))

    const todayEnd = endOfDay(new Date())
    const due = (allActiveTasks || [])
      .filter(t => t.deadline && new Date(t.deadline) <= todayEnd)
      .sort((a, b) => new Date(a.deadline) - new Date(b.deadline))
    setActionItems(due)
    setInProgressList(inProgressTasks)

    setStats({
      dueToday:      due.length,
      openTasks:     (allActiveTasks || []).length,
      doneToday:     (doneWeekTasks || []).filter(t => !canceledRef.current.has(t.status_id)).filter(t => new Date(t.completed_at).getTime() >= dayStartMs).length,
      inProgress:    inProgressTasks.length,
      overdue:       overdueTasks.length,
      timeToday:     timeLoggedToday + runningTime,
    })
    setWeeklyData(weekly)
    setTopStreaks(recurringTasks || [])
    setLoading(false)
  }

  if (loading) return (
    <div className="flex items-center justify-center h-full text-sm text-gray-500">Loading…</div>
  )

  const maxWeeklyCount = Math.max(...weeklyData.map(d => d.count), 1)
  const weekTotal = weeklyData.reduce((s, d) => s + d.count, 0)

  const RECURRENCE_LABELS = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' }

  // The CTA's hover label is the payoff, not the verb.
  const ctaWin = stats.overdue > 0
    ? `Clear ${stats.overdue} overdue`
    : stats.dueToday > 0
      ? `Finish ${stats.dueToday} due today`
      : 'Nothing due — get ahead'

  const quickLinks = [
    { label: 'New task',  icon: Plus,         to: '/?add=1'    },
    { label: 'Today',     icon: Sun,          to: '/today'     },
    { label: 'Calendar',  icon: CalendarDays, to: '/calendar'  },
    { label: 'Recurring', icon: Repeat2,      to: '/recurring' },
    { label: 'Settings',  icon: Settings,     to: '/settings'  },
  ]

  return (
    <div className="flex flex-col h-full overflow-hidden">

      {/* Header — actions up top */}
      <div className="flex items-center justify-between gap-3 px-6 py-3.5 border-b border-gray-900/5 dark:border-white/5 shrink-0">
        <div className="min-w-0">
          <h1 className="text-title text-gray-900 dark:text-white">Dashboard</h1>
          <p className="eyebrow mt-0.5">{format(new Date(), 'EEEE, d MMMM')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => navigate('/')} className="btn-secondary hidden sm:inline-flex">
            <LayoutGrid size={13} /> Board
          </button>
          <button onClick={() => navigate('/today')} className="btn-primary cta-win min-w-[150px]">
            <span className="cta-default"><Sun size={13} /> Plan today</span>
            <span className="cta-hover">{ctaWin} <ArrowRight size={13} /></span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-5">
        <div className="max-w-3xl mx-auto space-y-3">

          {/* Primary numbers */}
          <div className="grid grid-cols-3 gap-3">
            <StatCard
              label="Done today"
              icon={CheckCircle2}
              value={stats.doneToday}
              sub={`${weekTotal} this week`}
              subTone={stats.doneToday > 0 ? 'good' : 'muted'}
            />
            <StatCard
              label="Overdue"
              icon={AlertCircle}
              value={stats.overdue}
              sub={stats.overdue === 0 ? 'all clear' : 'need attention'}
              subTone={stats.overdue > 0 ? 'bad' : 'good'}
            />
            <StatCard
              label="Time today"
              icon={Clock}
              value={formatDuration(stats.timeToday)}
              sub="logged so far"
            />
          </div>

          {/* This week */}
          <div className="card p-4">
            <div className="flex items-baseline gap-2 mb-4">
              <h2 className="text-body font-semibold text-gray-900 dark:text-white">Completed</h2>
              <span className="eyebrow">last 7 days</span>
            </div>
            <div className="flex items-end gap-2">
              {weeklyData.map((day, i) => (
                <div key={i} className="flex-1 flex flex-col items-center gap-1.5">
                  <span className="text-meta tabular-nums text-gray-500 dark:text-gray-400 h-4">
                    {day.count > 0 ? day.count : ''}
                  </span>
                  <div className="w-full flex items-end" style={{ height: '64px' }}>
                    <div
                      className={clsx(
                        'w-full rounded-md transition-all duration-500',
                        day.isToday ? 'bg-accent-500' : 'bg-gray-900/10 dark:bg-white/10',
                      )}
                      style={{ height: day.count === 0 ? '3px' : `${(day.count / maxWeeklyCount) * 64}px` }}
                    />
                  </div>
                  <span className={clsx(
                    'font-mono text-label uppercase',
                    day.isToday ? 'text-accent-600 dark:text-accent-400' : 'text-gray-500 dark:text-gray-400',
                  )}>
                    {day.label}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Action items */}
          <div className="card p-4">
            <div className="flex items-center gap-2 mb-2">
              <h2 className="text-body font-semibold text-gray-900 dark:text-white">Action items</h2>
              <span className="text-label font-mono px-1.5 py-px rounded bg-gray-900/5 dark:bg-white/10 text-gray-500 dark:text-gray-400">{actionItems.length}</span>
            </div>
            {actionItems.length === 0 ? (
              <p className="text-meta text-gray-500 dark:text-gray-400 py-2">Nothing overdue or due today.</p>
            ) : (
              <ul className="-mx-1.5">
                {actionItems.slice(0, 6).map(t => {
                  const late = new Date(t.deadline) < new Date()
                  return (
                    <li key={t.id}>
                      <button
                        onClick={() => navigate('/?task=' + t.id)}
                        className="w-full flex items-center gap-2.5 px-1.5 py-1.5 rounded-lg text-left hover:bg-gray-900/[0.04] dark:hover:bg-white/5 transition-colors"
                      >
                        <span className={clsx('w-3.5 h-3.5 rounded-full border-[1.5px] shrink-0', late ? 'border-red-400' : 'border-gray-300 dark:border-gray-600')} />
                        <span className="flex-1 truncate text-body text-gray-800 dark:text-gray-200">{t.title}</span>
                        <span className={clsx('font-mono text-meta shrink-0', late ? 'text-red-500 dark:text-red-400' : 'text-gray-500 dark:text-gray-400')}>
                          {late
                            ? `${formatDistanceToNowStrict(new Date(t.deadline))} late`
                            : format(new Date(t.deadline), 'HH:mm')}
                        </span>
                      </button>
                    </li>
                  )
                })}
                {actionItems.length > 6 && (
                  <li>
                    <button onClick={() => navigate('/today')} className="px-1.5 pt-1.5 text-meta text-accent-600 dark:text-accent-400 hover:underline">
                      +{actionItems.length - 6} more in Today
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>

          {/* Quick links */}
          <div className="card p-1.5 grid grid-cols-5 gap-1">
            {quickLinks.map(({ label, icon: Icon, to }) => (
              <button
                key={label}
                onClick={() => navigate(to)}
                className="flex flex-col sm:flex-row items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-meta font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-900/[0.05] dark:hover:bg-white/10 hover:text-gray-900 dark:hover:text-white transition-colors"
              >
                <Icon size={14} className="text-gray-500" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          {/* Secondary detail, folded away */}
          <Collapsible
            title="Workload"
            summary={`${stats.inProgress} in progress · ${stats.openTasks} open`}
          >
            {inProgressList.length === 0 ? (
              <p className="text-meta text-gray-500">Nothing in progress.</p>
            ) : (
              <ul className="space-y-1">
                {inProgressList.map(t => (
                  <li key={t.id}>
                    <button onClick={() => navigate('/?task=' + t.id)} className="w-full flex items-center gap-2 text-left text-body text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                      <span className="truncate">{t.title}</span>
                      {t.timer_started_at && <span className="ml-auto font-mono text-meta text-gray-500">timer on</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Collapsible>

          <Collapsible
            title="Streaks"
            summary={topStreaks.length ? `${topStreaks.length} active · best ${topStreaks[0].streak_count}` : 'none yet'}
          >
            {topStreaks.length === 0 ? (
              <p className="text-meta text-gray-500">Complete a recurring task on schedule to start a streak.</p>
            ) : (
              <ul className="space-y-1.5">
                {topStreaks.map(task => (
                  <li key={task.id} className="flex items-center gap-2.5">
                    <span className="text-sm">🔥</span>
                    <span className="flex-1 truncate text-body text-gray-800 dark:text-gray-200">{task.title}</span>
                    <span className="font-mono text-meta text-gray-500">
                      {task.streak_count} · {RECURRENCE_LABELS[task.recurrence_type] || task.recurrence_type}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Collapsible>

        </div>
      </div>
    </div>
  )
}
