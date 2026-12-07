import { memo } from 'react'
import { useTick } from '../../hooks/useTick'
import { formatDuration } from '../../lib/time'

// The only thing that re-renders every second while a timer runs.
// Shows spentSeconds (banked) plus time since startedAt. Used inside TaskCard.
function LiveTimer({ startedAt, spentSeconds }) {
  const now = useTick(1000)
  const ms = (spentSeconds || 0) * 1000 + Math.max(0, now - new Date(startedAt).getTime())
  return (
    <div className="flex items-center gap-1 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 text-xs px-2 py-0.5 rounded-full font-medium tabular-nums">
      <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse shrink-0" />
      {formatDuration(ms, true)}
    </div>
  )
}

export default memo(LiveTimer)
