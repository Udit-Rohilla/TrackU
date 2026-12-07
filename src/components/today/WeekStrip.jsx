// Phone-only week strip at the top of the Today page. Respects the user's week-start setting (lib/weekStart).
import { useNavigate } from 'react-router-dom'
import { addDays, format, isSameDay, startOfDay, startOfWeek } from 'date-fns'
import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import { weekOpts } from '../../lib/weekStart'

// Phone: this week at a glance on Today. Dots = open tasks due that day (red =
// overdue). Tap a day, or "Open calendar", to jump into Calendar.
export default function WeekStrip({ tasks }) {
  const navigate = useNavigate()
  const today = startOfDay(new Date())
  const start = startOfWeek(today, weekOpts())
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  // Calendar reads location.state.date to open on that day.
  const open = (d) => navigate('/calendar', { state: { date: d.toISOString() } })
  return (
    <div className="md:hidden mb-3">
      <div className="grid grid-cols-7">
        {days.map(d => {
          const due = tasks.filter(t => t.status !== 'done' && t.deadline && isSameDay(new Date(t.deadline), d))
          const isT = isSameDay(d, today), past = d < today
          return (
            <button key={d.toISOString()} type="button" onClick={() => open(d)} aria-label={`${format(d, 'EEEE, MMM d')}: ${due.length} due`}
              className="flex flex-col items-center gap-[3px] py-1 text-[11px] text-gray-500 dark:text-gray-400">
              {format(d, 'EEEEE')}
              <b className={clsx('w-8 h-8 grid place-items-center rounded-full text-[15px] font-semibold', isT ? 'bg-accent-600 text-white' : past ? 'text-gray-400 dark:text-gray-500' : 'text-gray-900 dark:text-white')}>{format(d, 'd')}</b>
              <span className="flex gap-0.5 h-1">{due.slice(0, 3).map(t => <i key={t.id} className={clsx('w-1 h-1 rounded-full', past ? 'bg-red-500' : 'bg-gray-400 dark:bg-gray-500')} />)}</span>
            </button>
          )
        })}
      </div>
      <button type="button" onClick={() => open(today)} className="mt-1 ml-1 inline-flex items-center gap-0.5 text-[12.5px] text-gray-500 dark:text-gray-400">
        {format(today, 'MMMM')} · <span className="font-medium text-accent-600 dark:text-accent-400 inline-flex items-center">Open calendar<ChevronRight size={13} /></span>
      </button>
    </div>
  )
}
