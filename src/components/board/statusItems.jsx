// Builds item lists for PickerMenu (status and priority pickers).
import { STATUS_TYPES } from '../../lib/statuses'
import { StatusIcon, PriorityIcon } from './StatusMenu'

export const PRIORITIES = [
  { id: 'none', label: 'No priority' }, { id: 'urgent', label: 'Urgent' }, { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' }, { id: 'low', label: 'Low' },
]

// User statuses grouped by type (Backlog, Unstarted, ...) then by position;
// the first nine get number-key shortcuts 1-9.
export function statusItems(statuses) {
  const label = Object.fromEntries(STATUS_TYPES.map(t => [t.id, t.label]))
  const order = STATUS_TYPES.map(t => t.id)
  return [...statuses].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.position - b.position)
    .map((s, i) => ({ id: s.id, label: s.name, icon: <StatusIcon status={s} />, group: label[s.type], n: i < 9 ? i + 1 : undefined, status: s }))
}
// Priority items; number keys 0-4 follow PRIORITIES order.
export const priorityItems = () => PRIORITIES.map((p, i) => ({ id: p.id, label: p.label, icon: <PriorityIcon priority={p.id} />, n: i }))
