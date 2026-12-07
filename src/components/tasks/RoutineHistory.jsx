import { useEffect, useMemo, useState } from 'react'
import { format, isToday, isYesterday } from 'date-fns'
import clsx from 'clsx'
import { Check, X } from 'lucide-react'
import { useToast } from '../ui/toastContext'
import { buildLog, fetchHistory, setRun, completeToday, rate } from '../../lib/routineLog'

// A routine's history inside the task window: a 12-week strip (done / missed /
// not due, amber = has a comment), streak · done/due · rate, then one entry per
// occurrence, newest first. Each entry can be marked done or missed and carry a
// comment. Click a square to jump to that day.
const WEEKS = 12
const label = d => isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'EEE, MMM d')

// Routine history panel. Props: task (a recurring task). Data and rules come
// from lib/routineLog (buildLog, setRun, completeToday).
export default function RoutineHistory({ task }) {
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [sel, setSel] = useState(null)        // yyyy-MM-dd
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState(null) // { key, text }
  const [streak, setStreak] = useState(task.streak_count || 0)

  useEffect(() => {
    let off = false
    fetchHistory(task.user_id, WEEKS * 7, task.id).then(({ data }) => { if (!off) setRows(data || []) })
    return () => { off = true }
  }, [task.id, task.user_id])

  const log = useMemo(() => rows ? buildLog(task, rows, WEEKS * 7) : [], [task, rows])
  const byKey = useMemo(() => Object.fromEntries(log.map(e => [e.key, e])), [log])
  if (rows === null) return <p className="text-meta text-gray-500 mb-4">Loading history…</p>

  const past = log.filter(e => !e.today || e.done)
  const doneN = past.filter(e => e.done).length
  const pct = rate(log)

  // Strip: oldest → newest, columns are weeks (Sun–Sat).
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const start = new Date(today); start.setDate(start.getDate() - (WEEKS * 7 - 1))
  start.setDate(start.getDate() - start.getDay())
  const cells = []
  for (let d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) cells.push(new Date(d))

  // Mark an occurrence done/missed or edit its comment. patch: { done?, note? }.
  async function change(entry, patch) {
    const before = rows
    // Today's "done" goes through the normal completion (streak, reminders).
    if (entry.today && patch.done === true && !entry.done) {
      const res = await completeToday(task, patch.note ?? entry.row?.note ?? '')
      if (res.error) { toast("Couldn't save — check your connection", { tone: 'error' }); return }
      setRows(r => [res.row, ...r]); setStreak(res.updates.streak_count)
      return
    }
    const res = await setRun(task, entry, patch)
    if (res.error) { setRows(before); toast("Couldn't save — check your connection", { tone: 'error' }); return }
    setRows(r => {
      const rest = r.filter(x => x.id !== entry.row?.id)
      return res.row ? [{ ...entry.row, ...res.row, id: entry.row?.id ?? res.row.id, task_id: task.id }, ...rest] : rest
    })
  }

  const list = sel ? log.filter(e => e.key === sel) : log
  const shown = all || sel ? list : list.slice(0, 6)

  return (
    <section aria-label="History" className="mb-5">
      <div className="flex items-baseline gap-2 mb-2">
        <p className="text-[12px] font-medium text-gray-500 dark:text-gray-400">History</p>
        <span className="text-[11.5px] text-gray-500">last {WEEKS} weeks</span>
        {sel && <button type="button" onClick={() => setSel(null)} className="ml-auto text-[12px] text-accent-600 dark:text-accent-400 hover:underline">Show all</button>}
      </div>
      <div className="grid grid-flow-col grid-rows-7 gap-[3px] justify-start overflow-x-auto pb-1">
        {cells.map(d => {
          const e = byKey[format(d, 'yyyy-MM-dd')]
          const k = format(d, 'yyyy-MM-dd')
          return (
            <button key={k} type="button" disabled={!e} onClick={() => setSel(s => s === k ? null : k)}
              title={`${label(d)}${e ? (e.done ? ' · done' : e.today ? ' · not done yet' : ' · missed') : ''}${e?.row?.note ? ' · ' + e.row.note : ''}`}
              className={clsx('w-[11px] h-[11px] rounded-[3px]',
                !e ? 'bg-transparent cursor-default' : e.done ? 'bg-accent-600 dark:bg-accent-400' : e.today ? 'bg-gray-200 dark:bg-white/10' : 'shadow-[inset_0_0_0_1.5px_rgba(239,68,68,0.6)]',
                e?.row?.note && 'ring-2 ring-amber-400 ring-inset', sel === k && 'outline outline-2 outline-gray-900 dark:outline-white outline-offset-1')} />
          )
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-gray-500 dark:text-gray-400 mt-1.5 mb-2 tabular-nums">
        {streak > 0 && <span className="text-amber-600 dark:text-amber-400 font-semibold">🔥 {streak}</span>}
        <span><b className="font-semibold text-gray-900 dark:text-white">{doneN}</b>/{past.length} done</span>
        {pct != null && <span><b className="font-semibold text-gray-900 dark:text-white">{pct}%</b> rate</span>}
      </div>

      <ol className="divide-y divide-gray-100 dark:divide-white/[0.06]">
        {shown.map(e => {
          const note = e.row?.note
          const isEd = editing?.key === e.key
          return (
            <li key={e.key} className={clsx('group grid grid-cols-[20px_1fr] md:grid-cols-[20px_1fr_auto] gap-x-2.5 gap-y-1 py-2.5 items-start', sel === e.key && 'bg-gray-50 dark:bg-white/[0.03] -mx-2 px-2 rounded-lg')}>
              <span className={clsx('mt-[1px] w-[18px] h-[18px] rounded-full grid place-items-center',
                e.done ? 'bg-accent-600 dark:bg-accent-500 text-white' : e.today ? 'border-[1.5px] border-gray-300 dark:border-gray-600' : 'shadow-[inset_0_0_0_1.5px_#ef4444] text-red-500')}>
                {e.done ? <Check size={11} strokeWidth={3} /> : !e.today && <X size={10} strokeWidth={3} />}
              </span>
              <div className="min-w-0 text-body text-gray-800 dark:text-gray-100">
                {e.done ? <><b className="font-semibold">Done</b> {e.today ? 'today' : `for ${label(e.date)}`} <span className="text-meta text-gray-500 tabular-nums">· {format(new Date(e.row.completed_at), 'H:mm')}</span></>
                  : e.today ? <><b className="font-semibold">Not done yet</b> <span className="text-meta text-gray-500">· today</span></>
                  : <><b className="font-semibold">Missed</b> {label(e.date)}</>}
                {note && !isEd && <p className="mt-1.5 rounded-lg bg-gray-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-[13px] text-gray-700 dark:text-gray-200 whitespace-pre-wrap break-words">{note}</p>}
                {isEd && (
                  <form onSubmit={ev => { ev.preventDefault(); setEditing(null); change(e, { note: editing.text.trim() }) }}
                    className="mt-1.5 flex items-center gap-2 rounded-lg border border-gray-200 dark:border-white/10 px-2.5 py-1.5 focus-within:border-accent-400">
                    <input autoFocus value={editing.text} onChange={ev => setEditing(v => ({ ...v, text: ev.target.value }))}
                      onKeyDown={ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); setEditing(null) } }}
                      placeholder={`Comment for ${label(e.date)}`} className="flex-1 min-w-0 bg-transparent outline-none text-[16px] md:text-[13px] text-gray-900 dark:text-white placeholder-gray-500" />
                    <button type="submit" className="text-meta font-semibold text-accent-600 dark:text-accent-400">Save</button>
                  </form>
                )}
              </div>
              <span className="col-start-2 md:col-start-3 flex gap-3 text-[12px] text-gray-500 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                <button type="button" onClick={() => setEditing({ key: e.key, text: note || '' })} className="hover:text-gray-900 dark:hover:text-white">{note ? 'Edit comment' : 'Comment'}</button>
                {!(e.today && e.done) && <button type="button" onClick={() => change(e, { done: !e.done })} className="hover:text-gray-900 dark:hover:text-white">{e.done ? 'Mark missed' : 'Mark done'}</button>}
              </span>
            </li>
          )
        })}
      </ol>
      {!all && !sel && list.length > 6 && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-[12.5px] text-accent-600 dark:text-accent-400 hover:underline">Show {list.length - 6} more</button>
      )}
      {log.length === 0 && <p className="text-meta text-gray-500">Nothing was due in the last {WEEKS} weeks.</p>}
    </section>
  )
}
