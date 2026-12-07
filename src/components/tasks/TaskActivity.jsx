import { useEffect, useMemo, useState } from 'react'
import { format, formatDistanceToNowStrict, isToday } from 'date-fns'
import { MessageSquare, Clock3, ArrowRight, ChevronDown } from 'lucide-react'
import { supabase, withSessionRetry } from '../../lib/supabase'
import { useToast } from '../ui/toastContext'
import { formatDuration } from '../../lib/time'

// Activity + comments for one task, oldest first: every change the database
// logged (status, priority, title, due date, archive, comment edits/deletes),
// timer sessions, and comments. Runs of the same kind of change collapse to
// "first → last" with an expander. Comments can be added, edited and deleted.
const PRI = { none: 'No priority', urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' }
const when = d => { const t = new Date(d); return isToday(t) ? format(t, 'p') : formatDistanceToNowStrict(t, { addSuffix: true }) }
const exact = d => format(new Date(d), 'PPpp')
const arrow = <ArrowRight size={11} className="inline -mt-px mx-0.5" />
const quote = s => s ? `“${s.length > 60 ? s.slice(0, 60) + '…' : s}”` : ''
const due = v => v ? format(new Date(v.length <= 10 ? v + 'T00:00' : v), 'MMM d') : 'none'

// from/to labels for a kind (used for single entries and collapsed runs)
function change(kind, from, to) {
  switch (kind) {
    case 'status': return <>moved <b>{from || '—'}</b>{arrow}<b>{to || '—'}</b></>
    case 'priority': return <>set priority <b>{PRI[from] || from || '—'}</b>{arrow}<b>{PRI[to] || to}</b></>
    case 'title': return <>renamed to <b>{to}</b></>
    case 'deadline': return to ? <>set due <b>{due(to)}</b></> : <>removed the due date</>
    default: return null
  }
}
// Sentence for one task_activity row.
function describe(a) {
  switch (a.kind) {
    case 'created': return <>created the task</>
    case 'archived': return <>deleted the task</>
    case 'restored': return <>restored the task</>
    case 'comment_edited': return <>edited a comment {quote(a.to_value)}</>
    case 'comment_deleted': return <>deleted a comment {quote(a.from_value)}</>
    default: return change(a.kind, a.from_value, a.to_value) || a.kind
  }
}
const COLLAPSIBLE = new Set(['status', 'priority', 'title', 'deadline'])

// Activity feed + comment box for one task. Props: task (needs id, user_id).
// task_activity rows are written by DB triggers; this component only reads them
// and adds local "comment edited/deleted" events optimistically.
export default function TaskActivity({ task }) {
  const toast = useToast()
  const [items, setItems] = useState(null)   // null = loading
  const [missing, setMissing] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(() => new Set())   // expanded groups
  const [editing, setEditing] = useState(null)        // { id, body }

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
        // comment_added is shown as the comment itself
        ...(a.data || []).filter(x => x.kind !== 'comment_added').map(x => ({ type: 'event', at: x.created_at, key: 'a' + x.id, ...x })),
        ...(c.data || []).map(x => ({ type: 'comment', at: x.created_at, key: 'c' + x.id, ...x })),
        ...(l.data || []).map(x => ({ type: 'time', at: x.ended_at || x.started_at, key: 't' + x.id, ...x })),
      ])
    })
    return () => { off = true }
  }, [task.id])

  // Sort, then fold consecutive events of the same collapsible kind into one group.
  const rows = useMemo(() => {
    const sorted = (items || []).slice().sort((a, b) => a.at.localeCompare(b.at))
    const out = []
    for (const x of sorted) {
      const last = out.at(-1)
      if (x.type === 'event' && COLLAPSIBLE.has(x.kind) && last?.type === 'group' && last.kind === x.kind) { last.items.push(x); continue }
      if (x.type === 'event' && COLLAPSIBLE.has(x.kind) && last?.type === 'event' && last.kind === x.kind) {
        out[out.length - 1] = { type: 'group', kind: x.kind, key: 'g' + last.key, items: [last, x] }
        continue
      }
      out.push(x)
    }
    return out
  }, [items])

  async function addComment() {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    // Client-made id so the local row and the DB row match without a refetch.
    const row = { id: crypto.randomUUID(), task_id: task.id, user_id: task.user_id, body }
    const { error } = await withSessionRetry(() => supabase.from('task_comments').insert(row))
    setBusy(false)
    if (error) { toast("Couldn't post the comment — check your connection", { tone: 'error' }); return }
    setText('')
    document.querySelectorAll('section[aria-label=Activity] textarea[data-compose]').forEach(t => { t.style.height = 'auto' })
    setItems(prev => [...(prev || []), { ...row, type: 'comment', at: new Date().toISOString(), key: 'c' + row.id }])
  }
  async function saveEdit(c) {
    const body = editing.body.trim()
    if (!body || body === c.body) { setEditing(null); return }
    const edited_at = new Date().toISOString()
    setItems(prev => [...prev.map(x => x.key === c.key ? { ...x, body, edited_at } : x),
      { type: 'event', kind: 'comment_edited', from_value: c.body, to_value: body, at: edited_at, key: 'e' + c.id + edited_at }])
    setEditing(null)
    const { error } = await withSessionRetry(() => supabase.from('task_comments').update({ body, edited_at }).eq('id', c.id))
    if (error) { setItems(prev => prev.filter(x => !x.key.startsWith('e' + c.id)).map(x => x.key === c.key ? c : x)); toast("Couldn't save the comment", { tone: 'error' }) }
  }
  async function removeComment(c) {
    const at = new Date().toISOString()
    setItems(prev => [...prev.filter(x => x.key !== c.key), { type: 'event', kind: 'comment_deleted', from_value: c.body, at, key: 'd' + c.id }])
    const { error } = await withSessionRetry(() => supabase.from('task_comments').delete().eq('id', c.id))
    if (error) { setItems(prev => [...prev.filter(x => x.key !== 'd' + c.id), c]); toast("Couldn't delete the comment", { tone: 'error' }) }
  }
  const grow = e => { e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }

  const Event = ({ x, children }) => (
    <li className="grid grid-cols-[18px_1fr_auto] gap-2 items-baseline text-meta text-gray-500 dark:text-gray-400 [&_b]:font-medium [&_b]:text-gray-700 dark:[&_b]:text-gray-200">
      <span className="w-1.5 h-1.5 rounded-full bg-gray-300 dark:bg-gray-600 justify-self-center translate-y-[-1px]" />
      <span className="min-w-0 break-words">{children}</span>
      <time title={exact(x.at)} className="tabular-nums whitespace-nowrap">{when(x.at)}</time>
    </li>
  )

  return (
    <section aria-label="Activity">
      <p className="text-[12px] font-medium text-gray-500 dark:text-gray-400 mb-2">Activity</p>
      {missing && <p className="text-meta text-amber-600 dark:text-amber-400 mb-2">Run migrations/2026-11-30-tasks-v2.sql in Supabase to turn on comments and the activity log.</p>}
      {items === null ? <p className="text-meta text-gray-500">Loading…</p> : (
        <ol className="space-y-1.5">
          {rows.length === 0 && <li className="text-meta text-gray-500">No activity yet.</li>}
          {rows.map(x => {
            if (x.type === 'group') {
              const first = x.items[0], last = x.items.at(-1), isOpen = open.has(x.key)
              return (
                <li key={x.key}>
                  <ol className="space-y-1.5">
                    <Event x={last}>
                      {change(x.kind, first.from_value, last.to_value)}
                      <button onClick={() => setOpen(s => { const n = new Set(s); n.has(x.key) ? n.delete(x.key) : n.add(x.key); return n })}
                        aria-expanded={isOpen} className="ml-1.5 inline-flex items-center gap-0.5 text-[11.5px] text-accent-600 dark:text-accent-400 hover:underline">
                        {isOpen ? 'Hide' : `${x.items.length} changes`}<ChevronDown size={11} className={isOpen ? 'rotate-180' : ''} />
                      </button>
                    </Event>
                    {isOpen && <li><ol className="ml-[26px] pl-3 border-l border-gray-200 dark:border-white/10 space-y-1">
                      {x.items.map(i => <Event key={i.key} x={i}>{describe(i)}</Event>)}
                    </ol></li>}
                  </ol>
                </li>
              )
            }
            if (x.type === 'comment') return (
              <li key={x.key} className="group rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2 ml-6">
                <div className="flex items-center gap-2 text-[11px] text-gray-500 mb-0.5">
                  <MessageSquare size={11} /><span title={exact(x.at)}>You · {when(x.at)}{x.edited_at && <span title={exact(x.edited_at)}> · edited</span>}</span>
                  {editing?.id !== x.id && (
                    <span className="ml-auto flex gap-3 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                      <button onClick={() => setEditing({ id: x.id, body: x.body })} className="hover:text-gray-800 dark:hover:text-gray-100">Edit</button>
                      <button onClick={() => removeComment(x)} className="hover:text-red-500">Delete</button>
                    </span>
                  )}
                </div>
                {editing?.id === x.id ? (
                  <div>
                    <textarea autoFocus value={editing.body} rows={2} onFocus={grow}
                      onChange={e => { setEditing(v => ({ ...v, body: e.target.value })); grow(e) }}
                      onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); saveEdit(x) } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(null) } }}
                      className="w-full resize-none overflow-hidden bg-transparent outline-none text-[16px] md:text-body leading-relaxed text-gray-900 dark:text-white" />
                    <div className="flex justify-end gap-2 pt-1">
                      <button onClick={() => setEditing(null)} className="text-meta text-gray-500 px-2 py-1">Cancel</button>
                      <button onClick={() => saveEdit(x)} className="text-meta font-semibold text-accent-600 dark:text-accent-400 px-2 py-1">Save</button>
                    </div>
                  </div>
                ) : <p className="text-body text-gray-800 dark:text-gray-100 whitespace-pre-wrap break-words">{x.body}</p>}
              </li>
            )
            return (
              <Event key={x.key} x={x}>
                {x.type === 'time'
                  ? <><Clock3 size={11} className="inline -mt-px mr-1" />worked <b>{formatDuration((x.duration_seconds || 0) * 1000) || '<1m'}</b></>
                  : describe(x)}
              </Event>
            )
          })}
        </ol>
      )}
      <div className="mt-3 flex items-end gap-2 rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2 focus-within:border-accent-400">
        <textarea data-compose value={text} rows={1} placeholder="Leave a comment…"
          // Grows with what you type, so the whole comment stays visible.
          onChange={e => { setText(e.target.value); grow(e) }}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addComment() } }}
          className="flex-1 resize-none overflow-hidden bg-transparent outline-none text-[16px] md:text-body leading-relaxed text-gray-900 dark:text-white placeholder-gray-500" />
        <button onClick={addComment} disabled={!text.trim() || busy} className="text-meta font-semibold text-accent-600 dark:text-accent-400 disabled:opacity-40 pb-0.5">Comment</button>
      </div>
    </section>
  )
}
