// Hold / right-click menu body for a Board card (rendered inside SwipeCard).
// Actions come from useTaskActions, which does the optimistic DB writes.
import clsx from 'clsx'
import { PRIORITY_OPTIONS } from '../../hooks/useTaskActions'
import { useStatuses } from '../../hooks/useStatuses'
import { statusIdOf } from '../../lib/statuses'

const row = 'w-full text-left px-3 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors'
const chip = on => clsx(
  'px-2 py-1 rounded-md text-xs font-medium transition-colors',
  on ? 'bg-accent-500 text-white' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700',
)
const cap = s => s.charAt(0).toUpperCase() + s.slice(1)

// Long-press / right-click menu for a task card: Open, Move to, Priority, Delete.
export default function TaskMenu({ task, actions, close }) {
  // The user's own statuses (custom ones included), in board order; the current one is highlighted.
  const { statuses } = useStatuses(task.user_id)
  const current = statusIdOf(task, statuses)
  const run = fn => () => { close(); fn() }
  return (
    <>
      <div className="px-3 pt-1.5 pb-1 text-xs text-gray-500 truncate">{task.title}</div>
      <button role="menuitem" className={row} onClick={run(() => actions.open(task))}>Open</button>
      <div className="px-3 pt-2 pb-1 text-[11px] uppercase tracking-wide text-gray-500">Move to</div>
      <div className="px-3 pb-2 flex flex-wrap gap-1">
        {statuses.map(s => (
          <button key={s.id} role="menuitem" className={chip(current === s.id)} onClick={run(() => actions.setStatus(task, s))}>{s.name}</button>
        ))}
      </div>
      <div className="px-3 pt-1 pb-1 text-[11px] uppercase tracking-wide text-gray-500">Priority</div>
      <div className="px-3 pb-2 flex flex-wrap gap-1">
        {PRIORITY_OPTIONS.map(p => (
          <button key={p} role="menuitem" className={chip(task.priority === p)} onClick={run(() => actions.setPriority(task, p))}>{cap(p)}</button>
        ))}
      </div>
      <div className="my-1 h-px bg-gray-100 dark:bg-gray-800" />
      <button role="menuitem" className={clsx(row, '!text-red-500')} onClick={run(() => actions.remove(task))}>Delete</button>
    </>
  )
}
