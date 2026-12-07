// "Routines" section shown inside the Today page (pages/TodayPage.jsx).
// Uses the same useRecurring hook as the Routines page, so ticking here updates recurring_history the same way.
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import * as m from 'motion/react-m'
import { useRecurring, getDueStatus } from '../../hooks/useRecurring'
import { useToast } from '../ui/toastContext'
import { spring } from '../../lib/motion'

// Today's routines inside Today: tick them where you already are. Shows what's
// due today or overdue, plus what you've done today; the rest live on Routines.
export default function TodayRoutines({ session }) {
  const { tasks, markDone } = useRecurring(session)
  const toast = useToast()
  const list = tasks
    .map(t => ({ t, s: getDueStatus(t) }))
    .filter(x => x.s === 'overdue' || x.s === 'due_today' || x.s === 'done_today')
    // Not-done first, then by reminder time (routines without one go last).
    .sort((a, b) => (a.s === 'done_today') - (b.s === 'done_today') || (a.t.recurring_reminder_minutes ?? 9999) - (b.t.recurring_reminder_minutes ?? 9999))
  if (!list.length) return null
  const done = list.filter(x => x.s === 'done_today').length

  async function tick(task) {
    const res = await markDone(task.id, '')
    if (!res || res.error) { toast("Couldn't mark that done — check your connection", { tone: 'error' }); return }
    toast(`Done: ${task.title}`, { action: { label: 'Undo', onClick: () => res.undo?.() } })
  }

  return (
    <section className="mb-5">
      <div className="flex items-center gap-2 px-1 py-1.5 text-[12.5px] font-semibold text-gray-700 dark:text-gray-300">
        Routines <span className="font-medium text-gray-500 tabular-nums">{done}/{list.length}</span>
        <Link to="/recurring" className="ml-auto inline-flex items-center gap-0.5 font-medium text-accent-600 dark:text-accent-400">All<ChevronRight size={13} /></Link>
      </div>
      <div className="border-t border-gray-100 dark:border-white/[0.06]">
        {list.map(({ t, s }) => {
          const isDone = s === 'done_today'
          return (
            <m.div key={t.id} layout="position" transition={spring.gentle}
              className="flex items-center gap-2.5 px-1.5 md:px-1 py-3 md:py-2.5 border-b border-gray-100 dark:border-white/[0.06]">
              <button type="button" disabled={isDone} onClick={() => tick(t)} aria-label={isDone ? `${t.title} done today` : `Mark ${t.title} done`}
                className={clsx('relative w-[20px] h-[20px] rounded-full grid place-items-center shrink-0 before:absolute before:-inset-2.5 before:content-[""]',
                  isDone ? 'bg-accent-600 dark:bg-accent-500 check-pop' : s === 'overdue' ? 'border-[1.8px] border-red-500' : 'border-[1.8px] border-gray-400 dark:border-gray-500')}>
                {isDone && <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden><path d="M2.5 6.2l2.3 2.3 4.7-5" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>}
              </button>
              <Link to="/recurring" className={clsx('flex-1 min-w-0 truncate text-body', isDone ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-gray-100')}>{t.title}</Link>
              {s === 'overdue' && <span className="text-[12px] text-red-600 dark:text-red-400 shrink-0">Overdue</span>}
              {t.streak_count > 0 && <span className="text-[12px] font-semibold text-amber-600 dark:text-amber-400 tabular-nums shrink-0">🔥 {t.streak_count}</span>}
            </m.div>
          )
        })}
      </div>
    </section>
  )
}
