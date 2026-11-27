import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { format, formatDistanceToNow } from 'date-fns'
import clsx from 'clsx'
import { memo } from 'react'
import { doneAt, formatDuration } from '../../lib/time'
import { useTick } from '../../hooks/useTick'
import LiveTimer from './LiveTimer'
import TaskMenu from './TaskMenu'
import SwipeCard from '../ui/SwipeCard'
import { useTaskActionsContext } from '../../hooks/useTaskActions'

const PRIORITY_STYLES = {
  urgent: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  high:   'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400',
  medium: 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400',
  low:    'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
}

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
  return { text: `Due ${format(due, 'MMM d')}`, cls: 'text-gray-400 dark:text-gray-500' }
}

export const TaskCardDisplay = memo(function TaskCardDisplay({ task, isDragging, isOverlay, onHold }) {
  // Deadline colours change over time; one shared minute clock for all cards.
  const now      = useTick(60_000)
  const urgency  = getUrgency(task, now)
  const isDone   = task.status === 'done'
  const isOnHold = task.status === 'on_hold'
  const tags     = task.tags || []
  const hasSubtasks = (task.subtaskCount ?? 0) > 0
  const subtaskPct  = hasSubtasks ? (task.subtaskDoneCount / task.subtaskCount) * 100 : 0

  const leftBorderStyle = isOnHold
    ? { borderLeftColor: '#f97316', borderLeftWidth: 3 }
    : !isDone && (urgency === 'overdue')
      ? { borderLeftColor: '#ef4444', borderLeftWidth: 3 }
      : !isDone && (urgency === 'urgent')
        ? { borderLeftColor: '#f59e0b', borderLeftWidth: 3 }
        : !isDone && task.color
          ? { borderLeftColor: task.color, borderLeftWidth: 3 }
          : undefined

  return (
    <div
      className={clsx(
        // Base
        'card group rounded-lg px-3 py-2.5 select-none',
        // Smooth hover lift (on the visual card, not the sortable wrapper)
        'transition-all duration-200 ease-out',
        !isOverlay && !isDragging && 'hover:-translate-y-0.5 hover:shadow-md hover:border-gray-200 dark:hover:border-gray-600',
        // States
        (isDone || isOnHold) && 'opacity-70',
        isDragging && 'opacity-30 cursor-grabbing',
        !isDragging && !isOverlay && 'cursor-grab',
        // Overlay: elevated, rotated, full opacity
        isOverlay && 'shadow-2xl !opacity-100 cursor-grabbing ring-1 ring-black/10 dark:ring-white/10',
      )}
      style={leftBorderStyle}
    >
      {/* Title */}
      <div className="flex items-start gap-2">
        <span
          className="mt-1 w-2 h-2 rounded-full shrink-0"
          style={{ backgroundColor: isOnHold ? '#f97316' : (task.color || (urgency === 'overdue' ? '#ef4444' : urgency === 'urgent' ? '#f59e0b' : '#9ca3af')) }}
        />
        <span className="text-sm text-gray-900 dark:text-white leading-snug font-[450] min-w-0 break-words flex-1">
          {task.title}
        </span>
        {(task.status === 'in_progress' || task.status === 'on_hold') && onHold && !isOverlay && (
          <button
            onClick={e => { e.stopPropagation(); onHold(task) }}
            title={isOnHold ? 'Resume task' : 'Put on hold'}
            className="shrink-0 mt-0.5 w-6 h-6 flex items-center justify-center rounded text-gray-300 dark:text-gray-600 hover:text-orange-500 dark:hover:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950/30 transition-all duration-150 text-sm md:can-hover:opacity-0 md:group-hover:opacity-100"
          >{isOnHold ? '▶' : '⏸'}</button>
        )}
      </div>

      {/* On Hold badge */}
      {isOnHold && (
        <div className="mt-1.5 pl-4">
          <span className="text-[10px] px-1.5 py-0.5 rounded font-medium bg-orange-50 text-orange-600 dark:bg-orange-900/20 dark:text-orange-400">
            ⏸ On Hold
          </span>
        </div>
      )}

      {/* Tags + priority + recurring */}
      {(tags.length > 0 || task.priority) && (
        <div className="flex items-center gap-1.5 mt-2 flex-wrap pl-4">
          {tags.slice(0, 3).map(tag => (
            <span key={tag.id}
              className="text-xs px-1.5 py-0.5 rounded font-medium"
              style={{ backgroundColor: `${tag.color}15`, color: '#6B7280' }}
            >{tag.name}</span>
          ))}
          {task.priority && (
            <span className={clsx('text-xs px-1.5 py-0.5 rounded font-medium', PRIORITY_STYLES[task.priority])}>
              {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}
            </span>
          )}
          {task.is_recurring && (
            <span className="text-xs text-gray-400 dark:text-gray-500">↻ {task.recurrence_type}</span>
          )}
        </div>
      )}

      {/* Subtask progress bar */}
      {hasSubtasks && (
        <div className="mt-2 pl-4">
          <div className="flex items-center gap-2">
            <div className="flex-1 h-1 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
              <div
                className="h-full w-full bg-accent-500 rounded-full origin-left transition-transform duration-300"
                style={{ transform: `scaleX(${subtaskPct / 100})` }}
              />
            </div>
            <span className="text-xs text-gray-400 dark:text-gray-500 shrink-0 tabular-nums">
              {task.subtaskDoneCount}/{task.subtaskCount}
            </span>
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="flex items-center justify-between mt-2 pl-4">
        <div className="text-xs">
          {isDone && doneAt(task) ? (
            <span className="text-gray-400 dark:text-gray-500">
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
          <span className="text-xs text-gray-400 dark:text-gray-500 tabular-nums">
            {formatDuration((task.time_spent_seconds || 0) * 1000, false)}
          </span>
        )}
      </div>
    </div>
  )
})

function TaskCard({ task, onCardClick, onHold }) {
  const actions = useTaskActionsContext()
  const {
    attributes, listeners, setNodeRef,
    transform, transition, isDragging,
  } = useSortable({
    id: task.id,
    // Neighbours make room with a slight spring overshoot.
    transition: {
      duration: 300,
      easing: 'cubic-bezier(0.25, 1.25, 0.45, 1)',
    },
  })

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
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
          <TaskCardDisplay task={task} isDragging={isDragging} onHold={onHold} />
        </SwipeCard>
      ) : <TaskCardDisplay task={task} isDragging={isDragging} onHold={onHold} />}
    </div>
  )
}

export default memo(TaskCard)
