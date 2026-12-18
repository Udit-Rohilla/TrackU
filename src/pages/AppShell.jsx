// App shell for a signed-in user: sidebar (desktop), phone tab bar, routes and the ⌘K palette.
// Rendered by App.jsx once a Supabase session exists; every page gets `session` as a prop.
// Also keeps user_settings.timezone current (server-side reminders depend on it).
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Routes, Route, NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  LockKeyhole, LayoutGrid, Sun, Repeat2, BarChart2, CalendarDays, Settings, Check, Search, NotebookPen,
} from 'lucide-react'
import BoardPage from './BoardPage'
// Notes (and the Tiptap editor) load only when you open Notes.
// Board loads with the app; every other page is its own chunk, fetched on first visit
// (and prefetched right after start-up so switching tabs stays instant).
const pageImports = {
  today: () => import('./TodayPage'),
  calendar: () => import('./CalendarPage'),
  recurring: () => import('./RecurringPage'),
  dashboard: () => import('./DashboardPage'),
  settings: () => import('./SettingsPage'),
  notes: () => import('./NotesPage'),
}
const TodayPage = lazy(pageImports.today)
const CalendarPage = lazy(pageImports.calendar)
const RecurringPage = lazy(pageImports.recurring)
const DashboardPage = lazy(pageImports.dashboard)
const SettingsPage = lazy(pageImports.settings)
const VaultPage = lazy(() => import("./VaultPage"))
const NotesPage = lazy(pageImports.notes)
import { loadTaskModal } from '../components/tasks/taskModalLoader'
import MobileTabBar from '../components/MobileTabBar'
import * as m from 'motion/react-m'
import { AnimatePresence } from 'motion/react'
import { supabase } from '../lib/supabase'
import { pageIn } from '../lib/motion'

const CommandPalette = lazy(() => import('../components/CommandPalette'))

// Grouped navigation: what you plan vs. what you track.
const NAV_GROUPS = [
  {
    label: 'Plan',
    items: [
      { to: '/',          label: 'Board',    icon: LayoutGrid   },
      { to: '/today',     label: 'Today',    icon: Sun          },
      { to: '/calendar',  label: 'Calendar', icon: CalendarDays },
      { to: '/vault', label: 'Vault', icon: LockKeyhole },
      { to: '/notes',     label: 'Notes',    icon: NotebookPen  },
    ],
  },
  {
    label: 'Track',
    items: [
      { to: '/recurring', label: 'Routines', icon: Repeat2   },
      { to: '/dashboard', label: 'Stats', icon: BarChart2 },
    ],
  },
]

// Routes we remember in localStorage ('tracku_last_tab') to reopen on next launch.
const LAST_TABS = ['/', '/today', '/calendar', '/notes', '/recurring', '/dashboard', '/settings']

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

// Sidebar brand mark.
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

// One sidebar nav link; `end` on "/" so Board isn't highlighted on every route.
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
            className={isActive ? 'text-accent-600 dark:text-accent-400' : 'text-gray-500 dark:text-gray-400'}
          />
          {label}
        </>
      )}
    </NavLink>
  )
}

// Root layout for the signed-in app. Props: session (Supabase auth session).
export default function AppShell({ session }) {
  const initials = session.user.email?.slice(0, 2).toUpperCase()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const restoredRef = useRef(false)

  // Restore once, only for the initial plain home URL. Mark consumed before
  // navigating so subsequent route changes never reapply stale state.
  useEffect(() => {
    if (!restoredRef.current) {
      restoredRef.current = true
      if (location.pathname === '/' && !location.search && !location.hash) {
        try {
          const last = localStorage.getItem('tracku_last_tab')
          if (last && last !== '/' && LAST_TABS.includes(last)) {
            navigate(last, { replace: true })
            return
          }
        } catch { /* private mode */ }
      }
    }
    if (LAST_TABS.includes(location.pathname)) try { localStorage.setItem('tracku_last_tab', location.pathname) } catch { /* private mode */ }
  }, [location.pathname, location.search, location.hash, navigate])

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

  // Warm the other page chunks once the app is idle.
  useEffect(() => {
    const warm = () => { Object.values(pageImports).forEach(load => load().catch(() => {})); loadTaskModal().catch(() => {}); import('../components/CommandPalette').catch(() => {}) }
    const id = 'requestIdleCallback' in window ? requestIdleCallback(warm, { timeout: 3000 }) : setTimeout(warm, 1500)
    return () => ('cancelIdleCallback' in window ? cancelIdleCallback(id) : clearTimeout(id))
  }, [])

  // Page headers' search buttons open the palette.
  useEffect(() => {
    const open = () => setPaletteOpen(true)
    // Any page can open the palette with window.dispatchEvent(new Event('tracku:palette')).
    window.addEventListener('tracku:palette', open)
    return () => window.removeEventListener('tracku:palette', open)
  }, [])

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
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-gray-200/80 dark:border-white/10 bg-white/60 dark:bg-white/5 text-meta text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
          >
            <Search size={13} />
            <span className="flex-1 text-left">Search or jump to…</span>
            <kbd className="font-mono text-label text-gray-500 border border-gray-200 dark:border-white/10 rounded px-1 py-px">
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
          <Suspense fallback={null}>
            <VaultPage key={session.user.id} account={session.user.id} visible={location.pathname === '/vault'} />
          </Suspense>
          {/* Each page fades in when you switch to it (no exit → no double render). */}
          <m.div
            style={location.pathname === '/vault' ? { display: 'none' } : undefined}
            key={location.pathname}
            className="flex-1 min-h-0 flex flex-col"
            // No transform here (it would break position:fixed sheets inside pages);
            // the blur clears to filter:none for the same reason.
            {...pageIn}
          >
          <Suspense fallback={<div className="flex-1" />}>
          <Routes>
            <Route path="/vault" element={null} />
            <Route path="/" element={<BoardPage session={session} />} />
            <Route path="/today" element={<TodayPage session={session} />} />
            <Route path="/recurring" element={<RecurringPage session={session} />} />
            <Route path="/dashboard" element={<DashboardPage session={session} />} />
            <Route path="/calendar" element={<CalendarPage session={session} />} />
            <Route path="/settings" element={<SettingsPage session={session} />} />
            <Route path="/notes" element={
<NotesPage session={session} />
            } />
          </Routes>
          </Suspense>
          </m.div>
      </main>

      {/* Phone: 5-slot tab bar (Today · Board · + · Calendar · More) */}
      <MobileTabBar />

      <AnimatePresence>{paletteOpen && <Suspense key="palette" fallback={null}><CommandPalette session={session} onClose={() => setPaletteOpen(false)} /></Suspense>}</AnimatePresence>
    </div>
  )
}
