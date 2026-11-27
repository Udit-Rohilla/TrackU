import { lazy, Suspense, useEffect, useState } from 'react'
import { Routes, Route, NavLink, useLocation } from 'react-router-dom'
import {
  LayoutGrid, Sun, Repeat2, BarChart2, CalendarDays, Settings, Check, Search, NotebookPen,
} from 'lucide-react'
import BoardPage from './BoardPage'
import RecurringPage from './RecurringPage'
import TodayPage from './TodayPage'
import DashboardPage from './DashboardPage'
import CalendarPage from './CalendarPage'
import SettingsPage from './SettingsPage'
// Notes (and the Tiptap editor) load only when you open Notes.
const NotesPage = lazy(() => import('./NotesPage'))
import CommandPalette from '../components/CommandPalette'
import Pressable from '../components/ui/Pressable'
import * as m from 'motion/react-m'
import { AnimatePresence } from 'motion/react'
import { spring } from '../lib/motion'
import { supabase } from '../lib/supabase'

// Grouped navigation: what you plan vs. what you track.
const NAV_GROUPS = [
  {
    label: 'Plan',
    items: [
      { to: '/',          label: 'Board',    icon: LayoutGrid   },
      { to: '/today',     label: 'Today',    icon: Sun          },
      { to: '/calendar',  label: 'Calendar', icon: CalendarDays },
      { to: '/notes',     label: 'Notes',    icon: NotebookPen  },
    ],
  },
  {
    label: 'Track',
    items: [
      { to: '/recurring', label: 'Recurring', short: 'Routines', icon: Repeat2   },
      { to: '/dashboard', label: 'Dashboard', short: 'Stats', icon: BarChart2 },
    ],
  },
]
const navItems = NAV_GROUPS.flatMap(g => g.items)

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-accent-600 flex items-center justify-center shadow-sm shrink-0">
        <Check size={14} strokeWidth={3} className="text-white" />
      </div>
      <span className="text-title text-gray-900 dark:text-white">TrackU</span>
    </div>
  )
}

function SideLink({ to, label, icon: Icon }) {
  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        `flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-body font-medium transition-colors duration-150 ${
          isActive
            ? 'bg-gray-900/[0.06] dark:bg-white/10 text-gray-900 dark:text-white'
            : 'text-gray-500 dark:text-gray-400 hover:bg-gray-900/[0.04] dark:hover:bg-white/5 hover:text-gray-900 dark:hover:text-white'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Icon
            size={16}
            strokeWidth={isActive ? 2.2 : 1.8}
            className={isActive ? 'text-accent-600 dark:text-accent-400' : 'text-gray-400 dark:text-gray-500'}
          />
          {label}
        </>
      )}
    </NavLink>
  )
}

export default function AppShell({ session }) {
  const initials = session.user.email?.slice(0, 2).toUpperCase()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const location = useLocation()

  // The server sends reminders at your local time, so it needs this device's
  // time zone. Write it only when it changed (e.g. after travelling).
  useEffect(() => {
    // Leftovers from when each device tracked its own reminders.
    try { localStorage.removeItem('tracku_overdue_notified'); localStorage.removeItem('tracku_recurring_hourly') } catch { /* private mode */ }
    let tz
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return }
    if (!tz) return
    const userId = session.user.id
    supabase.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
      .then(({ data, error }) => {
        if (error || data?.timezone === tz) return   // error: column not added yet
        supabase.from('user_settings').upsert({ user_id: userId, timezone: tz }, { onConflict: 'user_id' }).then(() => {})
      })
  }, [session.user.id])

  // ⌘K / Ctrl+K opens the command palette from anywhere.
  useEffect(() => {
    function onKey(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(o => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    // On desktop the sidebar and main area float as two panels.
    <div className="flex h-[100dvh] overflow-hidden pt-[env(safe-area-inset-top,0px)] md:p-3 md:gap-3">
      {/* Sidebar */}
      <aside className="glass hidden md:flex flex-col w-56 min-w-56 rounded-2xl border border-gray-200/70 dark:border-white/10 shadow-sm">

        <div className="px-4 pt-4 pb-3 space-y-3">
          <Logo />
          <button
            onClick={() => setPaletteOpen(true)}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-gray-200/80 dark:border-white/10 bg-white/60 dark:bg-white/5 text-meta text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
          >
            <Search size={13} />
            <span className="flex-1 text-left">Search or jump to…</span>
            <kbd className="font-mono text-label text-gray-400 border border-gray-200 dark:border-white/10 rounded px-1 py-px">
              {isMac ? '⌘K' : 'Ctrl K'}
            </kbd>
          </button>
        </div>

        {/* Grouped nav */}
        <nav className="flex-1 px-2.5 py-1 space-y-4 overflow-y-auto">
          {NAV_GROUPS.map(group => (
            <div key={group.label} className="space-y-0.5">
              <p className="eyebrow px-2.5 pb-1">{group.label}</p>
              {group.items.map(item => <SideLink key={item.to} {...item} />)}
            </div>
          ))}
        </nav>

        {/* Bottom */}
        <div className="px-2.5 py-3 border-t border-gray-900/5 dark:border-white/5 space-y-0.5">
          <SideLink to="/settings" label="Settings" icon={Settings} />
          <div className="flex items-center gap-2.5 px-2.5 py-1.5">
            <div className="w-6 h-6 rounded-full bg-gray-200 dark:bg-white/10 flex items-center justify-center text-label font-semibold text-gray-600 dark:text-gray-300 shrink-0">
              {initials}
            </div>
            <p className="text-meta text-gray-500 dark:text-gray-400 truncate min-w-0">{session.user.email}</p>
          </div>
        </div>
      </aside>

      <main className="glass flex-1 overflow-hidden flex flex-col pb-nav-safe md:rounded-2xl md:border md:border-gray-200/70 md:dark:border-white/10 md:shadow-sm">
          {/* Each page fades in when you switch to it (no exit → no double render). */}
          <m.div
            key={location.pathname}
            className="flex-1 min-h-0 flex flex-col"
            // Opacity only: a transform here would break position:fixed sheets inside pages.
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
          <Routes>
            <Route path="/" element={<BoardPage session={session} />} />
            <Route path="/today" element={<TodayPage session={session} />} />
            <Route path="/recurring" element={<RecurringPage session={session} />} />
            <Route path="/dashboard" element={<DashboardPage session={session} />} />
            <Route path="/calendar" element={<CalendarPage session={session} />} />
            <Route path="/settings" element={<SettingsPage session={session} />} />
            <Route path="/notes" element={
              <Suspense fallback={<div className="flex-1 flex items-center justify-center text-meta text-gray-400">Loading…</div>}>
                <NotesPage session={session} />
              </Suspense>
            } />
          </Routes>
          </m.div>
      </main>

      {/* Mobile bottom nav */}
      <nav className="glass md:hidden fixed bottom-0 left-0 right-0 z-50 border-t border-gray-200/70 dark:border-white/10 pb-safe">
        <div className="flex">
          {[...navItems, { to: '/settings', label: 'Settings', icon: Settings }].map(({ to, label, short, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex-1 flex flex-col items-center py-2 min-h-[52px] justify-center text-[10px] font-medium transition-colors min-w-0 select-none ${
                  isActive ? 'text-accent-600 dark:text-accent-400' : 'text-gray-400 dark:text-gray-500'
                }`
              }
            >
              {({ isActive }) => (
                <Pressable as="span" scale={0.86} className="relative flex flex-col items-center gap-1 w-full">
                  {isActive && (
                    <m.span
                      layoutId="tabbar-pill"
                      transition={spring.snappy}
                      className="absolute -top-1 h-8 w-12 rounded-full bg-accent-500/10 dark:bg-accent-400/15"
                    />
                  )}
                  <Icon size={20} strokeWidth={isActive ? 2.2 : 1.8} className="relative" />
                  <span className="relative truncate w-full text-center">{short || label}</span>
                </Pressable>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      <AnimatePresence>{paletteOpen && <CommandPalette key="palette" session={session} onClose={() => setPaletteOpen(false)} />}</AnimatePresence>
    </div>
  )
}
