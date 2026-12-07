// Custom task statuses editor, shown in Settings → Statuses. Reads/writes user_statuses via hooks/useStatuses.
// Status ids are stored on tasks.status_id; DB triggers keep the legacy tasks.status text in sync, and iOS reads the same table.
// Note: the component is named StatusManager but the file is StatusSettings.jsx.
import { useState } from 'react'
import { ChevronUp, ChevronDown, Trash2, Plus } from 'lucide-react'
import { STATUS_TYPES } from '../../lib/statuses'
import { useStatuses, useStatusActions } from '../../hooks/useStatuses'
import { StatusIcon } from '../board/StatusMenu'

// Colour swatches offered for each status.
const COLORS = ['#8b8b98', '#eab308', '#f97316', '#22c55e', '#3b82f6', '#6d28d9', '#ec4899', '#ef4444']

// Add, rename, recolour, reorder and delete statuses. Each status's TYPE tells
// TrackU what it means (Started runs the timer, Completed counts as done…).
// Props: uid (user id), taskCount(statusId) → number of tasks currently using that status.
export default function StatusManager({ uid, taskCount }) {
  const { statuses, fallback } = useStatuses(uid)
  const act = useStatusActions(uid)
  const [names, setNames] = useState({})
  const [deleting, setDeleting] = useState(null)   // { id, moveTo }

  // Swap a status with its neighbour (d = -1 up, +1 down) and save the new order.
  const move = (i, d) => { const ids = statuses.map(s => s.id); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; act.reorder(ids) }
  const commitName = s => { const v = (names[s.id] ?? s.name).trim(); if (v && v !== s.name) act.update(s.id, { name: v }); setNames(n => { const x = { ...n }; delete x[s.id]; return x }) }
  // You must always keep at least one Not-started and one Completed status.
  const onlyOfType = s => statuses.filter(x => x.type === s.type).length === 1 && (s.type === 'unstarted' || s.type === 'completed')

  return (
    <div>
        <div>
          <div>
            <p className="text-meta text-gray-500 dark:text-gray-400">Name them anything. The type tells TrackU what a status means: <b className="font-medium text-gray-700 dark:text-gray-200">Started</b> runs the timer, <b className="font-medium text-gray-700 dark:text-gray-200">Completed</b> counts as done and stops reminders, <b className="font-medium text-gray-700 dark:text-gray-200">Canceled</b> closes it without counting. Not started, In progress and Done always show on the Board; other statuses appear when they have tasks.</p>
          </div>
        </div>
        {fallback && <p className="mt-3 text-meta text-amber-600 dark:text-amber-400">Run migrations/2026-11-30-tasks-v2.sql in Supabase to edit statuses.</p>}
        <ul className="mt-4 space-y-1">
          {statuses.map((s, i) => (
            <li key={s.id} className="rounded-xl hover:bg-gray-900/[0.03] dark:hover:bg-white/5 px-2 py-1.5">
              <div className="flex items-center gap-2">
                <div className="flex flex-col -my-1">
                  <button aria-label="Move up" disabled={fallback || i === 0} onClick={() => move(i, -1)} className="text-gray-400 hover:text-gray-700 disabled:opacity-30"><ChevronUp size={14} /></button>
                  <button aria-label="Move down" disabled={fallback || i === statuses.length - 1} onClick={() => move(i, 1)} className="text-gray-400 hover:text-gray-700 disabled:opacity-30"><ChevronDown size={14} /></button>
                </div>
                <StatusIcon status={s} size={15} />
                <input value={names[s.id] ?? s.name} disabled={fallback} aria-label="Status name"
                  onChange={e => setNames(n => ({ ...n, [s.id]: e.target.value }))} onBlur={() => commitName(s)} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                  className="flex-1 min-w-0 bg-transparent rounded-md px-1.5 py-1 text-[16px] md:text-body text-gray-900 dark:text-white outline-none focus:bg-gray-900/5 dark:focus:bg-white/10" />
                {/* Type is locked for built-in (legacy) statuses and for statuses that tasks already use. */}
                <select value={s.type} disabled={fallback || !!s.legacy || taskCount(s.id) > 0} aria-label="Type" title={s.legacy ? 'Built-in status: type is fixed' : taskCount(s.id) ? 'Move its tasks out to change the type' : undefined}
                  onChange={e => act.update(s.id, { type: e.target.value })}
                  className="text-meta bg-transparent border border-gray-200 dark:border-white/10 rounded-md px-1.5 py-1 text-gray-600 dark:text-gray-300 disabled:opacity-60">
                  {STATUS_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
                <button aria-label="Delete status" disabled={fallback || !!s.legacy || onlyOfType(s)} title={s.legacy ? 'Built-in statuses can be renamed, not deleted' : undefined}
                  onClick={() => setDeleting({ id: s.id, moveTo: statuses.find(x => x.id !== s.id && x.type === s.type)?.id || statuses.find(x => x.id !== s.id)?.id })}
                  className="p-1 text-gray-400 hover:text-red-500 disabled:opacity-25 disabled:hover:text-gray-400"><Trash2 size={14} /></button>
              </div>
              <div className="flex gap-1.5 pl-[42px] pt-1.5">
                {COLORS.map(c => <button key={c} aria-label={'Colour ' + c} disabled={fallback} onClick={() => act.update(s.id, { color: c })}
                  className="w-4 h-4 rounded-full" style={{ background: c, boxShadow: s.color === c ? `0 0 0 2px var(--tw-ring-offset-color, #fff), 0 0 0 3.5px ${c}` : undefined }} />)}
              </div>
              {/* Delete confirm: tasks on this status are moved to `moveTo` before it is removed. */}
              {deleting?.id === s.id && (
                <div className="mt-2 ml-[42px] p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 text-meta text-gray-700 dark:text-gray-200 flex flex-wrap items-center gap-2">
                  {taskCount(s.id) ? <>Move its {taskCount(s.id)} task{taskCount(s.id) === 1 ? '' : 's'} to
                    <select value={deleting.moveTo} onChange={e => setDeleting(d => ({ ...d, moveTo: e.target.value }))} className="bg-transparent border border-gray-300 dark:border-white/15 rounded-md px-1 py-0.5">
                      {statuses.filter(x => x.id !== s.id).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select> and delete?</> : <>Delete “{s.name}”?</>}
                  <span className="flex-1" />
                  <button onClick={() => setDeleting(null)} className="px-2 py-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10">Cancel</button>
                  <button onClick={async () => { if (await act.remove(s.id, taskCount(s.id) ? deleting.moveTo : null)) setDeleting(null) }} className="px-2 py-1 rounded-md bg-red-600 text-white font-medium">Delete</button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <button disabled={fallback} onClick={() => act.create({ name: 'New status', type: 'started', color: '#3b82f6', position: (statuses.filter(x => x.type !== 'completed' && x.type !== 'canceled').at(-1)?.position || 0) + 0.5 })}
          className="mt-2 flex items-center gap-1.5 px-2 py-2 text-body text-accent-600 dark:text-accent-400 disabled:opacity-40"><Plus size={15} /> Add status</button>
    </div>
  )
}
