// Bottom tab bar on phones: main tabs, a quick-add button, and a More sheet.
// Hidden on desktop (the sidebar takes over). Rendered by AppShell.

import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, useDragControls } from 'motion/react'
import * as m from 'motion/react-m'
import clsx from 'clsx'
import { LockKeyhole, Sun, LayoutGrid, CalendarDays, Ellipsis, Plus, NotebookPen, Repeat2, BarChart2, Settings, CheckSquare, FileText } from 'lucide-react'
import Pressable from './ui/Pressable'
import { spring, backdrop } from '../lib/motion'
import { useToast } from './ui/toastContext'

// Phone navigation (approved 2 Dec 2026): Today · Board · ＋ · Notes · More.
// Today is the daily home (week strip → Calendar, today's routines inline);
// planning and admin pages live behind More as tiles.
const MAIN = [
  { to: '/today', label: 'Today', icon: Sun },
  { to: '/', label: 'Board', icon: LayoutGrid },
  null, // +
  { to: '/notes', label: 'Notes', icon: NotebookPen },
]
const MORE = [
  { to: '/vault', label: 'Vault', icon: LockKeyhole, desc: 'Passwords and secure notes' },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, desc: 'Week and month' },
  { to: '/recurring', label: 'Routines', icon: Repeat2, desc: 'Habits, streaks, history' },
  { to: '/dashboard', label: 'Stats', icon: BarChart2, desc: 'How your week went' },
  { to: '/settings', label: 'Settings', icon: Settings, desc: 'Theme, tags, account' },
]

// Drag-to-dismiss sheet used by More and Quick add.
function Sheet({ onClose, label, children }) {
  const panel = useRef(null)
  const drag = useDragControls()
  useEffect(() => {
    // Escape closes only the sheet (capture + stop, so pages don't also react).
    const k = e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    const back = document.activeElement
    window.addEventListener('keydown', k, true)
    const main = document.querySelector('main'); main?.setAttribute('inert', '')
    if (!panel.current?.contains(document.activeElement)) panel.current?.querySelector('a,button,input')?.focus({ preventScroll: true })
    return () => { window.removeEventListener('keydown', k, true); main?.removeAttribute('inert'); back?.focus?.({ preventScroll: true }) }
  }, [onClose])
  return (
    <div className="md:hidden fixed inset-0 z-[70] flex items-end">
      <m.div className="absolute inset-0 bg-black/20 dark:bg-black/50 backdrop-blur-[6px]" {...backdrop} onClick={onClose} />
      <m.div ref={panel} role="dialog" aria-modal="true" aria-label={label}
        initial={{ y: '100%' }} animate={{ y: 0, transition: spring.sheet }} exit={{ y: '100%', transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }}
        drag="y" dragControls={drag} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0.05, bottom: 0.6 }}
        onDragEnd={(_, i) => { if (i.offset.y > 90 || i.velocity.y > 600) onClose() }}
        className="relative w-full rounded-t-[28px] bg-white dark:bg-gray-900 shadow-2xl px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {/* Drag from the handle area only, so typing/scrolling inside isn't hijacked. */}
        <div onPointerDown={e => drag.start(e)} className="-mx-4 -mt-2 pt-2 pb-3 touch-none cursor-grab">
          <div className="w-9 h-1.5 rounded-full bg-gray-300 dark:bg-gray-700 mx-auto" />
        </div>
        {children}
      </m.div>
    </div>
  )
}

// Quick add a task from anywhere on the phone.
function QuickAdd({ onClose }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [kind, setKind] = useState('task')
  const [title, setTitle] = useState('')
  function submit(e) {
    e.preventDefault()
    if (kind === 'note') { onClose(); navigate('/notes?new=1'); return }
    const t = title.trim(); if (!t) return
    onClose(); navigate('/?new=' + encodeURIComponent(t))
    toast('Task added')
  }
  return (
    <form onSubmit={submit}>
      <div className="flex gap-1 p-1 rounded-xl bg-gray-100 dark:bg-gray-800 mb-3" role="tablist">
        {[['task', 'Task', CheckSquare], ['note', 'Note', FileText]].map(([id, l, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={kind === id} onClick={() => setKind(id)}
            className={clsx('flex-1 h-9 rounded-lg text-body font-medium flex items-center justify-center gap-1.5', kind === id ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500')}>
            <Icon size={15} />{l}
          </button>
        ))}
      </div>
      {kind === 'task' ? (
        <input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="What needs doing?" enterKeyHint="done"
          className="w-full h-12 px-1 bg-transparent border-b border-gray-200 dark:border-white/10 text-[17px] text-gray-900 dark:text-white outline-none placeholder-gray-400" />
      ) : <p className="px-1 py-3 text-body text-gray-500">Opens a new note in Notes.</p>}
      <button type="submit" disabled={kind === 'task' && !title.trim()} className="btn-primary w-full h-11 mt-4 text-body disabled:opacity-40">
        {kind === 'task' ? 'Add task' : 'New note'}
      </button>
    </form>
  )
}

export default function MobileTabBar() {
  const { pathname } = useLocation()
  const [sheet, setSheet] = useState(null)   // 'more' | 'add'
  const moreActive = MORE.some(x => pathname.startsWith(x.to))
  const tab = (isActive, Icon, label) => (
    <Pressable as="span" scale={0.86} className="relative flex flex-col items-center gap-1 w-full">
      {isActive && <m.span layoutId="tabbar-pill" transition={spring.pop} className="absolute -top-1 h-8 w-12 rounded-full bg-accent-500/10 dark:bg-accent-400/15" />}
      <Icon size={21} strokeWidth={isActive ? 2.2 : 1.8} className="relative" />
      <span className="relative">{label}</span>
    </Pressable>
  )
  const cls = isActive => clsx('flex-1 flex flex-col items-center justify-center min-h-[54px] text-[11px] font-medium select-none', isActive ? 'text-accent-600 dark:text-accent-400' : 'text-gray-500 dark:text-gray-400')
  return (
    <>
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white/75 dark:bg-gray-950/75 backdrop-blur-xl backdrop-saturate-150 border-t border-gray-900/[0.06] dark:border-white/[0.06] pb-safe" aria-label="Main">
        <div className="flex items-stretch">
          {MAIN.map((it, i) => it ? (
            <NavLink key={it.to} to={it.to} end={it.to === '/'} className={({ isActive }) => cls(isActive && sheet !== 'more')}>
              {({ isActive }) => tab(isActive && sheet !== 'more', it.icon, it.label)}
            </NavLink>
          ) : (
            <div key={'add' + i} className="flex-1 flex items-center justify-center">
              <Pressable onClick={() => setSheet('add')} scale={0.88} aria-label="Add"
                className="w-12 h-12 rounded-2xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 flex items-center justify-center shadow-md">
                <Plus size={24} strokeWidth={2.4} />
              </Pressable>
            </div>
          ))}
          <button type="button" onClick={() => setSheet('more')} className={cls(moreActive || sheet === 'more')} aria-haspopup="dialog" aria-expanded={sheet === 'more'}>
            {tab(moreActive || sheet === 'more', Ellipsis, 'More')}
          </button>
        </div>
      </nav>
      <AnimatePresence>
        {sheet === 'more' && (
          <Sheet key="more" label="More" onClose={() => setSheet(null)}>
            <div className="grid grid-cols-2 gap-2.5 pb-2">
              {MORE.map(({ to, label, icon: Icon, desc }) => (
                <NavLink key={to} to={to} onClick={() => setSheet(null)}
                  className={({ isActive }) => clsx('flex flex-col items-start gap-1 p-3.5 rounded-2xl text-left active:scale-[0.97] transition-transform', isActive ? 'bg-accent-500/[0.08] text-accent-700 dark:text-accent-300' : 'bg-gray-100/80 dark:bg-white/[0.05] text-gray-900 dark:text-white')}>
                  <Icon size={21} strokeWidth={1.8} className="text-accent-600 dark:text-accent-400" />
                  <span className="text-[15px] font-semibold mt-1.5">{label}</span>
                  <span className="text-[12px] text-gray-500 dark:text-gray-400">{desc}</span>
                </NavLink>
              ))}
            </div>
          </Sheet>
        )}
        {sheet === 'add' && <Sheet key="add" label="Quick add" onClose={() => setSheet(null)}><QuickAdd onClose={() => setSheet(null)} /></Sheet>}
      </AnimatePresence>
    </>
  )
}
