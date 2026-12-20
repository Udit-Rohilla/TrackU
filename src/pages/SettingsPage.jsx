// Settings page (/settings): theme, board default, week start, motion, tags, statuses, ntfy push, password, sign-out.
// Synced prefs (theme, ntfy_topic) live in user_settings; device-only prefs live in localStorage ('tracku_*').
// Tags and statuses are shared tables, so changes here also show in the iOS app.
import { useState, useEffect, useRef } from 'react'
import clsx from 'clsx'
import { X, Plus } from 'lucide-react'
import { supabase, withSessionRetry } from '../lib/supabase'
import { useToast } from '../components/ui/toastContext'
import { sendNtfyNotification } from '../lib/notifications'
import { applyTheme } from '../lib/appearance'
import VaultSupport from '../components/settings/VaultSupport'
import PasswordForm from '../components/settings/PasswordForm'
import StatusSettings from '../components/settings/StatusSettings'
import { useDialog } from '../components/ui/dialogContext'
import { isReduced, setReduced } from '../lib/reduceMotion'
import Segmented from '../components/ui/Segmented'

// Settings (Ledger): one centred column of grouped rows — label + description on
// the left, the control on the right. Jump chips scroll to each section and light
// up as you scroll (the last one also when you reach the bottom). Account and the
// Danger zone share one chip; Danger is its own red block at the end.

// Tag colour cycle: new tags take the next colour; clicking a swatch steps through these.
const COLORS = ['#7C3AED', '#2563EB', '#0891B2', '#059669', '#D97706', '#DC2626', '#DB2777', '#9CA3AF']
const SECTIONS = [['general', 'General'], ['tags', 'Tags'], ['statuses', 'Statuses'], ['notifications', 'Notifications'], ['account', 'Account']]

// Per-user preferences kept in this browser. Cleared on sign-out.
function clearAppStorage() {
  try { Object.keys(localStorage).filter(k => k.startsWith('tracku_')).forEach(k => localStorage.removeItem(k)) } catch { /* private mode */ }
}

// Rounded card that holds a group of settings rows.
const Group = ({ children, className }) => <div className={clsx('rounded-2xl border border-gray-200 dark:border-white/10 overflow-hidden bg-white dark:bg-gray-950', className)}>{children}</div>
// One settings row: title + optional description on the left, control (children) on the right.
function Row({ title, desc, children, className }) {
  return (
    <div className={clsx('flex items-center gap-3.5 px-4 py-3 min-h-[52px] border-b last:border-b-0 border-gray-100 dark:border-white/[0.06]', className)}>
      <div className="flex-1 min-w-0">
        <p className="text-[14px] font-medium text-gray-900 dark:text-white">{title}</p>
        {desc && <p className="text-[12.5px] leading-snug text-gray-500 dark:text-gray-400 mt-0.5">{desc}</p>}
      </div>
      {children}
    </div>
  )
}
const Seg = props => <Segmented {...props} />
const btn = 'h-8 px-3 rounded-lg border border-gray-200 dark:border-white/10 text-meta font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 whitespace-nowrap shrink-0 disabled:opacity-50'

// Settings route. Props: session.
export default function SettingsPage({ session }) {
  const uid = session.user.id
  const dialog = useDialog()
  const toast = useToast()
  const [statusCounts, setStatusCounts] = useState({})
  const [tagCounts, setTagCounts] = useState({})
  const [loading, setLoading] = useState(true)
  const [theme, setThemeState] = useState(localStorage.getItem('theme') || 'system')
  const [defaultFilter, setDefaultFilter] = useState(localStorage.getItem('tracku_board_default') || 'all')
  const [reduce, setReduce] = useState(isReduced)
  const [weekStart, setWeekStart] = useState(localStorage.getItem('tracku_week_start') === '1' ? '1' : '0')
  const [tags, setTags] = useState([])
  const [names, setNames] = useState({})
  const [newTag, setNewTag] = useState('')
  const [ntfyTopic, setNtfyTopic] = useState('')
  const [ntfyState, setNtfyState] = useState(null)   // saved | ok | null
  const [testing, setTesting] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [pwOpen, setPwOpen] = useState(false)
  const [active, setActive] = useState('general')
  const scrollRef = useRef(null)
  const chipsRef = useRef(null)
  // Keep the highlighted chip visible in the (phone) chip row.
  useEffect(() => {
    const row = chipsRef.current, chip = row?.querySelector('[aria-current=true]')
    if (!row || !chip) return
    const l = chip.offsetLeft - 16, r = chip.offsetLeft + chip.offsetWidth + 16 - row.clientWidth
    if (row.scrollLeft > l) row.scrollLeft = l
    else if (row.scrollLeft < r) row.scrollLeft = r
  }, [active])
  const provider = session.user.app_metadata?.providers?.includes('google') || session.user.app_metadata?.provider === 'google' ? 'Google' : 'email'

  useEffect(() => {
    const sync = () => setThemeState(localStorage.getItem('theme') || 'system')
    window.addEventListener('tracku:appearance', sync)
    return () => window.removeEventListener('tracku:appearance', sync)
  }, [])

  useEffect(() => {
    Promise.all([
      supabase.from('user_settings').select('ntfy_topic, theme').eq('user_id', uid).maybeSingle(),
      // No user filter: RLS returns only this user's tags.
      supabase.from('tags').select('*').order('position', { ascending: true, nullsFirst: false }).order('name'),
      supabase.from('tasks').select('status_id, status, task_tags(tag_id)').eq('user_id', uid).neq('archived', true),
    ]).then(([{ data: settings }, { data: tagData }, { data: taskData }]) => {
      if (settings?.ntfy_topic) setNtfyTopic(settings.ntfy_topic)
      // The server theme only wins when this device has no local choice yet.
      if (settings?.theme && !localStorage.getItem('theme')) { setThemeState(settings.theme); applyTheme(settings.theme) }
      setTags(tagData || [])
      const sc = {}, tc = {}
      ;(taskData || []).forEach(t => {
        sc[t.status_id] = (sc[t.status_id] || 0) + 1
        // Tag counts are open tasks only; status counts include every non-archived task.
        if (t.status !== 'done') (t.task_tags || []).forEach(x => { tc[x.tag_id] = (tc[x.tag_id] || 0) + 1 })
      })
      setStatusCounts(sc); setTagCounts(tc)
      setLoading(false)
    })
  }, [uid])

  // Jump chips: highlight the section in view; the last one at the bottom.
  function onScroll() {
    const sc = scrollRef.current
    if (!sc) return
    let cur = 'general'
    for (const [id] of SECTIONS) { const el = sc.querySelector(`#settings-${id}`); if (el && el.offsetTop - sc.scrollTop < 140) cur = id }
    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 8) cur = SECTIONS.at(-1)[0]
    setActive(cur)
  }
  function jump(id) {
    const sc = scrollRef.current, el = sc?.querySelector(`#settings-${id}`)
    if (el) sc.scrollTo({ top: el.offsetTop - 64, behavior: isReduced() ? 'auto' : 'smooth' })
  }

  async function changeTheme(t) {
    setThemeState(t); applyTheme(t)
    const { error } = await withSessionRetry(() => supabase.from('user_settings').upsert({ user_id: uid, theme: t, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
    if (error) toast("Theme changed here, but couldn't sync it to your other devices", { tone: 'error' })
  }
  function changeDefault(id) { setDefaultFilter(id); localStorage.setItem('tracku_board_default', id) }
  function changeReduce(v) { setReduce(v === 'on'); setReduced(v === 'on') }
  function changeWeekStart(v) { setWeekStart(v); localStorage.setItem('tracku_week_start', v); window.dispatchEvent(new Event('tracku:weekstart')) }

  // Optimistic update; rolls back and toasts if the write fails.
  async function updateTag(tag, patch) {
    const before = tag
    setTags(prev => prev.map(t => t.id === tag.id ? { ...t, ...patch } : t))
    const { error } = await withSessionRetry(() => supabase.from('tags').update(patch).eq('id', tag.id))
    if (error) { setTags(prev => prev.map(t => t.id === tag.id ? before : t)); toast("Couldn't save the tag — check your connection", { tone: 'error' }) }
  }
  function commitName(tag) {
    const v = (names[tag.id] ?? tag.name).trim()
    setNames(n => { const x = { ...n }; delete x[tag.id]; return x })
    if (v && v !== tag.name) updateTag(tag, { name: v })
  }
  // task_tags rows go with the tag (ON DELETE CASCADE); the tasks themselves stay.
  async function deleteTag(tag) {
    const n = tagCounts[tag.id] || 0
    if (!await dialog.confirm({ title: `Delete “${tag.name}”?`, message: n ? `It's on ${n} open ${n === 1 ? 'task' : 'tasks'}. The tasks stay; only the tag is removed.` : 'The tag is removed from every task.', confirmLabel: 'Delete tag', danger: true })) return
    const { error } = await withSessionRetry(() => supabase.from('tags').delete().eq('id', tag.id))
    if (error) { toast("Couldn't delete the tag — check your connection", { tone: 'error' }); return }
    setTags(prev => prev.filter(t => t.id !== tag.id))
    if (defaultFilter === tag.id) changeDefault('all')
  }
  async function createTag() {
    const name = newTag.trim()
    if (!name) return
    setNewTag('')
    const color = COLORS[tags.length % COLORS.length]
    const { data } = await withSessionRetry(() => supabase.from('tags').insert({ name, color, user_id: uid, position: tags.length }).select().single())
    if (!data) { setNewTag(name); toast("Couldn't create the tag — check your connection", { tone: 'error' }); return }
    setTags(prev => [...prev, data])
  }

  async function saveNtfy() {
    const { error } = await withSessionRetry(() => supabase.from('user_settings').upsert({ user_id: uid, ntfy_topic: ntfyTopic.trim() || null, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
    if (error) { toast("Couldn't save the topic — check your connection", { tone: 'error' }); return }
    setNtfyState('saved')
  }
  async function testNotification() {
    const topic = ntfyTopic.trim()
    if (!topic) return
    setTesting(true)
    const ok = await sendNtfyNotification(topic, 'TrackU Test', 'Your reminders are working!')
    setTesting(false)
    if (ok) { setNtfyState('ok'); toast('Test notification sent') } else toast('Test failed — check the topic name and try again', { tone: 'error' })
  }
  // Clear tracku_* localStorage first so the next user on this browser starts clean.
  async function signOut() {
    if (!await dialog.confirm({ title: 'Sign out?', message: 'You’ll be signed out on this device. Your tasks stay safe.', confirmLabel: 'Sign out', danger: true })) return
    setSigningOut(true); clearAppStorage()
    await supabase.auth.signOut()
  }

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-gray-500">Loading…</div>

  const h2 = 'px-1 pb-2 text-[12.5px] font-semibold text-gray-500 dark:text-gray-400 flex items-baseline justify-between'
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex items-center px-4 md:px-6 h-14 border-b border-gray-100 dark:border-gray-800 shrink-0">
        <h1 className="text-title text-gray-900 dark:text-white">Settings</h1>
      </div>

      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto">
        {/* Jump chips */}
        <div className="sticky top-0 z-10 bg-white/90 dark:bg-gray-950/90 backdrop-blur border-b border-gray-100 dark:border-white/[0.06]">
          <div ref={chipsRef} className="relative max-w-[680px] mx-auto px-4 md:px-6 py-2.5 flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
            {SECTIONS.map(([id, label]) => (
              <button key={id} type="button" onClick={() => jump(id)} aria-current={active === id ? 'true' : undefined}
                className={clsx('shrink-0 h-7 px-3 rounded-full border text-[12.5px] font-medium transition-colors',
                  active === id ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-gray-900 dark:border-white' : 'border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:border-gray-300')}>{label}</button>
            ))}
          </div>
        </div>

        <div className="max-w-[680px] mx-auto px-4 md:px-6 pt-2 pb-36 md:pb-24 space-y-7">
          {/* General */}
          <section id="settings-general" className="pt-4">
            <h2 className={h2}>General</h2>
            <Group>
              <Row title="Theme" desc="System follows your device.">
                <Seg value={theme} onChange={changeTheme} options={[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']]} />
              </Row>
              <Row title="Board opens on" desc="Which tag the Board shows first.">
                <select value={defaultFilter} onChange={e => changeDefault(e.target.value)} aria-label="Board opens on"
                  className="h-8 max-w-[9rem] rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 px-2 text-meta text-gray-700 dark:text-gray-200">
                  <option value="all">All tasks</option>
                  {tags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </Row>
              <Row title="Week starts on" desc="Calendar weeks and months.">
                <Seg value={weekStart} onChange={changeWeekStart} options={[['0', 'Sun'], ['1', 'Mon']]} />
              </Row>
              <Row title="Reduce motion" desc="Swap slides and bounces for quick fades. TrackU ignores your phone's setting.">
                <Seg value={reduce ? 'on' : 'off'} onChange={changeReduce} options={[['off', 'Off'], ['on', 'On']]} />
              </Row>
            </Group>
          </section>

          {/* Tags */}
          <section id="settings-tags">
            <h2 className={h2}><span>Tags <span className="font-medium ml-1">{tags.length}</span></span></h2>
            <Group>
              {tags.map(tag => (
                <div key={tag.id} className="group flex items-center gap-3 px-4 py-2 min-h-[46px] border-b border-gray-100 dark:border-white/[0.06]">
                  <button type="button" aria-label={`Change colour of ${tag.name}`} title="Change colour"
                    onClick={() => updateTag(tag, { color: COLORS[(COLORS.indexOf(tag.color) + 1) % COLORS.length] })}
                    className="relative before:absolute before:-inset-2.5 before:content-[''] w-3.5 h-3.5 rounded-[4px] shrink-0 ring-offset-2 ring-offset-white dark:ring-offset-gray-950 hover:ring-2 ring-gray-300 dark:ring-white/20" style={{ backgroundColor: tag.color }} />
                  <input value={names[tag.id] ?? tag.name} aria-label="Tag name"
                    onChange={e => setNames(n => ({ ...n, [tag.id]: e.target.value }))} onBlur={() => commitName(tag)}
                    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setNames(n => { const x = { ...n }; delete x[tag.id]; return x }); e.currentTarget.blur() } }}
                    className="flex-1 min-w-0 bg-transparent rounded-md px-1 -mx-1 py-1 text-[16px] md:text-[14px] text-gray-900 dark:text-white outline-none focus:bg-gray-50 dark:focus:bg-white/5" />
                  <span className="text-[12px] text-gray-500 tabular-nums shrink-0">{tagCounts[tag.id] || 0} open</span>
                  <button type="button" onClick={() => deleteTag(tag)} aria-label={`Delete ${tag.name}`}
                    className="w-7 h-7 rounded-lg grid place-items-center text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100">
                    <X size={14} />
                  </button>
                </div>
              ))}
              <form onSubmit={e => { e.preventDefault(); createTag() }} className="flex items-center gap-3 px-4 py-2 min-h-[46px]">
                <Plus size={14} className="text-gray-400 shrink-0" />
                <input value={newTag} onChange={e => setNewTag(e.target.value)} placeholder="New tag" enterKeyHint="done"
                  className="flex-1 min-w-0 bg-transparent outline-none text-[16px] md:text-[14px] text-gray-900 dark:text-white placeholder-gray-500" />
              </form>
            </Group>
          </section>

          {/* Statuses */}
          <section id="settings-statuses">
            <h2 className={h2}>Statuses</h2>
            <Group className="px-3 py-3"><StatusSettings uid={uid} taskCount={id => statusCounts[id] || 0} /></Group>
          </section>

          {/* Notifications */}
          <section id="settings-notifications">
            <h2 className={h2}>Notifications</h2>
            <Group>
              <Row title="Push via ntfy" desc={<>Install the <a href="https://ntfy.sh" target="_blank" rel="noopener noreferrer" className="text-accent-600 dark:text-accent-400 hover:underline">ntfy app</a>, subscribe to your topic and paste it here. Treat it like a password.</>}>
                {ntfyState === 'ok' && <span className="text-[12px] text-emerald-600 dark:text-emerald-400 shrink-0">✓ Working</span>}
                {ntfyState === 'saved' && <span className="text-[12px] text-gray-500 shrink-0">Saved</span>}
              </Row>
              <form onSubmit={e => { e.preventDefault(); saveNtfy() }} className="flex flex-wrap gap-2 px-4 pb-3.5">
                <input value={ntfyTopic} onChange={e => { setNtfyTopic(e.target.value); setNtfyState(null) }} placeholder="your-private-topic"
                  className="flex-1 min-w-[160px] h-9 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 px-3 text-[16px] md:text-[14px] text-gray-900 dark:text-white outline-none focus:border-accent-400 placeholder-gray-500" />
                <button type="submit" className={btn}>Save</button>
                <button type="button" onClick={testNotification} disabled={!ntfyTopic.trim() || testing} className={btn}>{testing ? 'Sending…' : 'Send test'}</button>
              </form>
            </Group>
          </section>

          {/* Account */}
          <section id="settings-account">
            <h2 className={h2}>Account</h2>
            <Group>
              <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100 dark:border-white/[0.06]">
                <div className="w-9 h-9 rounded-full bg-gradient-to-br from-accent-500 to-indigo-500 grid place-items-center text-[13px] font-semibold text-white shrink-0">{session.user.email?.slice(0, 2).toUpperCase()}</div>
                <div className="min-w-0"><p className="text-[14px] font-medium text-gray-900 dark:text-white truncate">{session.user.email}</p><p className="text-[12.5px] text-gray-500 dark:text-gray-400">Signed in with {provider}</p></div>
              </div>
              <Row title="Password" desc={provider === 'Google' ? 'Use email and password as well as Google.' : 'Change the password you sign in with.'}>
                <button type="button" onClick={() => setPwOpen(o => !o)} className={btn}>{pwOpen ? 'Cancel' : 'Change password'}</button>
              </Row>
              {pwOpen && <div className="px-4 pb-4 -mt-1"><PasswordForm email={session.user.email} requireCurrent submitLabel="Save new password" onDone={() => { setPwOpen(false); toast('Password changed') }} /></div>}
            </Group>
            {import.meta.env.VITE_VAULT_SUPPORT === 'true' && <VaultSupport key={uid} account={session.user} />}
          </section>

          {/* Danger zone */}
          <section>
            <h2 className={clsx(h2, '!text-red-600 dark:!text-red-400')}>Danger zone</h2>
            <Group className="!border-red-200 dark:!border-red-500/25">
              <Row title="Sign out" desc="Signs you out on this device. Your tasks stay safe.">
                <button type="button" onClick={signOut} disabled={signingOut}
                  className="h-8 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-meta font-semibold shrink-0 disabled:opacity-60 active:scale-[0.98]">{signingOut ? 'Signing out…' : 'Sign out'}</button>
              </Row>
            </Group>
          </section>
        </div>
      </div>
    </div>
  )
}
