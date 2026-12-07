// Board task card. TaskCard = draggable wrapper with hold menu, pickers and the
// completion animation; TaskCardDisplay = pure visuals (also used in the drag overlay).
// Status writes go through useTaskActions (optimistic; DB triggers do the rest).
import { useSortable } from '@dnd-kit/sortable'
import { format, formatDistanceToNow } from 'date-fns'
import clsx from 'clsx'
import { memo, useState, useRef, useEffect, useLayoutEffect } from 'react'
import { useToast } from '../ui/toastContext'
import { doneAt, formatDuration } from '../../lib/time'
import { useTick } from '../../hooks/useTick'
import LiveTimer from './LiveTimer'
import TaskMenu from './TaskMenu'
import SwipeCard from '../ui/SwipeCard'
import { useTaskActionsContext } from '../../hooks/useTaskActions'
import { useStatuses } from '../../hooks/useStatuses'
import { statusIdOf } from '../../lib/statuses'
import { StatusIcon, PriorityIcon, PickerMenu } from './StatusMenu'
import { statusItems, priorityItems, PRIORITIES } from './statusItems'
import { isReduced } from '../../lib/reduceMotion'


// 'overdue' past the deadline, 'urgent' within 2 hours, else null.
function getUrgency(task, now) {
  if (task.status === 'done' || !task.deadline) return null
  const diff = new Date(task.deadline) - now
  if (diff < 0) return 'overdue'
  if (diff < 2 * 60 * 60 * 1000) return 'urgent'
  return null
}

function formatDeadline(deadline, urgency) {
  const due = new Date(deadline)
  if (urgency === 'overdue') return { text: `Overdue · ${format(due, 'MMM d')}`, cls: 'text-red-500 dark:text-red-400' }
  if (urgency === 'urgent')  return { text: `Due in ${formatDistanceToNow(due)}`, cls: 'text-amber-500 dark:text-amber-400' }
  return { text: `Due ${format(due, 'MMM d')}`, cls: 'text-gray-500 dark:text-gray-400' }
}

// Card visuals. Props: task (normalized), status (row for the icon),
// onPick(kind, el) opens a picker, completing = status being animated in, isOverlay for the drag copy.
export const TaskCardDisplay = memo(function TaskCardDisplay({ task, isDragging, isOverlay, onHold, status, onPick, completing }) {
  // Deadline colours change over time; one shared minute clock for all cards.
  const now      = useTick(60_000)
  const urgency  = getUrgency(task, now)
  const isDone   = task.status === 'done'
  const isOnHold = task.status === 'on_hold'
  const tags     = task.tags || []
  const hasSubtasks = (task.subtaskCount ?? 0) > 0
  const subtaskPct  = hasSubtasks ? (task.subtaskDoneCount / task.subtaskCount) * 100 : 0

  // Colour only where it means something: a red edge when overdue.
  const leftBorderStyle = !isDone && urgency === 'overdue' ? { boxShadow: 'inset 2px 0 0 #ef4444' } : undefined

  return (
    <div
      className={clsx(
        // Base
        'group rounded-2xl px-3.5 py-3 select-none bg-gray-50 dark:bg-white/[0.04] border border-transparent',
        'transition-[border-color,background-color,opacity] duration-150',
        !isOverlay && !isDragging && 'hover:bg-gray-100 dark:hover:bg-white/[0.07]',
        // States
        isDone && '[&_.task-title]:text-gray-500 dark:[&_.task-title]:text-gray-400',
        completing && 'bg-accent-50/60 dark:bg-accent-500/10',
        isDragging && 'opacity-30 cursor-grabbing',
        !isDragging && !isOverlay && 'cursor-grab',
        // Overlay: elevated, rotated, full opacity
        isOverlay && 'shadow-2xl !opacity-100 cursor-grabbing ring-1 ring-black/10 dark:ring-white/10',
      )}
      style={leftBorderStyle}
    >
      {/* Title */}
      <div className="flex items-start gap-2">
        {/* Status: tap to change (any status, not just done) */}
        <button type="button" aria-label={'Status: ' + (status?.name || task.status)} disabled={!onPick}
          onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); onPick?.('status', e.currentTarget) }}
          className="-m-1.5 p-1.5 mt-[-3px] rounded-md hover:bg-gray-900/5 dark:hover:bg-white/10 shrink-0">
          <span className={clsx('block', completing && 'check-pop')}><StatusIcon status={completing || status} /></span>
        </button>
        <span className="task-title text-sm text-gray-900 dark:text-white leading-snug font-[450] min-w-0 break-words flex-1">
          {task.title}
        </span>
        {(task.status === 'in_progress' || task.status === 'on_hold') && (!status || status.legacy === 'in_progress' || status.legacy === 'on_hold') && onHold && !isOverlay && (
          <button
            onClick={e => { e.stopPropagation(); onHold(task) }}
            title={isOnHold ? 'Resume task' : 'Put on hold'}
            className="shrink-0 mt-0.5 w-6 h-6 flex items-center justify-center rounded text-gray-300 dark:text-gray-500 hover:text-orange-500 dark:hover:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950/30 transition-all duration-150 text-sm md:can-hover:opacity-0 md:group-hover:opacity-100"
          >{isOnHold ? '▶' : '⏸'}</button>
        )}
      </div>

      {/* On Hold badge */}
      {isOnHold && (
        <div className="mt-1.5 pl-5">
          <span className="text-[11px] px-1.5 py-0.5 rounded font-medium bg-orange-50 text-orange-600 dark:bg-orange-900/20 dark:text-orange-400">
            ⏸ On Hold
          </span>
        </div>
      )}

      {/* Tags + priority + recurring */}
      {(tags.length > 0 || task.priority) && (
        <div className="flex items-center gap-1.5 mt-2 flex-wrap pl-5">
          <button type="button" disabled={!onPick} aria-label={'Priority: ' + (PRIORITIES.find(p => p.id === (task.priority || 'none'))?.label)}
            onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); onPick?.('priority', e.currentTarget) }}
            className="h-6 min-w-6 px-1.5 inline-flex items-center justify-center rounded-md border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-900/5 dark:hover:bg-white/10">
            <PriorityIcon priority={task.priority} />
          </button>
          {tags.slice(0, 3).map(tag => (
            <span key={tag.id} className="inline-flex items-center gap-1.5 h-6 px-1.5 rounded-md bg-gray-900/[0.05] dark:bg-white/[0.06] text-xs text-gray-600 dark:text-gray-300">
              <span className="w-2 h-2 rounded-[3px] shrink-0" style={{ backgroundColor: tag.color || '#9ca3af' }} />{tag.name}
            </span>
          ))}
          {task.is_recurring && (
            <span className="text-xs text-gray-500 dark:text-gray-400">↻ {task.recurrence_type}</span>
          )}
        </div>
      )}

      {/* Subtask progress bar */}
      {hasSubtasks && (
        <div className="mt-2 pl-5">
          <div className="flex items-center gap-2">
            <div className="flex-1 h-1 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
              <div
                className="h-full w-full bg-accent-500 rounded-full origin-left transition-transform duration-300"
                style={{ transform: `scaleX(${subtaskPct / 100})` }}
              />
            </div>
            <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0 tabular-nums">
              {task.subtaskDoneCount}/{task.subtaskCount}
            </span>
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="flex items-center justify-between mt-2 pl-5">
        <div className="text-xs">
          {isDone && doneAt(task) ? (
            <span className="text-gray-500 dark:text-gray-400">
              Done {format(new Date(doneAt(task)), 'MMM d')}
            </span>
          ) : task.deadline ? (
            <span className={formatDeadline(task.deadline, urgency).cls}>
              {urgency && '⚠ '}{formatDeadline(task.deadline, urgency).text}
            </span>
          ) : null}
        </div>

        {task.timer_started_at ? (
          <LiveTimer startedAt={task.timer_started_at} spentSeconds={task.time_spent_seconds} />
        ) : (
          <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
            {formatDuration((task.time_spent_seconds || 0) * 1000, false)}
          </span>
        )}
      </div>
    </div>
  )
})

// Draggable card. Props: task, onCardClick(task) opens TaskModal, onHold(task) pauses/resumes.
// Needs TaskActionsProvider above it for the menu and pickers.
function TaskCard({ task, onCardClick, onHold }) {
  const actions = useTaskActionsContext()
  const { statuses } = useStatuses(task.user_id)
  const status = statuses.find(s => s.id === statusIdOf(task, statuses))
  const [menu, setMenu] = useState(null)   // { kind, at }
  const [completing, setCompleting] = useState(null)   // the Completed status being animated in
  const toast = useToast()
  const timer = useRef(null)
  const live = useRef(task)                       // latest task for delayed/undo writes
  useLayoutEffect(() => { live.current = task })
  useEffect(() => () => clearTimeout(timer.current), [])
  // Completion moment: the check draws and the card glows for a beat, then it
  // settles into its column; Undo puts it back where it was.
  function pickStatus(st) {
    clearTimeout(timer.current)          // a newer pick always wins over a pending completion
    setCompleting(null)
    const from = status
    const go = () => {
      setCompleting(null)
      actions.setStatus(live.current, st)
      if (st.type === 'completed' && from && from.type !== 'completed') {
        // Undo from the completed state (timer already stopped and banked), so a
        // Started status restarts its timer.
        toast('Completed', { action: { label: 'Undo', onClick: () => actions.setStatus({ ...live.current, status_id: st.id, status: 'done', timer_started_at: null }, from) } })
      }
    }
    if (st.type !== 'completed' || isReduced()) return go()
    setCompleting(st)
    timer.current = setTimeout(go, 420)
  }
  const onPick = (kind, el) => { const r = el.getBoundingClientRect(); setMenu({ kind, at: { x: r.left, y: r.bottom + 4 } }) }
  const {
    attributes, listeners, setNodeRef, isDragging,
  } = useSortable({ id: task.id })

  return (
    <div
      ref={setNodeRef}
      // No sortable transform: the purple drop line shows where the card lands, so
      // neighbours stay still (two moving indicators read as jitter).
      {...attributes}
      {...listeners}
      onClick={() => !isDragging && onCardClick?.(task)}
    >
      {/* onHold is passed through as-is (stable) so the memoised display can skip re-renders */}
      {actions ? (
        <SwipeCard
          // No row swipes on the Board: a sideways swipe pages between columns
          // (the Board's own gesture). Quick actions live in the hold menu.
          holdOnRelease
          menu={close => <TaskMenu task={task} actions={actions} close={close} />}
        >
          <TaskCardDisplay task={task} isDragging={isDragging} onHold={onHold} status={status} onPick={onPick} completing={completing} />
        </SwipeCard>
      ) : <TaskCardDisplay task={task} isDragging={isDragging} onHold={onHold} status={status} />}
      {actions && (
        <PickerMenu at={menu?.at || null} onClose={() => setMenu(null)}
          items={menu?.kind === 'priority' ? priorityItems() : statusItems(statuses)}
          value={menu?.kind === 'priority' ? (task.priority || 'none') : status?.id}
          placeholder={menu?.kind === 'priority' ? 'Set priority…' : 'Change status…'}
          onPick={i => menu?.kind === 'priority' ? actions.setPriority(task, i.id) : pickStatus(i.status)} />
      )}
    </div>
  )
}

export default memo(TaskCard)
