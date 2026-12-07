// Calendar building blocks used only by pages/CalendarPage.jsx: week columns, month grid, day list,
// phone stacked week, task row and quick add. Which tasks land on which day is decided by getDayData
// in hooks/useCalendarData (keep in step with the iOS calendar).
import { useRef, useState } from 'react'
import { format, isSameDay, startOfDay, startOfWeek, startOfMonth, addDays } from 'date-fns'
import clsx from 'clsx'
import { Plus, Repeat, ChevronDown } from 'lucide-react'
import { getDayData } from '../../hooks/useCalendarData'
import { weekOpts } from '../../lib/weekStart'
import { StatusIcon } from '../board/StatusMenu'
import { statusIdOf } from '../../lib/statuses'
import Expand from '../ui/Expand'

// Calendar (Ledger). Desktop: week columns or month grid + a day list. Phone: the
// stacked week (one band per day) or a month grid above the chosen day's list.

// All entries for one day, in display order: overdue, due, routine occurrences, completed.
function dayEntries(day, tasks) {
  const { completed, deadlines, overdue, recurring } = getDayData(day, tasks)
  return [
    ...overdue.map(t => ({ task: t, type: 'overdue' })),
    ...deadlines.map(t => ({ task: t, type: 'deadline' })),
    ...recurring.map(t => ({ task: t, type: 'recurring' })),
    ...completed.map(t => ({ task: t, type: 'completed' })),
  ]
}

// Routines (recurring) fold into one line per day so they don't drown one-off tasks.
const isRoutine = e => e.type === 'recurring' || (e.type === 'completed' && (e.task._isHistory || e.task.is_recurring))
// When `fold` is on, separate routine entries so they can be shown as one RoutineLine.
function split(list, fold) {
  if (!fold) return { tasks: list, routines: [] }
  return { tasks: list.filter(e => !isRoutine(e)), routines: list.filter(isRoutine) }
}

// Collapsed "N routines · done/total" bar that expands to the individual rows.
function RoutineLine({ routines, statuses, onOpen, compact }) {
  const [open, setOpen] = useState(false)
  if (!routines.length) return null
  const done = routines.filter(e => e.type === 'completed').length
  return (
    <div onClick={e => e.stopPropagation()}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className={clsx('w-full flex items-center gap-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/[0.03] text-gray-700 dark:text-gray-200 tabular-nums',
          compact ? 'px-1.5 py-1 text-[11.5px]' : 'px-2.5 py-1.5 text-[12.5px] my-1')}>
        <Repeat size={compact ? 11 : 12} className="shrink-0 text-gray-500" />
        <span className="shrink-0">{routines.length}{compact ? '' : routines.length === 1 ? ' routine' : ' routines'}</span>
        <span className="flex-1 h-[3px] rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden min-w-[12px]"><i className="block h-full bg-accent-600 dark:bg-accent-400" style={{ width: `${done / routines.length * 100}%` }} /></span>
        <span className="shrink-0 text-gray-500">{done}/{routines.length}</span>
        <ChevronDown size={12} className={clsx('shrink-0 text-gray-400 transition-transform', open && 'rotate-180')} />
      </button>
      <Expand open={open}><div className={compact ? 'space-y-0.5 mt-0.5' : ''}>{routines.map(e => <CalRow key={e.type + e.task.id} entry={e} statuses={statuses} onOpen={onOpen} compact={compact} />)}</div></Expand>
    </div>
  )
}

// The 7 days of the week containing `date`, honouring the user's week-start setting.
const weekDays = date => { const s = startOfWeek(date, weekOpts()); return Array.from({ length: 7 }, (_, i) => addDays(s, i)) }

// Status shown for an entry: completed/history → done, else the task's own status.
function statusFor(task, type, statuses) {
  if (type === 'completed') return statuses.find(s => s.type === 'completed')
  return statuses.find(s => s.id === statusIdOf(task, statuses))
}

// Display time: routine time (HH:MM) or deadline time; end-of-day (23:59) deadlines show no time.
function timeOf(task) {
  if (task.recurrence_time) return task.recurrence_time.slice(0, 5)
  if (!task.deadline) return null
  const d = new Date(task.deadline)
  return d.getHours() === 23 && d.getMinutes() === 59 ? null : format(d, 'p')
}

const TagDot = ({ tag }) => <i className="w-[6px] h-[6px] rounded-[2px] shrink-0" style={{ backgroundColor: tag.color }} />

// One task line. `compact` = desktop week column.
export function CalRow({ entry, statuses, onOpen, compact }) {
  const { task, type } = entry
  const tag = task.tags?.[0]
  const time = timeOf(task)
  const done = type === 'completed'
  // History rows are past routine completions, not real tasks, so they can't be opened.
  const clickable = !task._isHistory
  return (
    <button type="button" disabled={!clickable} onClick={() => clickable && onOpen(task)}
      className={clsx('w-full text-left grid gap-x-2 items-start rounded-lg transition-colors',
        compact ? 'grid-cols-[14px_1fr] px-1.5 py-1.5 hover:bg-gray-100 dark:hover:bg-white/[0.05]' : 'grid-cols-[18px_1fr] px-1.5 py-2.5 border-b border-gray-100 dark:border-white/[0.06] rounded-none hover:bg-gray-50 dark:hover:bg-white/[0.03]',
        !clickable && 'cursor-default')}>
      <span className={compact ? 'mt-[2px]' : 'mt-[3px]'}><StatusIcon status={statusFor(task, type, statuses)} size={compact ? 13 : 15} /></span>
      <span className={clsx(compact ? 'text-[12.5px] leading-snug line-clamp-2' : 'text-body leading-snug break-words',
        done ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-gray-100')}>{task.title}</span>
      {(tag || time || task.is_recurring || type === 'overdue') && (
        <span className={clsx('col-start-2 flex items-center gap-1.5 min-w-0 text-gray-500 dark:text-gray-400 tabular-nums', compact ? 'text-[11px] mt-0.5' : 'text-[12px] mt-1')}>
          {tag && <span className="inline-flex items-center gap-1 min-w-0 truncate"><TagDot tag={tag} />{(!compact || !time) && <span className="truncate">{tag.name}</span>}</span>}
          {time && <span>{time}</span>}
          {task.is_recurring && <Repeat size={compact ? 10 : 11} className="shrink-0" aria-label="Recurring" />}
          {type === 'overdue' && <span className="text-red-600 dark:text-red-400">{compact ? 'overdue' : format(new Date(task.deadline), 'MMM d')}</span>}
        </span>
      )}
    </button>
  )
}

// Inline quick add: "Add a task for …".
// Props: day (Date), onAdd(day, title) → resolves false on failure so the text is put back.
export function QuickAdd({ day, onAdd, className }) {
  const [title, setTitle] = useState('')
  const busy = useRef(false)
  const label = isSameDay(day, new Date()) ? 'today' : format(day, 'EEE, MMM d')
  async function submit() {
    const t = title.trim()
    if (!t || busy.current) return
    busy.current = true
    setTitle('')
    const ok = await onAdd(day, t)
    busy.current = false
    if (ok === false) setTitle(t)
  }
  return (
    <label className={clsx('flex items-center gap-2 px-1.5 py-2.5 text-body text-gray-500 cursor-text', className)}>
      <Plus size={15} className="w-[18px] shrink-0" />
      <input value={title} onChange={e => setTitle(e.target.value)} enterKeyHint="done"
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } if (e.key === 'Escape') { setTitle(''); e.currentTarget.blur() } }}
        placeholder={`Add a task for ${label}`}
        className="flex-1 min-w-0 bg-transparent outline-none text-[16px] md:text-body text-gray-900 dark:text-white placeholder-gray-500" />
    </label>
  )
}

// ── Desktop ──────────────────────────────────────────────────────────────────
// Desktop week: 7 columns. Click a column to select the day; click a row to open the task.
export function DeskWeek({ date, tasks, statuses, selected, onSelect, onOpen, fold = true }) {
  const today = startOfDay(new Date())
  return (
    <div className="flex-1 min-w-0 grid grid-cols-[repeat(7,minmax(0,1fr))] min-h-0">
      {weekDays(date).map(day => {
        const list = dayEntries(day, tasks), isT = isSameDay(day, today), isSel = selected && isSameDay(day, selected)
        return (
          <div key={day.toISOString()} onClick={() => onSelect(day)}
            className={clsx('flex flex-col min-h-0 border-r last:border-r-0 border-gray-100 dark:border-white/[0.06] cursor-pointer transition-colors',
              isSel ? 'bg-gray-50 dark:bg-white/[0.03]' : 'hover:bg-gray-50/60 dark:hover:bg-white/[0.02]')}>
            <div className={clsx('flex items-baseline gap-1.5 px-2.5 pt-2.5 pb-2 text-[12px]', isT ? 'text-accent-600 dark:text-accent-400' : 'text-gray-500 dark:text-gray-400')}>
              {format(day, 'EEE')}
              <b className={clsx('w-[26px] h-[26px] inline-grid place-items-center rounded-full text-[15px] font-semibold', isT ? 'bg-accent-600 text-white' : 'text-gray-900 dark:text-white')}>{format(day, 'd')}</b>
            </div>
            {/* Clicks on a task button should not also select the day. */}
            <div className="flex-1 overflow-y-auto px-1.5 pb-2 space-y-0.5" onClick={e => e.target.closest('button') && e.stopPropagation()}>
              {(() => { const g = split(list, fold); return <>
                <RoutineLine routines={g.routines} statuses={statuses} onOpen={onOpen} compact />
                {g.tasks.map(e => <CalRow key={e.type + e.task.id} entry={e} statuses={statuses} onOpen={onOpen} compact />)}
              </> })()}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// Month grid. Desktop shows up to 3 titles per day; `phone` shows just day numbers with dots.
export function MonthGrid({ date, tasks, selected, onSelect, phone, fold = true }) {
  const today = startOfDay(new Date())
  const ws = weekOpts().weekStartsOn
  const start = startOfWeek(startOfMonth(date), { weekStartsOn: ws })
  // Rows needed: leading blank days before the 1st (by week start) + days in the month, in weeks.
  const weeks = Math.ceil(((startOfMonth(date).getDay() - ws + 7) % 7 + new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()) / 7)
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
  return (
    <div className={clsx('grid grid-cols-[repeat(7,minmax(0,1fr))]', phone ? 'px-2.5 pb-2' : 'flex-1 min-w-0 min-h-0')} style={phone ? undefined : { gridTemplateRows: `28px repeat(${weeks}, minmax(0, 1fr))` }}>
      {/* Doubled weekday letters so slice(ws, ws + 7) rotates them to the week start. */}
      {['S', 'M', 'T', 'W', 'T', 'F', 'S', 'S', 'M', 'T', 'W', 'T', 'F', 'S'].slice(ws, ws + 7).map((w, i) => (
        <div key={i} className={clsx('text-[11.5px] text-gray-500 dark:text-gray-400', phone ? 'text-center pb-1' : 'px-2.5 py-1.5 border-b border-gray-100 dark:border-white/[0.06]')}>
          {phone ? w : format(addDays(start, i), 'EEE')}
        </div>
      ))}
      {days.map(day => {
        const all = dayEntries(day, tasks), { tasks: list, routines } = split(all, fold), out = day.getMonth() !== date.getMonth()
        const isT = isSameDay(day, today), isSel = selected && isSameDay(day, selected)
        if (phone) return (
          <button key={day.toISOString()} type="button" onClick={() => onSelect(day)} className="flex flex-col items-center gap-[3px] py-1">
            <b className={clsx('w-8 h-8 grid place-items-center rounded-full text-[14.5px] font-semibold transition-colors',
              isSel ? (isT ? 'bg-accent-600 text-white' : 'bg-gray-900 text-white dark:bg-white dark:text-gray-900') : isT ? 'text-accent-600 dark:text-accent-400' : out ? 'text-gray-400 dark:text-gray-600' : 'text-gray-900 dark:text-white')}>
              {format(day, 'd')}
            </b>
            <span className="flex gap-0.5 h-1">{(list.length ? list : routines.slice(0, 1)).slice(0, 3).map(e => <i key={e.type + e.task.id} className={clsx('w-1 h-1 rounded-full', e.type === 'overdue' ? 'bg-red-500' : 'bg-gray-400 dark:bg-gray-500')} />)}</span>
          </button>
        )
        return (
          <div key={day.toISOString()} onClick={() => onSelect(day)}
            className={clsx('p-1.5 border-r border-b border-gray-100 dark:border-white/[0.06] [&:nth-child(7n)]:border-r-0 overflow-hidden cursor-pointer flex flex-col gap-0.5 transition-colors',
              isSel ? 'bg-gray-50 dark:bg-white/[0.03]' : 'hover:bg-gray-50/60 dark:hover:bg-white/[0.02]')}>
            <span className={clsx('w-[22px] h-[22px] grid place-items-center rounded-full text-[12.5px] font-medium mb-0.5', isT ? 'bg-accent-600 text-white' : out ? 'text-gray-400 dark:text-gray-600' : 'text-gray-800 dark:text-gray-200')}>{format(day, 'd')}</span>
            {list.slice(0, 3).map(e => (
              <span key={e.type + e.task.id} className={clsx('flex items-center gap-1.5 text-[11.5px] truncate px-0.5', e.type === 'completed' ? 'text-gray-500 dark:text-gray-400' : e.type === 'overdue' ? 'text-red-600 dark:text-red-400' : 'text-gray-800 dark:text-gray-200')}>
                {e.task.tags?.[0] ? <TagDot tag={e.task.tags[0]} /> : <i className="w-[6px] h-[6px] rounded-[2px] shrink-0 bg-gray-300 dark:bg-gray-600" />}
                <span className="truncate">{e.task.title}</span>
              </span>
            ))}
            {list.length > 3 && <span className="text-[11px] text-gray-500 px-0.5">+{list.length - 3} more</span>}
            {routines.length > 0 && <span className="mt-auto flex items-center gap-1 text-[11px] text-gray-500 px-0.5 tabular-nums"><Repeat size={10} />{routines.filter(e => e.type === 'completed').length}/{routines.length}</span>}
          </div>
        )
      })}
    </div>
  )
}

// The chosen day's list (desktop right panel; phone below the month grid).
export function DayList({ day, tasks, statuses, onOpen, onAdd, header = true, fold = true }) {
  const all = dayEntries(day, tasks)
  const { tasks: list, routines } = split(all, fold)
  const open = list.filter(e => e.type !== 'completed').length
  return (
    <div className="flex flex-col min-h-0">
      {header && (
        <div className="px-4 pt-4 pb-2">
          <h2 className="text-[16px] font-semibold text-gray-900 dark:text-white">{isSameDay(day, new Date()) ? 'Today' : format(day, 'EEEE')}</h2>
          <p className="text-[12.5px] text-gray-500 dark:text-gray-400 mt-0.5">{format(day, 'MMMM d')} · {open} open</p>
        </div>
      )}
      <div className="px-2.5 overflow-y-auto">
        <RoutineLine routines={routines} statuses={statuses} onOpen={onOpen} />
        {list.map(e => <CalRow key={e.type + e.task.id} entry={e} statuses={statuses} onOpen={onOpen} />)}
        <QuickAdd day={day} onAdd={onAdd} />
      </div>
    </div>
  )
}

// ── Phone: the stacked week ──────────────────────────────────────────────────
// One band per day with the big weekday name (kept from the original), now with
// Ledger rows, an open/overdue summary when folded, and today marked in purple.
// Today (and `openDay`, when opened from Today's week strip) start open; other days start folded.
export function PhoneWeek({ date, tasks, statuses, onOpen, onAdd, fold = true, openDay }) {
  const today = startOfDay(new Date())
  const days = weekDays(date)
  const [open, setOpen] = useState(() => new Set(days.map((d, i) => isSameDay(d, today) || (openDay && isSameDay(d, openDay)) ? i : -1).filter(i => i >= 0)))
  const toggle = i => setOpen(s => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n })
  return (
    <div className="pb-4">
      {days.map((day, i) => {
        const { tasks: list, routines } = split(dayEntries(day, tasks), fold)
        const isT = isSameDay(day, today), past = day < today, isOpen = open.has(i)
        const late = list.filter(e => e.type === 'overdue').length
        const doneN = list.filter(e => e.type === 'completed').length
        const openN = list.length - doneN
        return (
          <section key={day.toISOString()} className={clsx('border-b border-gray-100 dark:border-white/[0.06]', isT && 'bg-accent-50/50 dark:bg-accent-500/[0.06]')}>
            <button type="button" onClick={() => toggle(i)} aria-expanded={isOpen}
              className="w-full text-left px-5 pt-5 pb-4 flex items-end justify-between gap-3 active:opacity-70 transition-opacity">
              <div className="min-w-0">
                <h2 className={clsx('text-[2.1rem] leading-none font-black uppercase tracking-[-0.01em]',
                  isT ? 'text-accent-600 dark:text-accent-400' : past ? 'text-gray-300 dark:text-gray-600' : 'text-gray-900 dark:text-gray-100')}>
                  {format(day, 'EEEE')}
                </h2>
                <p className="text-[13px] mt-1.5 text-gray-500 dark:text-gray-400">
                  {isT ? `Today · ${format(day, 'MMM d')}` : format(day, 'MMMM d')}
                </p>
              </div>
              <div className="flex items-center gap-2 mb-0.5 shrink-0 text-[12px] tabular-nums">
                {late > 0 && <span className="px-1.5 h-5 inline-flex items-center rounded-full bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300 font-medium">{late} overdue</span>}
                {list.length > 0 && <span className="text-gray-500 dark:text-gray-400">{openN ? `${openN} open` : `${doneN} done`}</span>}
                {routines.length > 0 && <span className="inline-flex items-center gap-1 text-gray-500 dark:text-gray-400"><Repeat size={11} />{routines.filter(e => e.type === 'completed').length}/{routines.length}</span>}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                  className={clsx('text-gray-400 transition-transform duration-200', isOpen && 'rotate-180')}><polyline points="6 9 12 15 18 9" /></svg>
              </div>
            </button>
            <Expand open={isOpen}>
              <div className="px-3.5 pb-3">
                <RoutineLine routines={routines} statuses={statuses} onOpen={onOpen} />
                {list.map(e => <CalRow key={e.type + e.task.id} entry={e} statuses={statuses} onOpen={onOpen} />)}
                <QuickAdd day={day} onAdd={onAdd} />
              </div>
            </Expand>
          </section>
        )
      })}
    </div>
  )
}
