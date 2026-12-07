// Routines page (/recurring): recurring tasks grouped by Overdue / Due today / Done today / Coming up.
// Data and writes go through hooks/useRecurring (tasks with is_recurring + recurring_history).
// Due/streak rules must match the iOS app in ../TrackU-iOS.
import { useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import clsx from 'clsx'
import PageHeader from '../components/ui/PageHeader'
import TaskModal from '../components/tasks/LazyTaskModal'
import { supabase } from '../lib/supabase'
import { useToast } from '../components/ui/toastContext'
import SwipeCard from '../components/ui/SwipeCard'
import { useRecurring, getDueStatus, getScheduleLabel, getNextDueDate } from '../hooks/useRecurring'
import { buildLog, lastRuns, weekRate } from '../lib/routineLog'
import * as m from 'motion/react-m'
import { spring } from '../lib/motion'

// Routines (Ledger): one list ordered by what needs you now — Overdue, Due today,
// Done today, Coming up. Tick → "Add a note?" → Done today (Undo). Click a
// routine for the task window, where its history and comments live.

const FREQS = [
  { id: 'daily', label: 'Daily' }, { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' }, { id: 'yearly', label: 'Yearly' },
]
const UNIT = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }
const SECTIONS = [
  { id: 'overdue', label: 'Overdue', red: true },
  { id: 'due', label: 'Due today' },
  { id: 'done', label: 'Done today' },
  { id: 'up', label: 'Coming up' },
]
// Map getDueStatus() output to one of the SECTIONS ids.
const sectionOf = s => s === 'overdue' ? 'overdue' : s === 'due_today' ? 'due' : s === 'done_today' ? 'done' : 'up'

// Reminder time ("H:mm") from recurring_reminder_minutes (minutes after midnight), or null.
function timeLabel(task) {
  const m = task.recurring_reminder_minutes
  if (m == null) return null
  return format(new Date(2000, 0, 1, Math.floor(m / 60), m % 60), 'H:mm')
}

// Row of small squares: filled = done, outlined = missed, for the last few runs.
function Squares({ runs }) {
  if (!runs.length) return null
  return (
    <span className="flex items-center gap-[3px]" aria-label={`${runs.filter(r => r.done).length} of last ${runs.length} done`}>
      {runs.map(r => (
        <i key={r.key} title={`${format(r.date, 'EEE, MMM d')} · ${r.done ? 'done' : 'missed'}`}
          className={clsx('w-2.5 h-2.5 rounded-[3px]', r.done ? 'bg-accent-600 dark:bg-accent-400' : 'border-[1.5px] border-gray-200 dark:border-white/15')} />
      ))}
    </span>
  )
}

// One routine row. Swipe right or tap the circle to mark done; tap the row to open TaskModal.
// `noting` shows the inline "Add a note?" field right after ticking.
function Row({ task, log, onTick, onOpen, noting, onNote }) {
  const status = getDueStatus(task)
  const sec = sectionOf(status)
  const next = getNextDueDate(task)
  const time = timeLabel(task)
  const runs = lastRuns(log, 7)
  const [note, setNote] = useState('')
  const [popping, setPopping] = useState(false)
  const done = sec === 'done'
  const when = sec === 'overdue' ? `Was due ${format(next, 'MMM d')}`
    : sec === 'up' ? `Next ${format(next, 'EEE, MMM d')}`
    : task.last_completed_at ? `Last ${format(new Date(task.last_completed_at), 'MMM d')}` : 'Not done yet'
  return (
    <SwipeCard onSwipeRight={!done ? () => onTick(task) : null} rightLabel="Done"
      menu={close => (
        <>
          <button role="menuitem" className="w-full text-left px-3 py-2 text-body hover:bg-gray-900/5 dark:hover:bg-white/10" onClick={() => { close(); onOpen(task) }}>Open</button>
          {!done && <button role="menuitem" className="w-full text-left px-3 py-2 text-body hover:bg-gray-900/5 dark:hover:bg-white/10" onClick={() => { close(); onTick(task) }}>Mark done</button>}
        </>
      )}>
      <div className="relative">
        <div role="button" tabIndex={0} onClick={() => onOpen(task)} onKeyDown={e => { if (e.key === 'Enter') onOpen(task) }}
          className="grid grid-cols-[26px_1fr] md:grid-cols-[26px_1fr_auto] gap-x-3 gap-y-1.5 items-center px-1.5 md:px-1 py-3 border-b border-gray-100 dark:border-white/[0.06] bg-white dark:bg-gray-950 hover:bg-gray-50 dark:hover:bg-white/[0.03] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-400">
          <button type="button" aria-label={done ? 'Done today' : 'Mark done'} disabled={done}
            // Show the check animation first, then mark done (the row then moves to "Done today").
            onClick={e => { e.stopPropagation(); if (done) return; setPopping(true); setTimeout(() => { setPopping(false); onTick(task) }, 260) }}
            className={clsx('w-[22px] h-[22px] rounded-full grid place-items-center transition-colors relative before:absolute before:-inset-2.5 before:content-[""]',
              done || popping ? 'bg-accent-600 dark:bg-accent-500 check-pop' : sec === 'overdue' ? 'border-[1.8px] border-red-500' : 'border-[1.8px] border-gray-400 dark:border-gray-500 hover:border-accent-500')}>
            {(done || popping) && <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden><path d="M2.5 6.2l2.3 2.3 4.7-5" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>}
          </button>
          <div className="min-w-0">
            <p className={clsx('text-[14.5px] font-medium truncate', done ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-gray-100')}>{task.title}</p>
            <p className="text-[12px] text-gray-500 dark:text-gray-400 flex items-center gap-2 mt-0.5 tabular-nums min-w-0">
              <span className="truncate">{getScheduleLabel(task)}{time ? ` · ${time}` : ''}</span>
              {task.streak_count > 0 && <span className="text-amber-600 dark:text-amber-400 font-semibold shrink-0">🔥 {task.streak_count}</span>}
              <span className={clsx('shrink-0', sec === 'overdue' && 'text-red-600 dark:text-red-400')}>{when}</span>
            </p>
          </div>
          <span className="col-start-2 md:col-start-3"><Squares runs={runs} /></span>
        </div>
        {noting && (
          <form onSubmit={e => { e.preventDefault(); onNote(task, note.trim()) }}
            className="absolute left-8 right-2 md:left-10 top-[calc(100%-6px)] z-10 flex items-center gap-2 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 shadow-xl px-3 py-2 animate-fade-up">
            <input autoFocus value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note? (optional)" enterKeyHint="done"
              onKeyDown={e => { if (e.key === 'Escape') onNote(task, '') }}
              className="flex-1 min-w-0 bg-transparent outline-none text-[16px] md:text-body text-gray-900 dark:text-white placeholder-gray-500" />
            <button type="button" onClick={() => onNote(task, '')} className="text-meta text-gray-500 px-1">Skip</button>
            <button type="submit" className="text-meta font-semibold text-accent-600 dark:text-accent-400 px-1">Save</button>
          </form>
        )}
      </div>
    </SwipeCard>
  )
}

// Routines route. Props: session.
export default function RecurringPage({ session }) {
  const { tasks, history, loading, markDone, noteToday, addTask, handleTaskUpdate, handleArchive } = useRecurring(session)
  const toast = useToast()
  const [editingTask, setEditingTask] = useState(null)
  const [allTags, setAllTags] = useState([])
  const [freq, setFreq] = useState(() => localStorage.getItem('tracku_routines_freq') || 'all')
  const [noting, setNoting] = useState(null)
  const [newTitle, setNewTitle] = useState('')
  const [newFreq, setNewFreq] = useState('daily')
  const addRef = useRef(null)

  useEffect(() => {
    supabase.from('tags').select('*').order('position', { ascending: true, nullsFirst: false }).order('name').then(({ data }) => setAllTags(data || []))
  }, [])

  // Per-routine run log over the last 84 days (12 weeks), from recurring_history.
  const logs = useMemo(() => Object.fromEntries(tasks.map(t => [t.id, buildLog(t, history, 84)])), [tasks, history])
  const shown = tasks.filter(t => freq === 'all' || t.recurrence_type === freq)
  const bySec = Object.fromEntries(SECTIONS.map(s => [s.id, []]))
  shown.forEach(t => bySec[sectionOf(getDueStatus(t))].push(t))
  bySec.up.sort((a, b) => getNextDueDate(a) - getNextDueDate(b))
  for (const id of ['overdue', 'due', 'done']) bySec[id].sort((a, b) => (a.recurring_reminder_minutes ?? 9999) - (b.recurring_reminder_minutes ?? 9999))

  const todayTotal = bySec.overdue.length + bySec.due.length + bySec.done.length
  const best = tasks.reduce((m, t) => Math.max(m, t.streak_count || 0), 0)
  const bestTask = tasks.find(t => (t.streak_count || 0) === best && best > 0)
  const week = useMemo(() => weekRate(tasks.map(t => logs[t.id] || [])), [tasks, logs])

  // Mark done, then offer a note and an Undo toast (res.undo reverses the write).
  async function tick(task) {
    const res = await markDone(task.id, '')
    if (!res || res.error) { toast("Couldn't mark that done — check your connection", { tone: 'error' }); return }
    setNoting(task.id)
    toast(`Done: ${task.title}`, { action: { label: 'Undo', onClick: () => { setNoting(null); res.undo?.() } } })
  }
  async function saveNote(task, note) {
    setNoting(null)
    if (note) await noteToday(task.id, note)
  }
  async function add() {
    const t = newTitle.trim()
    if (!t) return
    setNewTitle('')
    const ok = await addTask(newFreq, t)
    if (!ok) { setNewTitle(t); toast("Couldn't add the routine — check your connection", { tone: 'error' }) }
  }

  // Keep the open modal's tags if the update payload didn't carry them.
  function handleModalUpdate(updatedRaw) {
    handleTaskUpdate(updatedRaw)
    setEditingTask(prev => prev ? { ...prev, ...updatedRaw, tags: updatedRaw.tags?.length ? updatedRaw.tags : prev.tags } : prev)
  }
  // Refetch on close so tags/subtasks changed inside the modal show in the list.
  async function handleModalClose() {
    const taskId = editingTask?.id
    setEditingTask(null)
    if (!taskId) return
    const { data } = await supabase.from('tasks').select('*, task_tags(tags(id, name, color)), subtasks(id, is_done)').eq('id', taskId).single()
    if (data) handleTaskUpdate(data)
  }

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-gray-500">Loading…</div>

  const pct = todayTotal ? bySec.done.length / todayTotal : 0
  const C = 2 * Math.PI * 15
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <PageHeader title="Routines" count={tasks.length} unit="routine" actionLabel="New routine"
        onAction={() => { setFreq('all'); requestAnimationFrame(() => addRef.current?.focus()) }} />
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-3 md:px-6 pt-4 pb-28 md:pb-12">
          {/* Summary */}
          <div className="grid grid-cols-3 gap-2 md:gap-2.5 mb-4">
            <div className="rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2.5 flex items-center gap-2.5">
              <svg width="34" height="34" viewBox="0 0 38 38" className="shrink-0 hidden sm:block" aria-hidden>
                <circle cx="19" cy="19" r="15" fill="none" className="stroke-gray-200 dark:stroke-white/10" strokeWidth="4" />
                <circle cx="19" cy="19" r="15" fill="none" className="stroke-accent-600 dark:stroke-accent-400 transition-[stroke-dashoffset] duration-500" strokeWidth="4" strokeLinecap="round"
                  strokeDasharray={C} strokeDashoffset={C * (1 - pct)} transform="rotate(-90 19 19)" />
              </svg>
              <div><p className="text-[11.5px] text-gray-500 dark:text-gray-400">Today</p><p className="text-[20px] font-[650] tracking-tight tabular-nums text-gray-900 dark:text-white">{bySec.done.length}<span className="text-[13px] font-medium text-gray-500">/{todayTotal}</span></p></div>
            </div>
            <div className="rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2.5 min-w-0">
              <p className="text-[11.5px] text-gray-500 dark:text-gray-400">Best streak</p>
              <p className="text-[20px] font-[650] tracking-tight tabular-nums text-gray-900 dark:text-white truncate">🔥 {best}<span className="text-[13px] font-medium text-gray-500"> {bestTask ? UNIT[bestTask.recurrence_type] + (best === 1 ? '' : 's') : ''}</span></p>
            </div>
            <div className="rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2.5">
              <p className="text-[11.5px] text-gray-500 dark:text-gray-400">This week</p>
              <p className="text-[20px] font-[650] tracking-tight tabular-nums text-gray-900 dark:text-white">{week ?? '—'}{week != null && <span className="text-[13px] font-medium text-gray-500">%</span>}</p>
            </div>
          </div>

          {/* Frequency chips */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
            {[{ id: 'all', label: 'All' }, ...FREQS].map(f => {
              const n = f.id === 'all' ? tasks.length : tasks.filter(t => t.recurrence_type === f.id).length
              const on = freq === f.id
              return (
                <button key={f.id} type="button" aria-pressed={on} onClick={() => { const v = on && f.id !== 'all' ? 'all' : f.id; setFreq(v); localStorage.setItem('tracku_routines_freq', v) }}
                  className={clsx('shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-meta font-medium transition-colors',
                    on ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-gray-900 dark:border-white' : 'bg-white dark:bg-white/5 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-white/10 hover:border-gray-300')}>
                  {f.label}<span className={clsx('tabular-nums text-[11px]', on ? 'opacity-70' : 'text-gray-500')}>{n}</span>
                </button>
              )
            })}
          </div>

          {SECTIONS.map(s => bySec[s.id].length > 0 && (
            <section key={s.id} className="mt-4">
              <p className={clsx('px-1 py-1.5 text-[12.5px] font-semibold', s.red ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-300')}>
                {s.label} <span className="font-medium text-gray-500 tabular-nums ml-1">{bySec[s.id].length}</span>
              </p>
              <div className="border-t border-gray-100 dark:border-white/[0.06]">
                {bySec[s.id].map(t => <m.div key={t.id} layout="position" layoutId={'routine-' + t.id} transition={spring.gentle}><Row task={t} log={logs[t.id] || []} onTick={tick} onOpen={setEditingTask} noting={noting === t.id} onNote={saveNote} /></m.div>)}
              </div>
            </section>
          ))}

          {tasks.length === 0 && (
            <div className="text-center py-12">
              <p className="text-body font-semibold text-gray-900 dark:text-white">No routines yet</p>
              <p className="text-meta text-gray-500 mt-1">Add things you do on repeat: gym, reading, paying rent.</p>
            </div>
          )}

          {/* Quick add */}
          <form onSubmit={e => { e.preventDefault(); add() }} className="mt-3 flex items-center gap-2.5 px-1.5 md:px-1 py-2.5 border-t border-gray-100 dark:border-white/[0.06]">
            <span className="w-[22px] text-center text-gray-500 text-[18px] leading-none">+</span>
            <input ref={addRef} value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="New routine…" enterKeyHint="done"
              className="flex-1 min-w-0 bg-transparent outline-none text-[16px] md:text-body text-gray-900 dark:text-white placeholder-gray-500" />
            <select value={newFreq} onChange={e => setNewFreq(e.target.value)} aria-label="How often"
              className="text-meta bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-lg px-2 py-1 text-gray-700 dark:text-gray-200">
              {FREQS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </form>
        </div>
      </div>

      {editingTask && (
        <TaskModal task={editingTask} allTags={allTags} onClose={handleModalClose} onTaskUpdate={handleModalUpdate}
          onArchive={id => { handleArchive(id); setEditingTask(null) }} />
      )}
    </div>
  )
}
