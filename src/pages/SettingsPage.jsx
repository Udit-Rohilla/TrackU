import { useState, useEffect } from 'react'
import clsx from 'clsx'
import { Sun, Monitor, Moon, LogOut, Bell, Tag, Palette, LayoutGrid, User, AlertTriangle, Pencil, Trash2, Columns3 } from 'lucide-react'
import { supabase, withSessionRetry } from '../lib/supabase'
import { useToast } from '../components/ui/toastContext'
import { sendNtfyNotification } from '../lib/notifications'
import { applyTheme } from '../lib/appearance'
import PasswordForm from '../components/settings/PasswordForm'
import StatusSettings from '../components/settings/StatusSettings'
import { useDialog } from '../components/ui/dialogContext'

const COLORS = ['#7C3AED','#2563EB','#0891B2','#059669','#D97706','#DC2626','#DB2777','#9CA3AF']


function Card({ children, className }) {
  return (
    <div className={clsx('card overflow-hidden', className)}>
      {children}
    </div>
  )
}

function CardHeader({ icon: Icon, title, color = 'text-accent-600 dark:text-accent-400' }) {
  return (
    <div className="flex items-center gap-2 px-5 pt-5 pb-1">
      <Icon size={16} strokeWidth={2} className={clsx('shrink-0', color)} />
      <h2 className="text-body font-semibold text-gray-900 dark:text-white">{title}</h2>
    </div>
  )
}

function ThemeOption({ id, label, icon: Icon, active, onClick }) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex-1 flex flex-col items-center gap-2 py-3.5 px-2 rounded-xl border-2 transition-all active:scale-95',
        active
          ? 'border-accent-500 bg-accent-50 dark:bg-accent-950/30'
          : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800/50',
      )}
    >
      <Icon
        size={20}
        strokeWidth={1.8}
        className={active ? 'text-accent-600 dark:text-accent-400' : 'text-gray-500 dark:text-gray-400'}
      />
      <span className={clsx(
        'text-xs font-medium',
        active ? 'text-accent-600 dark:text-accent-400' : 'text-gray-500 dark:text-gray-400',
      )}>{label}</span>
    </button>
  )
}

function ColorDots({ selected, onChange }) {
  return (
    <div className="flex gap-2 flex-wrap">
      {COLORS.map(c => (
        <button
          key={c}
          onClick={() => onChange(c)}
          className="w-5 h-5 rounded-full transition-transform hover:scale-110 active:scale-95 shrink-0"
          style={{ backgroundColor: c, outline: selected === c ? `2.5px solid ${c}` : 'none', outlineOffset: 2 }}
        />
      ))}
    </div>
  )
}

// Per-user preferences kept in this browser (board filter, sort, tag tabs…).
// Cleared on sign-out so the next person on this device starts clean.
function clearAppStorage() {
  try {
    Object.keys(localStorage).filter(k => k.startsWith('tracku_')).forEach(k => localStorage.removeItem(k))
  } catch { /* private mode */ }
}

export default function SettingsPage({ session }) {
  const dialog = useDialog()
  // Open tasks per status, so deleting a status can offer to move them.
  const [statusCounts, setStatusCounts] = useState({})
  useEffect(() => {
    supabase.from('tasks').select('status_id').eq('user_id', session.user.id).neq('archived', true)
      .then(({ data, error }) => { if (!error) setStatusCounts((data || []).reduce((m, t) => ({ ...m, [t.status_id]: (m[t.status_id] || 0) + 1 }), {})) })
  }, [session.user.id])
  const toast = useToast()
  const [loading, setLoading]             = useState(true)
  const [theme, setThemeState]            = useState(localStorage.getItem('theme') || 'system')

  useEffect(() => {
    const sync = () => {
      setThemeState(localStorage.getItem('theme') || 'system')
    }
    window.addEventListener('tracku:appearance', sync)
    return () => window.removeEventListener('tracku:appearance', sync)
  }, [])
  const [defaultFilter, setDefaultFilter] = useState(localStorage.getItem('tracku_board_default') || 'all')
  const [tags, setTags]                   = useState([])
  const [editingTagId, setEditingTagId]   = useState(null)
  const [editForm, setEditForm]           = useState({ name: '', color: '' })
  const [deletingTagId, setDeletingTagId] = useState(null)
  const [newTag, setNewTag]               = useState(null)
  const [ntfyTopic, setNtfyTopic]         = useState('')
  const [ntfySaved, setNtfySaved]         = useState(false)
  const [testing, setTesting]             = useState(false)
  const [signingOut, setSigningOut]       = useState(false)

  useEffect(() => {
    Promise.all([
      supabase.from('user_settings').select('ntfy_topic, theme').eq('user_id', session.user.id).maybeSingle(),
      supabase.from('tags').select('*').order('position', { ascending: true, nullsFirst: false }).order('name'),
    ]).then(([{ data: settings }, { data: tagData }]) => {
      if (settings?.ntfy_topic) setNtfyTopic(settings.ntfy_topic)
      if (settings?.theme) {
        if (!localStorage.getItem('theme')) {
          setThemeState(settings.theme)
          applyTheme(settings.theme)
        }
      }
      setTags(tagData || [])
      setLoading(false)
    })
  }, [session.user.id])

  async function handleThemeChange(t) {
    setThemeState(t)
    applyTheme(t)
    const { error } = await withSessionRetry(() => supabase.from('user_settings').upsert(
      { user_id: session.user.id, theme: t, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    ))
    if (error) toast("Theme changed here, but couldn't sync it to your other devices", { tone: 'error' })
  }

  function handleDefaultFilterChange(id) {
    setDefaultFilter(id)
    localStorage.setItem('tracku_board_default', id)
  }

  function startEdit(tag) {
    setEditingTagId(tag.id)
    setEditForm({ name: tag.name, color: tag.color })
    setDeletingTagId(null)
    setNewTag(null)
  }

  async function saveEdit(tagId) {
    const name = editForm.name.trim()
    if (!name) return
    const { error } = await withSessionRetry(() => supabase.from('tags').update({ name, color: editForm.color }).eq('id', tagId))
    if (error) { toast("Couldn't save the tag — check your connection", { tone: 'error' }); return }
    setTags(prev => prev.map(t => t.id === tagId ? { ...t, name, color: editForm.color } : t))
    setEditingTagId(null)
  }

  async function deleteTag(tagId) {
    // Deleting the tag removes its task links too (ON DELETE CASCADE), so one
    // write either fully succeeds or leaves everything as it was.
    const { error } = await withSessionRetry(() => supabase.from('tags').delete().eq('id', tagId))
    if (error) { toast("Couldn't delete the tag — check your connection", { tone: 'error' }); return }
    setTags(prev => prev.filter(t => t.id !== tagId))
    setDeletingTagId(null)
  }

  async function createTag() {
    const name = newTag?.name?.trim()
    if (!name) { setNewTag(null); return }
    const color = newTag.color || '#7C3AED'
    const { data } = await withSessionRetry(() => supabase.from('tags').insert({ name, color, user_id: session.user.id }).select().single())
    if (!data) { toast("Couldn't create the tag — check your connection", { tone: 'error' }); return }
    if (data) setTags(prev => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)))
    setNewTag(null)
  }

  async function saveNtfy() {
    const { error } = await withSessionRetry(() => supabase.from('user_settings').upsert(
      { user_id: session.user.id, ntfy_topic: ntfyTopic.trim() || null, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    ))
    if (error) { toast("Couldn't save the topic — check your connection", { tone: 'error' }); return }
    setNtfySaved(true)
    setTimeout(() => setNtfySaved(false), 2000)
  }

  async function testNotification() {
    const topic = ntfyTopic.trim()
    if (!topic) return
    setTesting(true)
    const ok = await sendNtfyNotification(topic, 'TrackU Test', 'Your reminders are working!')
    setTesting(false)
    if (ok) toast('Test notification sent')
    else toast('Test failed — check the topic name and try again', { tone: 'error' })
  }

  async function handleSignOut() {
    setSigningOut(true)
    clearAppStorage()
    await supabase.auth.signOut()
  }

  if (loading) return (
    <div className="flex items-center justify-center h-full text-sm text-gray-500">Loading…</div>
  )

  const allFilterOpts = [{ id: 'all', name: 'All Tasks', color: '#9CA3AF' }, ...tags]

  return (
    <div className="flex flex-col h-full overflow-hidden">

      {/* Page header */}
      <div className="px-5 md:px-8 pt-5 md:pt-6 pb-4 shrink-0">
        <h1 className="text-display text-gray-900 dark:text-white">Settings</h1>
        <p className="hidden md:block text-xs text-gray-500 dark:text-gray-400 mt-0.5">Manage your workspace preferences and account</p>
      </div>

      <div className="flex-1 overflow-y-auto px-4 md:px-8 pb-8">
        <div className="space-y-3 max-w-5xl">

          {/* ── Row 1: Appearance + Default View ── */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">

            {/* Appearance */}
            <Card>
              <CardHeader icon={Palette} title="Appearance" />
              <div className="px-5 pt-3 pb-5">
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">Interface theme</p>
                <div className="flex gap-2.5">
                  <ThemeOption id="light"  label="Light"  icon={Sun}     active={theme === 'light'}  onClick={() => handleThemeChange('light')}  />
                  <ThemeOption id="dark"   label="Dark"   icon={Moon}    active={theme === 'dark'}   onClick={() => handleThemeChange('dark')}   />
                  <ThemeOption id="system" label="System" icon={Monitor} active={theme === 'system'} onClick={() => handleThemeChange('system')} />
                </div>
              </div>
            </Card>

            {/* Default View */}
            <Card>
              <CardHeader icon={LayoutGrid} title="Default Tag View" />
              <div className="px-5 pt-3 pb-5">
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">Board opens to this tag filter on every visit</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {allFilterOpts.map(opt => (
                    <button
                      key={opt.id}
                      onClick={() => handleDefaultFilterChange(opt.id)}
                      className={clsx(
                        'flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs transition-all text-left active:scale-95',
                        defaultFilter === opt.id
                          ? 'bg-accent-50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-300 font-medium'
                          : 'text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800',
                      )}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: opt.color }} />
                      <span className="truncate">{opt.name}</span>
                      {defaultFilter === opt.id && (
                        <span className="ml-auto w-3.5 h-3.5 rounded-full bg-accent-600 flex items-center justify-center text-white text-[11px] shrink-0">✓</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </Card>
          </div>

          {/* ── Row 2: Labels + Notifications ── */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">

            {/* Labels */}
            <Card>
              <CardHeader icon={Tag} title="Manage Tags" />
              <div className="px-5 pt-3 pb-4">
                <div className="space-y-0.5">
                  {tags.map(tag => (
                    <div key={tag.id}>
                      {editingTagId === tag.id ? (
                        <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-3 space-y-2.5 border border-accent-200 dark:border-accent-800">
                          <input
                            autoFocus
                            value={editForm.name}
                            onChange={e => setEditForm(p => ({ ...p, name: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(tag.id); if (e.key === 'Escape') setEditingTagId(null) }}
                            className="w-full text-sm bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg px-3 py-2 text-gray-900 dark:text-white outline-none focus:border-accent-400"
                          />
                          <div className="flex items-center gap-2">
                            <ColorDots selected={editForm.color} onChange={c => setEditForm(p => ({ ...p, color: c }))} />
                            <div className="flex gap-1.5 ml-auto shrink-0">
                              <button onClick={() => saveEdit(tag.id)} className="text-xs px-3 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white font-medium transition-all active:scale-95">Save</button>
                              <button onClick={() => setEditingTagId(null)} className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700 transition-all active:scale-95">Cancel</button>
                            </div>
                          </div>
                        </div>
                      ) : deletingTagId === tag.id ? (
                        <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-red-50 dark:bg-red-900/20">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
                          <span className="flex-1 text-xs text-red-600 dark:text-red-400">Delete "{tag.name}"?</span>
                          <button onClick={() => deleteTag(tag.id)} className="text-xs px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-medium transition-all active:scale-95">Yes</button>
                          <button onClick={() => setDeletingTagId(null)} className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 hover:bg-white dark:hover:bg-gray-800 transition-all active:scale-95">No</button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800/60 group transition-colors">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
                          <span className="flex-1 text-sm text-gray-700 dark:text-gray-300">{tag.name}</span>
                          {/* Always visible on mobile (no hover); hover-reveal on desktop */}
                          <div className="flex gap-1 opacity-100 md:can-hover:opacity-0 md:group-hover:opacity-100 transition-opacity">
                            <button
                              onClick={() => startEdit(tag)}
                              className="p-2 md:p-1.5 rounded-lg text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-all"
                            >
                              <Pencil size={13} strokeWidth={2} />
                            </button>
                            <button
                              onClick={() => { setDeletingTagId(tag.id); setEditingTagId(null) }}
                              className="p-2 md:p-1.5 rounded-lg text-gray-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-all"
                            >
                              <Trash2 size={13} strokeWidth={2} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}

                  {tags.length === 0 && !newTag && (
                    <p className="text-xs text-gray-500 dark:text-gray-400 px-3 py-2">No labels yet.</p>
                  )}

                  {newTag ? (
                    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-3 space-y-2.5 mt-1 border border-accent-200 dark:border-accent-800">
                      <input
                        autoFocus
                        value={newTag.name}
                        onChange={e => setNewTag(p => ({ ...p, name: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter') createTag(); if (e.key === 'Escape') setNewTag(null) }}
                        placeholder="Label name…"
                        className="w-full text-sm bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg px-3 py-2 text-gray-900 dark:text-white outline-none focus:border-accent-400 placeholder-gray-300"
                      />
                      <div className="flex items-center gap-2">
                        <ColorDots selected={newTag.color} onChange={c => setNewTag(p => ({ ...p, color: c }))} />
                        <div className="flex gap-1.5 ml-auto shrink-0">
                          <button onClick={createTag} className="text-xs px-3 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white font-medium transition-all active:scale-95">Add</button>
                          <button onClick={() => setNewTag(null)} className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700 transition-all active:scale-95">Cancel</button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => { setNewTag({ name: '', color: '#7C3AED' }); setEditingTagId(null); setDeletingTagId(null) }}
                      className="mt-1 w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium text-accent-600 dark:text-accent-400 border border-dashed border-accent-200 dark:border-accent-800 hover:border-accent-400 hover:bg-accent-50 dark:hover:bg-accent-950/20 transition-all active:scale-95"
                    >
                      <span className="text-base leading-none">+</span> New Label
                    </button>
                  )}
                </div>
              </div>
            </Card>

            {/* Notifications */}
            <Card>
              <CardHeader icon={Bell} title="Notifications" />
              <div className="px-5 pt-3 pb-5 space-y-4">
                <div>
                  <label className="text-xs font-medium text-gray-500 dark:text-gray-400 block mb-1.5">ntfy.sh Topic</label>
                  <input
                    value={ntfyTopic}
                    onChange={e => setNtfyTopic(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && saveNtfy()}
                    placeholder="your-private-topic"
                    className="w-full text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl px-4 py-3 text-gray-900 dark:text-white outline-none focus:border-accent-400 transition-colors placeholder-gray-300 dark:placeholder-gray-600"
                  />
                </div>

                <div>
                  <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Push Notifications</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 mb-3">Deadline and recurring reminders on your phone, even when TrackU is closed</p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={saveNtfy}
                      className="flex-1 text-sm font-medium py-2.5 rounded-xl bg-accent-600 hover:bg-accent-700 text-white transition-all active:scale-95"
                    >
                      {ntfySaved ? '✓ Saved' : 'Save'}
                    </button>
                    {ntfyTopic.trim() && (
                      <button
                        onClick={testNotification}
                        disabled={testing}
                        className="flex-1 text-sm font-medium py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all active:scale-95 disabled:opacity-50"
                      >
                        {testing ? 'Sending…' : 'Test'}
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs text-gray-500 dark:text-gray-400 pt-1 border-t border-gray-100 dark:border-gray-800">
                  Install the <a href="https://ntfy.sh" target="_blank" rel="noopener noreferrer" className="text-accent-500 hover:underline">ntfy app</a> and subscribe to your topic. Treat it like a password. Reminders follow this device's time zone.
                </p>
              </div>
            </Card>
          </div>

          {/* Statuses: the Board's columns */}
          <Card>
            <CardHeader icon={Columns3} title="Statuses" />
            <div className="px-5 pt-3 pb-5">
              <StatusSettings uid={session.user.id} taskCount={id => statusCounts[id] || 0} />
            </div>
          </Card>

          {/* ── Row 3: Account + Danger Zone ── */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">

            <Card>
              <CardHeader icon={User} title="Account" />
              <div className="px-5 pt-3 pb-5">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-indigo-400 to-accent-500 flex items-center justify-center text-sm font-bold text-white shrink-0">
                    {session.user.email?.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">Email Address</p>
                    <p className="text-sm font-medium text-gray-800 dark:text-gray-200 truncate">{session.user.email}</p>
                  </div>
                </div>
                {/* Password: Google-only accounts can add one, so email + password signs in too. */}
                <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800">
                  <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Password</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 mb-3">
                    Change the password for signing in with your email. Google sign-in keeps working too.
                  </p>
                  <PasswordForm email={session.user.email} requireCurrent submitLabel="Save new password" />
                </div>
                <button
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="mt-4 w-full flex items-center justify-center gap-2 text-sm font-medium py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all active:scale-95 disabled:opacity-50"
                >
                  <LogOut size={14} strokeWidth={2} />
                  {signingOut ? 'Signing out…' : 'Sign out'}
                </button>
              </div>
            </Card>

            <Card className="border-red-200 dark:border-red-900/40">
              <CardHeader icon={AlertTriangle} title="Danger Zone" color="text-red-500" />
              <div className="px-5 pt-3 pb-5 space-y-3">
                <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                  Permanently delete your account and all workspace data. This cannot be undone.
                </p>
                <button
                  onClick={async () => {
                    if (await dialog.confirm({ title: 'Delete your account?', message: 'Your account and all tasks, notes and settings are permanently deleted. This can’t be undone.', confirmLabel: 'Delete account', danger: true })) {
                      supabase.rpc('delete_user').then(({ error }) => {
                        if (error) { toast("Couldn't delete your account — nothing was removed. Try again.", { tone: 'error' }); return }
                        clearAppStorage()
                        supabase.auth.signOut()
                      })
                    }
                  }}
                  className="w-full text-sm font-medium py-2.5 rounded-xl border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-all active:scale-95"
                >
                  Delete Account
                </button>
              </div>
            </Card>

          </div>
        </div>
      </div>
    </div>
  )
}
