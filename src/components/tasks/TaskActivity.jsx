import { useEffect, useMemo, useState } from 'react'
import { format, formatDistanceToNowStrict, isToday } from 'date-fns'
import { MessageSquare, Clock3, ArrowRight } from 'lucide-react'
import { supabase, withSessionRetry } from '../../lib/supabase'
import { useToast } from '../ui/toastContext'
import { formatDuration } from '../../lib/time'

// Activity + comments for one task, newest last: every change the database
// logged (status, priority, title, due date, archive), timer sessions, and
// comments. Comments can be added and deleted here.
const PRI = { none: 'No priority', urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' }
const when = d => { const t = new Date(d); return isToday(t) ? format(t, 'p') : formatDistanceToNowStrict(t, { addSuffix: true }) }
const exact = d => format(new Date(d), 'PPpp')

function describe(a) {
  switch (a.kind) {
    case 'created': return <>created the task</>
    case 'status': return <>moved <b>{a.from_value || '—'}</b> <ArrowRight size={11} className="inline -mt-px" /> <b>{a.to_value || '—'}</b></>
    case 'priority': return <>set priority <b>{PRI[a.from_value] || a.from_value || '—'}</b> <ArrowRight size={11} className="inline -mt-px" /> <b>{PRI[a.to_value] || a.to_value}</b></>
    case 'title': return <>renamed to <b>{a.to_value}</b></>
    case 'deadline': return a.to_value ? <>set due <b>{format(new Date(a.to_value + 'T00:00'), 'MMM d')}</b></> : <>removed the due date</>
    case 'archived': return <>deleted the task</>
    case 'restored': return <>restored the task</>
    default: return a.kind
  }
}

export default function TaskActivity({ task }) {
  const toast = useToast()
  const [items, setItems] = useState(null)   // null = loading
  const [missing, setMissing] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let off = false
    Promise.all([
      supabase.from('task_activity').select('*').eq('task_id', task.id).order('created_at'),
      supabase.from('task_comments').select('*').eq('task_id', task.id).order('created_at'),
      supabase.from('time_logs').select('id, started_at, ended_at, duration_seconds').eq('task_id', task.id).order('started_at'),
    ]).then(([a, c, l]) => {
      if (off) return
      if (a.error || c.error) setMissing(true)
      setItems([
        ...(a.data || []).map(x => ({ type: 'event', at: x.created_at, key: 'a' + x.id, ...x })),
        ...(c.data || []).map(x => ({ type: 'comment', at: x.created_at, key: 'c' + x.id, ...x })),
        ...(l.data || []).map(x => ({ type: 'time', at: x.ended_at || x.started_at, key: 't' + x.id, ...x })),
      ])
    })
    return () => { off = true }
  }, [task.id])

  const sorted = useMemo(() => (items || []).slice().sort((a, b) => a.at.localeCompare(b.at)), [items])

  async function addComment() {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    const row = { id: crypto.randomUUID(), task_id: task.id, user_id: task.user_id, body }
    const { error } = await withSessionRetry(() => supabase.from('task_comments').insert(row))
    setBusy(false)
    if (error) { toast("Couldn't post the comment — check your connection", { tone: 'error' }); return }
    setText('')
    document.querySelectorAll('section[aria-label=Activity] textarea').forEach(t => { t.style.height = 'auto' })
    setItems(prev => [...(prev || []), { ...row, type: 'comment', at: new Date().toISOString(), key: 'c' + row.id }])
  }
  async function removeComment(c) {
    setItems(prev => prev.filter(x => x.key !== c.key))
    const { error } = await withSessionRetry(() => supabase.from('task_comments').delete().eq('id', c.id))
    if (error) { setItems(prev => [...prev, c]); toast("Couldn't delete the comment", { tone: 'error' }) }
  }

  return (
    <section aria-label="Activity">
      <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-2">Activity</p>
      {missing && <p className="text-meta text-amber-600 dark:text-amber-400 mb-2">Run migrations/2026-11-30-tasks-v2.sql in Supabase to turn on comments and the activity log.</p>}
      {items === null ? <p className="text-meta text-gray-500">Loading…</p> : (
        <ol className="space-y-1.5">
          {sorted.length === 0 && <li className="text-meta text-gray-500">No activity yet.</li>}
          {sorted.map(x => x.type === 'comment' ? (
            <li key={x.key} className="group rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2 ml-6">
              <div className="flex items-center gap-2 text-[11px] text-gray-500 mb-0.5">
                <MessageSquare size={11} /><span title={exact(x.at)}>You · {when(x.at)}</span>
                <button onClick={() => removeComment(x)} className="ml-auto opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100 hover:text-red-500">Delete</button>
              </div>
              <p className="text-body text-gray-800 dark:text-gray-100 whitespace-pre-wrap break-words">{x.body}</p>
            </li>
          ) : (
            <li key={x.key} className="grid grid-cols-[18px_1fr_auto] gap-2 items-baseline text-meta text-gray-500 dark:text-gray-400 [&_b]:font-medium [&_b]:text-gray-700 dark:[&_b]:text-gray-200">
              <span className="w-1.5 h-1.5 rounded-full bg-gray-300 dark:bg-gray-600 justify-self-center translate-y-[-1px]" />
              <span>{x.type === 'time'
                ? <><Clock3 size={11} className="inline -mt-px mr-1" />worked <b>{formatDuration((x.duration_seconds || 0) * 1000) || '<1m'}</b></>
                : describe(x)}</span>
              <time title={exact(x.at)} className="tabular-nums">{when(x.at)}</time>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 flex items-end gap-2 rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2 focus-within:border-accent-400">
        <textarea value={text} rows={1} placeholder="Leave a comment…"
          // Grows with what you type, so the whole comment stays visible.
          onChange={e => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addComment() } }}
          className="flex-1 resize-none overflow-hidden bg-transparent outline-none text-[16px] md:text-body leading-relaxed text-gray-900 dark:text-white placeholder-gray-500" />
        <button onClick={addComment} disabled={!text.trim() || busy} className="text-meta font-semibold text-accent-600 dark:text-accent-400 disabled:opacity-40 pb-0.5">Comment</button>
      </div>
    </section>
  )
}
