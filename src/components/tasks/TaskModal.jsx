// Task window: the sheet (phone) / dialog (desktop) for editing one task.
// Opened from the Board and other pages via LazyTaskModal. Every field saves
// on change through persist() (queued, one at a time). DB triggers sync
// status/status_id, set completed_at and log task_activity. Mirrors iOS (../TrackU-iOS).
import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import clsx from 'clsx'
import { supabase, recoverSession, touchTask, withSessionRetry } from '../../lib/supabase'
import { useToast } from '../ui/toastContext'
import { useSheet } from '../../hooks/useSheet'
import { defaultRecurrenceConfig } from '../../lib/recurrence'
import {
  DndContext, PointerSensor, TouchSensor,
  useSensor, useSensors, closestCenter,
} from '@dnd-kit/core'
import {
  SortableContext, useSortable,
  verticalListSortingStrategy, arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useStatuses } from '../../hooks/useStatuses'
import { statusIdOf, legacyOf } from '../../lib/statuses'
import { StatusIcon, PriorityIcon, PickerMenu } from '../board/StatusMenu'
import { statusItems, priorityItems } from '../board/statusItems'
import { MoreHorizontal, X, Pencil, Trash2 } from 'lucide-react'
import TaskActivity from './TaskActivity'
import RoutineHistory from './RoutineHistory'
import { useIsDesktop } from '../../hooks/useMediaQuery'
// Rich-text description loads with the editor (shared chunk with Notes).
const DescriptionEditor = lazy(() => import('./DescriptionEditor'))

const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low']
const PRIORITY_CONFIG = {
  none:   { label: 'None',   cls: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600' },
  urgent: { label: 'Urgent', cls: 'bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400 border-red-200 dark:border-red-800' },
  high:   { label: 'High',   cls: 'bg-orange-50 text-orange-600 dark:bg-orange-900/20 dark:text-orange-400 border-orange-200 dark:border-orange-800' },
  medium: { label: 'Medium',   cls: 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400 border-blue-200 dark:border-blue-800' },
  low:    { label: 'Low',      cls: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400 border-gray-200 dark:border-gray-600' },
}
const COLORS = ['#7C3AED','#059669','#2563EB','#D97706','#DC2626','#DB2777','#0891B2','#65A30D','#9CA3AF']
const RECURRENCE_TYPES = ['daily', 'weekly', 'monthly', 'yearly']
const WEEKDAYS = [
  { id: 0, label: 'Su' }, { id: 1, label: 'Mo' }, { id: 2, label: 'Tu' },
  { id: 3, label: 'We' }, { id: 4, label: 'Th' }, { id: 5, label: 'Fr' }, { id: 6, label: 'Sa' },
]
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

// ISO timestamp -> "YYYY-MM-DDTHH:MM" in local time, for <input type="datetime-local">.
function toLocalInput(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// Edit window for one task.
// Props: task (normalized row with task_tags), allTags, onClose,
// onTaskUpdate(row) after each save, onArchive(taskId) after delete.
export default function TaskModal({ task, allTags, onClose, onTaskUpdate, onArchive }) {
  const { statuses } = useStatuses(task.user_id)
  const toast = useToast()
  const [form, setForm] = useState({
    title:                      task.title || '',
    status:                     task.status || 'not_started',
    status_id:                  task.status_id || null,
    priority:                   task.priority || 'medium',
    deadline:                   toLocalInput(task.deadline),
    color:                      task.color || '',
    notes:                      task.notes || '',
    is_recurring:               task.is_recurring || false,
    recurrence_type:            task.recurrence_type || 'weekly',
    recurrence_config:          task.recurrence_config || {},
    recurring_reminder_minutes: task.recurring_reminder_minutes ?? null,
  })
  const [subtasks, setSubtasks]             = useState([])
  const [newSubtask, setNewSubtask]         = useState('')
  const [editingSubtaskId, setEditingSubtaskId] = useState(null)
  const [editSubtaskTitle, setEditSubtaskTitle] = useState('')
const [selectedTagIds, setSelectedTagIds] = useState(
  new Set((task.task_tags || []).map(tt => tt.tags?.id).filter(Boolean))
)
  const [saving, setSaving]                 = useState(false)
  const [archiving, setArchiving]           = useState(false)
  const [showStatusMenu, setShowStatusMenu] = useState(false)
  const [showMore, setShowMore] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [chip, setChip] = useState(null)   // phone chip picker { kind, at }
  const overlayRef = useRef({})
  useEffect(() => { overlayRef.current = { more: showMore, chip } })
  const isDesktop = useIsDesktop()
  const detailsRef = useRef(null)
  const openChip = (kind, e) => { const r = e.currentTarget.getBoundingClientRect(); setChip({ kind, at: { x: r.left, y: r.bottom + 4 } }) }
  const [showTagPicker, setShowTagPicker]   = useState(false)
  const titleRef   = useRef(null)
  const scrollRef  = useRef(null)
  const panelRef   = useRef(null)
  const onCloseRef    = useRef(onClose)
  const backdropRef   = useRef(null)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  // Blur the focused field first: title/description save on blur, and closing by
  // Esc / swipe / ✕ on iPhone otherwise unmounts without a blur → edit lost.
  function flushFocusedField() {
    const el = document.activeElement
    if (el && panelRef.current?.contains(el) && typeof el.blur === 'function') el.blur()
  }

  const { close: closeWithAnimation } = useSheet({
    panelRef, backdropRef, scrollRef,
    onClose: () => onCloseRef.current(),
    beforeClose: flushFocusedField,
  })

  useEffect(() => {
    fetchSubtasks()
    const onKey = e => {
      if (e.key !== 'Escape' || e.defaultPrevented) return   // a field already handled its own Esc
      if (overlayRef.current.more) { setShowMore(false); return }       // close the ··· menu first
      if (overlayRef.current.chip || document.querySelector('[role=menu]')) return   // a picker handles its own Esc
      // First Esc leaves the field you're typing in; the next one closes the sheet.
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select, [contenteditable="true"]')) {
        e.target.blur()
        return
      }
      closeWithAnimation()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Lock body scroll while modal is open.
  // This is the correct iOS fix — without it, Safari scrolls the page behind the
  // modal when the keyboard opens or when any element inside receives focus,
  // which makes the fixed overlay visually jitter.
  useEffect(() => {
    const scrollY = window.scrollY
    document.body.style.overflow  = 'hidden'
    document.body.style.position  = 'fixed'
    document.body.style.top       = `-${scrollY}px`
    document.body.style.width     = '100%'
    return () => {
      document.body.style.overflow  = ''
      document.body.style.position  = ''
      document.body.style.top       = ''
      document.body.style.width     = ''
      window.scrollTo(0, scrollY)
    }
  }, [])

  // Spring open/close + drag-down-to-dismiss (see useSheet).

  useEffect(() => {
    const el = titleRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [form.title])

  useEffect(() => {
    const handler = e => {
      if (!e.target.closest('[data-status-menu]')) setShowStatusMenu(false)
      if (!e.target.closest('[data-more-menu]')) setShowMore(false)
      if (!e.target.closest('[data-tag-picker]')) setShowTagPicker(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  async function fetchSubtasks() {
    const { data } = await supabase.from('subtasks').select('*').eq('task_id', task.id).order('position')
    setSubtasks(data || [])
  }

  // Newest full task row we know of (prop, or a save's result) — used when the
  // modal reports tag changes so other fields are never rolled back to stale values.
  const latestTask = useRef(task)
  useEffect(() => { latestTask.current = task }, [task])

  // Latest known timer/status state. The `task` prop only refreshes after a save
  // returns, so two quick status changes would otherwise read stale values
  // (e.g. leave a timer running on a Done task).
  const live = useRef({
    status: task.status,
    timer_started_at: task.timer_started_at,
    time_spent_seconds: task.time_spent_seconds || 0,
  })
  // Saves run one after another so a slow first save can't land after a later one.
  const saveChain = useRef(Promise.resolve())

  // Resolves to true when the save landed. A failure (or even a thrown error)
  // never blocks the saves queued after it.
  function persist(updates) {
    // Editing the schedule starts it fresh — the old "completed occurrence"
    // belongs to the old schedule.
    if ('recurrence_type' in updates || 'recurrence_config' in updates) updates = { ...updates, last_due_at: null }
    const run = saveChain.current.catch(() => {}).then(() => doPersist(updates))
    saveChain.current = run.catch(() => {})
    return run.catch(err => { console.error('persist threw:', err); return false })
  }

  // One task update (retried once after a session refresh); reports the new row upward.
  async function doPersist(updates) {
    setSaving(true)
    const sel = '*, task_tags(tags(id, name, color)), subtasks(id, is_done)'
    let { data, error } = await supabase
      .from('tasks').update(updates).eq('id', task.id).select(sel).single()
    if (error) {
      // Likely an expired token after the PWA resumed — refresh and retry once.
      await recoverSession()
      ;({ data, error } = await supabase
        .from('tasks').update(updates).eq('id', task.id).select(sel).single())
    }
    setSaving(false)
    if (error) {
      console.error('persist failed:', error.message, updates)
      toast("Couldn't save that change — check your connection", { tone: 'error' })
      return false
    }
    if (data) {
      // This row's task_tags may predate a tag toggle that's still saving; the
      // chips are authoritative while the modal is open.
      data = { ...data, task_tags: tagsPayload(selectedRef.current) }
      latestTask.current = data
      live.current = {
        status: data.status,
        timer_started_at: data.timer_started_at,
        time_spent_seconds: data.time_spent_seconds || 0,
      }
      onTaskUpdate(data)
    }
    return true
  }

  // Follow changes made elsewhere (another device stopping the timer, the board
  // moving the card) so the next status change here starts from the truth.
  useEffect(() => {
    live.current = {
      status: task.status,
      timer_started_at: task.timer_started_at,
      time_spent_seconds: task.time_spent_seconds || 0,
    }
  }, [task.status, task.timer_started_at, task.time_spent_seconds])

  // Pick a status row (v2): writes status_id + the matching legacy status text.
  function pickStatus(st) {
    const extra = st.virtual ? {} : { status_id: st.id }
    setForm(prev => ({ ...prev, ...extra }))
    handleFieldChange('status', legacyOf(st), extra)
  }

  // Saves one field. Status changes also run the timer rules: entering
  // in_progress starts the timer; leaving it banks the seconds and logs a
  // time_logs row (only after the task update lands). Turning recurring on
  // fills in a default type and a reminder time of "now".
  function handleFieldChange(field, value, extra = {}) {
    setForm(prev => ({ ...prev, [field]: value }))
    if (field === 'status') {
      const cur = live.current
      if (cur.status === value) {
        // Same kind of status (e.g. In progress → In review): only the status changes.
        if (extra.status_id && extra.status_id !== cur.status_id) { live.current = { ...cur, ...extra }; persist(extra) }
        return
      }
      // If the save fails, put `live` back so we never log time for a timer
      // the database never had.
      const restore = ok => { if (!ok) { live.current = cur; setForm(p => ({ ...p, status: cur.status })) } return ok }
      const wasInProgress = cur.status === 'in_progress'
      const nowInProgress = value === 'in_progress'
      const now = new Date()
      if (!wasInProgress && nowInProgress) {
        live.current = { ...cur, ...extra, status: value, timer_started_at: now.toISOString() }
        persist({ ...extra, status: value, timer_started_at: live.current.timer_started_at }).then(restore)
      } else if (wasInProgress && !nowInProgress && cur.timer_started_at) {
        const secs = Math.max(0, Math.floor((now - new Date(cur.timer_started_at)) / 1000))
        const startedAt = cur.timer_started_at
        live.current = { ...extra, status: value, timer_started_at: null, time_spent_seconds: cur.time_spent_seconds + secs }
        persist({ ...extra, status: value, timer_started_at: null, time_spent_seconds: live.current.time_spent_seconds })
          .then(restore)
          .then(ok => ok && withSessionRetry(() => supabase.from('time_logs').insert({
            task_id: task.id, user_id: task.user_id,
            started_at: startedAt, ended_at: now.toISOString(), duration_seconds: secs,
          })))
          .then(res => { if (res?.error) console.error('time log failed:', res.error.message) })
      } else {
        live.current = { ...cur, ...extra, status: value }
        persist({ ...extra, status: value }).then(restore)
      }
      return
    }
    if (field === 'is_recurring') {
      if (value) {
        const updates = { is_recurring: true }
        if (!task.recurrence_type) {
          updates.recurrence_type = 'daily'
          updates.recurrence_config = {}
        }
        // Auto-set the reminder to the current time so the task starts notifying
        // right away; the user can still change it via the time picker.
        if (task.recurring_reminder_minutes == null) {
          const now = new Date()
          updates.recurring_reminder_minutes = now.getHours() * 60 + now.getMinutes()
        }
        setForm(prev => ({
          ...prev,
          is_recurring: true,
          recurrence_type: task.recurrence_type || updates.recurrence_type || prev.recurrence_type,
          recurring_reminder_minutes:
            task.recurring_reminder_minutes ?? updates.recurring_reminder_minutes ?? prev.recurring_reminder_minutes,
        }))
        persist(updates)
      } else {
        // Clear reminder time when turning recurring off
        setForm(prev => ({ ...prev, is_recurring: false, recurring_reminder_minutes: null }))
        persist({ is_recurring: false, recurring_reminder_minutes: null })
      }
      return
    }
    persist({ [field]: value ?? null })
  }

  function handleTitleBlur() {
    const trimmed = form.title.trim()
    if (!trimmed) { setForm(p => ({ ...p, title: task.title })); return }
    if (trimmed !== task.title) persist({ title: trimmed })
  }

  function handleDeadlineChange(val) {
    setForm(p => ({ ...p, deadline: val }))
    // A new deadline is a fresh start for both alerts (due-soon and overdue).
    persist({ deadline: val ? new Date(val).toISOString() : null, deadline_notified: false, deadline_overdue_notified: false })
  }

  // Converts integer minutes-since-midnight to "HH:MM" for the time input
  function minutesToTimeStr(mins) {
    if (mins == null) return ''
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
  }

  function handleReminderTimeChange(timeStr) {
    if (!timeStr) {
      setForm(p => ({ ...p, recurring_reminder_minutes: null }))
      persist({ recurring_reminder_minutes: null })
      return
    }
    const [h, m] = timeStr.split(':').map(Number)
    const mins = h * 60 + m
    setForm(p => ({ ...p, recurring_reminder_minutes: mins }))
    persist({ recurring_reminder_minutes: mins })
  }

  // Tag chips are the source of truth while the modal is open. Toggles apply
  // instantly, writes run one after another (so add→remove can't land out of
  // order), and a failed write rolls back only that one tag.
  const selectedRef = useRef(selectedTagIds)
  const tagChain = useRef(Promise.resolve())
  const tagsPayload = ids => allTags.filter(t => ids.has(t.id)).map(t => ({ tags: t }))

  function applyTags(next) {
    selectedRef.current = next
    setSelectedTagIds(next)
    onTaskUpdate({ ...latestTask.current, task_tags: tagsPayload(next) })
  }

  function toggleTag(tagId) {
    const removing = selectedRef.current.has(tagId)
    const next = new Set(selectedRef.current)
    removing ? next.delete(tagId) : next.add(tagId)
    applyTags(next)
    tagChain.current = tagChain.current.catch(() => {}).then(async () => {
      const { error } = await withSessionRetry(() => removing
        ? supabase.from('task_tags').delete().eq('task_id', task.id).eq('tag_id', tagId)
        : supabase.from('task_tags').insert({ task_id: task.id, tag_id: tagId }))
      if (error && !/duplicate/i.test(error.message)) {
        const undo = new Set(selectedRef.current)
        removing ? undo.add(tagId) : undo.delete(tagId)
        applyTags(undo)
        toast("Couldn't update tags — check your connection", { tone: 'error' })
        return
      }
      touchTask(task.id)
    })
  }

  async function addSubtask() {
    const title = newSubtask.trim()
    if (!title) return
    const { data } = await supabase
      .from('subtasks')
      // max + 1, not length: after a delete, length can collide with an existing position
      .insert({ task_id: task.id, user_id: task.user_id, title, position: subtasks.reduce((m, s) => Math.max(m, s.position ?? 0), -1) + 1 })
      .select().single()
    if (data) { setSubtasks(p => [...p, data]); setNewSubtask(''); touchTask(task.id) }
  }

  async function toggleSubtask(sub) {
    const is_done = !sub.is_done
    await supabase.from('subtasks').update({ is_done }).eq('id', sub.id)
    setSubtasks(p => p.map(s => s.id === sub.id ? { ...s, is_done } : s))
    touchTask(task.id)
  }

  async function deleteSubtask(id) {
    await supabase.from('subtasks').delete().eq('id', id)
    setSubtasks(p => p.filter(s => s.id !== id))
    touchTask(task.id)
  }

  function startEditSubtask(sub) {
    setEditingSubtaskId(sub.id)
    setEditSubtaskTitle(sub.title)
  }

  // Reorder subtasks; positions are rewritten as 0..n-1 for every row.
  async function handleSubtaskDragEnd(event) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIdx = subtasks.findIndex(s => s.id === active.id)
    const newIdx = subtasks.findIndex(s => s.id === over.id)
    const reordered = arrayMove(subtasks, oldIdx, newIdx)
    setSubtasks(reordered)
    await Promise.all(
      reordered.map((s, i) => supabase.from('subtasks').update({ position: i }).eq('id', s.id))
    )
  }

  async function commitEditSubtask(id) {
    const title = editSubtaskTitle.trim()
    setEditingSubtaskId(null)
    if (!title) return
    await supabase.from('subtasks').update({ title }).eq('id', id)
    setSubtasks(p => p.map(s => s.id === id ? { ...s, title } : s))
  }

  const subSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor,   { activationConstraint: { delay: 150, tolerance: 5 } }),
  )

  const statusOptions   = statusItems(statuses)
  const selectedStatus  = statuses.find(s => s.id === statusIdOf({ status: form.status, status_id: form.status_id }, statuses)) || statuses[0]
  const doneSubs        = subtasks.filter(s => s.is_done).length
  const unselectedTags  = allTags.filter(t => !selectedTagIds.has(t.id))

  // Properties (desktop side column; phone "More details").
  const propsPanel = (
    <>
      {/* Status */}
      <div>
        <Label>Status</Label>
        <div className="relative" data-status-menu>
          <button
            onClick={() => setShowStatusMenu(p => !p)}
            className="w-full flex items-center gap-2.5 text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-gray-900 dark:text-white hover:border-gray-300 dark:hover:border-gray-600 transition-colors"
          >
            <StatusIcon status={selectedStatus} />
            <span className="flex-1 text-left">{selectedStatus?.name}</span>
            <span className="text-gray-500 text-xs">▾</span>
          </button>
          {showStatusMenu && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg z-20 overflow-hidden animate-fade-up">
              {statusOptions.map(({ status: s }) => (
                <button key={s.id}
                  onClick={() => { pickStatus(s); setShowStatusMenu(false) }}
                  className={clsx(
                    'flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-left transition-colors',
                    selectedStatus?.id === s.id
                      ? 'bg-accent-50 dark:bg-accent-900/20 text-accent-700 dark:text-accent-300'
                      : 'hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300',
                  )}
                >
                  <StatusIcon status={s} />
                  {s.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* Priority */}
      <div>
        <Label>Priority</Label>
        <div className="flex gap-2 flex-wrap">
          {PRIORITIES.map(p => (
            <button key={p}
              onClick={() => handleFieldChange('priority', p)}
              className={clsx(
                'text-xs px-3 py-1.5 rounded-lg font-medium transition-all border active:scale-95',
                form.priority === p
                  ? PRIORITY_CONFIG[p].cls
                  : 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600',
              )}
             ><span className="inline-flex items-center gap-1.5"><PriorityIcon priority={p} />{PRIORITY_CONFIG[p].label}</span></button>
          ))}
        </div>
      </div>
      {/* Recurring */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <Label>Recurring</Label>
          <button
            onClick={() => handleFieldChange('is_recurring', !form.is_recurring)}
            className={clsx(
              'relative w-9 h-5 rounded-full transition-colors duration-200 shrink-0',
              form.is_recurring ? 'bg-accent-600' : 'bg-gray-200 dark:bg-gray-700',
            )}
          >
            <span className={clsx(
              'absolute left-0 top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200',
              form.is_recurring ? 'translate-x-4' : 'translate-x-0.5',
            )} />
          </button>
        </div>
        {form.is_recurring && (
          <div className="space-y-3 animate-fade-up">
            <div className="flex gap-2 flex-wrap">
              {RECURRENCE_TYPES.map(type => (
                <button key={type}
                  onClick={() => {
                    const cfg = defaultRecurrenceConfig(type)
                    setForm(p => ({ ...p, recurrence_type: type, recurrence_config: cfg }))
                    persist({ recurrence_type: type, recurrence_config: cfg })
                  }}
                  className={clsx(
                    'text-xs px-3 py-1.5 rounded-lg font-medium capitalize transition-all active:scale-95',
                    form.recurrence_type === type
                      ? 'bg-accent-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700',
                  )}
                >{type}</button>
              ))}
            </div>
            {form.recurrence_type === 'weekly' && (
              <div className="flex gap-1.5 flex-wrap">
                {WEEKDAYS.map(d => {
                  const sel = (form.recurrence_config.days || []).includes(d.id)
                  return (
                    <button key={d.id}
                      onClick={() => {
                        const days = form.recurrence_config.days || []
                        const next = sel ? days.filter(x => x !== d.id) : [...days, d.id]
                        const cfg = { ...form.recurrence_config, days: next }
                        setForm(p => ({ ...p, recurrence_config: cfg }))
                        persist({ recurrence_config: cfg })
                      }}
                      className={clsx(
                        'w-8 h-8 rounded-full text-xs font-medium transition-all active:scale-90',
                        sel ? 'bg-accent-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700',
                      )}
                    >{d.label}</button>
                  )
                })}
              </div>
            )}
            {form.recurrence_type === 'monthly' && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500 dark:text-gray-400">On day</span>
                <input
                  type="number" min={1} max={31}
                  value={form.recurrence_config.day ?? ''}
                  onChange={e => setForm(p => ({ ...p, recurrence_config: { ...p.recurrence_config, day: parseInt(e.target.value) || null } }))}
                  onBlur={e => persist({ recurrence_config: { ...form.recurrence_config, day: parseInt(e.target.value) || null } })}
                  placeholder="1–31"
                  className="w-16 text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2 py-1.5 text-gray-900 dark:text-white outline-none focus:border-accent-400 text-center"
                />
                <span className="text-xs text-gray-500">of every month</span>
              </div>
            )}
            {form.recurrence_type === 'yearly' && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {MONTHS.map((m, i) => {
                    const sel = form.recurrence_config.month === i + 1
                    return (
                      <button key={m}
                        onClick={() => {
                          const cfg = { ...form.recurrence_config, month: i + 1 }
                          setForm(p => ({ ...p, recurrence_config: cfg }))
                          persist({ recurrence_config: cfg })
                        }}
                        className={clsx(
                          'text-xs px-2 py-1 rounded-lg font-medium transition-all active:scale-95',
                          sel ? 'bg-accent-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400',
                        )}
                      >{m}</button>
                    )
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-gray-500 dark:text-gray-400">On day</span>
                  <input
                    type="number" min={1} max={31}
                    value={form.recurrence_config.day ?? ''}
                    onChange={e => setForm(p => ({ ...p, recurrence_config: { ...p.recurrence_config, day: parseInt(e.target.value) || null } }))}
                    onBlur={e => persist({ recurrence_config: { ...form.recurrence_config, day: parseInt(e.target.value) || null } })}
                    placeholder="1–31"
                    className="w-16 text-base md:text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2 py-1.5 text-gray-900 dark:text-white outline-none focus:border-accent-400 text-center"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      {/* Deadline / Reminder Time */}
      <div>
        {form.is_recurring ? (
          <>
            <div className="flex items-center justify-between">
              <Label>Reminder time</Label>
              {form.recurring_reminder_minutes != null && <button onClick={() => handleReminderTimeChange('')} className="text-[12px] text-gray-500 hover:text-red-500 mb-1.5">Clear</button>}
            </div>
            <div className="flex items-stretch gap-2">
              <input
                type="time"
                value={minutesToTimeStr(form.recurring_reminder_minutes)}
                onChange={e => handleReminderTimeChange(e.target.value)}
                className={clsx(
                  'flex-1 min-w-0 w-full text-base md:text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 outline-none focus:border-accent-400 transition-colors',
                  form.recurring_reminder_minutes != null ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400',
                )}
              />
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">Notified at this time on each recurrence day.</p>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <Label>Deadline</Label>
              {form.deadline && <button onClick={() => handleDeadlineChange('')} className="text-[12px] text-gray-500 hover:text-red-500 mb-1.5">Clear</button>}
            </div>
            <div className="flex items-stretch gap-2">
              <input
                type="datetime-local"
                value={form.deadline}
                onChange={e => handleDeadlineChange(e.target.value)}
                className={clsx(
                  'flex-1 min-w-0 w-full text-base md:text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 outline-none focus:border-accent-400 transition-colors',
                  form.deadline ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400',
                )}
              />
            </div>
          </>
        )}
      </div>
      {/* Tags */}
      <div>
        <Label>Tags</Label>
        <div className="flex flex-wrap items-center gap-2">
          {allTags.filter(t => selectedTagIds.has(t.id)).map(tag => (
            <span key={tag.id}
              className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-200"
            >
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
              {tag.name}
              <button
                onClick={() => toggleTag(tag.id)}
                className="hover:opacity-60 transition-opacity leading-none ml-0.5"
              >×</button>
            </span>
          ))}

          <div className="relative" data-tag-picker>
            <button
              onClick={() => setShowTagPicker(p => !p)}
              className="text-xs px-2.5 py-1 rounded-full border border-dashed border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:border-accent-400 dark:hover:border-accent-500 hover:text-accent-500 transition-colors"
            >+ Add Tag</button>

            {showTagPicker && (
              <div className="absolute top-full left-0 mt-1.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg z-20 p-2 min-w-[150px] animate-fade-up">
                {unselectedTags.length === 0 ? (
                  <p className="text-xs text-gray-500 px-2 py-1.5">All tags added</p>
                ) : unselectedTags.map(tag => (
                  <button key={tag.id}
                    onClick={() => { toggleTag(tag.id); setShowTagPicker(false) }}
                    className="flex items-center gap-2 w-full text-left text-xs px-2 py-1.5 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
                    <span className="text-gray-700 dark:text-gray-300">{tag.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      {/* Color */}
      <div>
        <Label>Color</Label>
        <div className="flex items-center gap-2.5 flex-wrap">
          {COLORS.map(c => (
            <button key={c}
              onClick={() => handleFieldChange('color', form.color === c ? null : c)}
              className="w-7 h-7 rounded-full transition-transform hover:scale-110 active:scale-95 shrink-0"
              style={{
                backgroundColor: c,
                outline: form.color === c ? `3px solid ${c}` : 'none',
                outlineOffset: 2,
              }}
            />
          ))}
        </div>
      </div>
    </>
  )

  // "Delete" is a soft delete: sets archived = true (Undo flips it back;
  // the board picks that up via realtime).
  const archiveTask = async () => {
    if (archiving) return
                    setArchiving(true)
                    flushFocusedField()
                    // Stop a running timer so its time isn't lost with the task.
                    const cur = live.current
                    const now = new Date()
                    const updates = { archived: true }
                    let secs = 0
                    if (cur.timer_started_at) {
                      secs = Math.max(0, Math.floor((now - new Date(cur.timer_started_at)) / 1000))
                      updates.timer_started_at = null
                      updates.time_spent_seconds = cur.time_spent_seconds + secs
                    }
                    const { error } = await withSessionRetry(() => supabase.from('tasks').update(updates).eq('id', task.id))
                    if (error) {
                      setArchiving(false)
                      toast("Couldn't delete the task — check your connection", { tone: 'error' })
                      return
                    }
                    if (secs) {
                      withSessionRetry(() => supabase.from('time_logs').insert({
                        task_id: task.id, user_id: task.user_id,
                        started_at: cur.timer_started_at, ended_at: now.toISOString(), duration_seconds: secs,
                      }))
                    }
                    onArchive(task.id)
                    toast('Task deleted', {
                      action: {
                        label: 'Undo',
                        onClick: () => withSessionRetry(() => supabase.from('tasks').update({ archived: false }).eq('id', task.id)),
                      },
                    })
                  }

  return (
    <>
      <div ref={backdropRef} className="fixed inset-0 bg-black/25 dark:bg-black/55 backdrop-blur-[6px] z-[55]" style={{ opacity: 0 }} onClick={() => closeWithAnimation()} />

      <div className="fixed inset-0 z-[56] flex flex-col justify-end md:items-center md:justify-center pointer-events-none">
        <div
          ref={panelRef}
          className={clsx(
            'pointer-events-auto bg-white dark:bg-gray-900 shadow-2xl w-full flex flex-col overflow-hidden',
            'rounded-t-2xl max-h-[92svh]',
            'md:rounded-2xl md:w-[1040px] md:h-[82vh] md:max-h-[760px]',
            'will-change-transform',
          )}
        >
          {/* Mobile drag handle */}
          <div className="md:hidden flex justify-center pt-3 pb-2 shrink-0">
            <div className="w-10 h-1 rounded-full bg-gray-300 dark:bg-gray-600" />
          </div>

          {/* Top bar: status crumb · saving · ··· menu · close */}
          <div className="flex items-center gap-2 h-11 pl-5 md:pl-7 pr-3 border-b border-gray-100 dark:border-white/[0.06] shrink-0 text-meta text-gray-500">
            <button onClick={e => openChip('status', e)} aria-label={'Status: ' + (selectedStatus?.name || '') + '. Change status'}
              className="hidden md:inline-flex items-center gap-2 h-8 -ml-2 px-2 rounded-lg hover:bg-gray-100 dark:hover:bg-white/10">
              <StatusIcon status={selectedStatus} /><span className="font-medium text-gray-700 dark:text-gray-200 truncate">{selectedStatus?.name}</span>
            </button>
            <span className="flex-1" />
            {saving && <span className="text-xs text-gray-500 animate-fade-in">Saving…</span>}
            <div className="relative" data-more-menu>
              <button onClick={() => setShowMore(v => !v)} aria-label="More actions" aria-expanded={showMore}
                className="w-9 h-9 md:w-8 md:h-8 grid place-items-center rounded-lg hover:bg-gray-100 dark:hover:bg-white/10"><MoreHorizontal size={16} /></button>
              {showMore && (
                <div role="menu" className="absolute right-0 top-full mt-1 w-48 py-1 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 shadow-xl z-30">
                  <button onClick={async () => { setShowMore(false); try { await navigator.clipboard.writeText(location.origin + '/?task=' + task.id); toast('Link copied') } catch { toast("Couldn't copy the link", { tone: 'error' }) } }} role="menuitem" className="w-full text-left px-3 py-2 text-body hover:bg-gray-50 dark:hover:bg-white/5">Copy link</button>
                  <button onClick={() => { setShowMore(false); archiveTask() }} disabled={archiving} role="menuitem" className="w-full text-left px-3 py-2 text-body text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40">{archiving ? 'Deleting…' : 'Delete task'}</button>
                </div>
              )}
            </div>
            <button onClick={() => closeWithAnimation()} aria-label="Close"
              className="w-9 h-9 md:w-8 md:h-8 grid place-items-center rounded-lg hover:bg-gray-100 dark:hover:bg-white/10"><X size={16} /></button>
          </div>

          {/* Body: writing on the left, properties on the right (phone: one column) */}
          <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-scroll overscroll-contain md:overflow-hidden md:grid md:grid-cols-[1fr_288px] md:grid-rows-[minmax(0,1fr)]" style={{ WebkitOverflowScrolling: 'touch' }}>

            <div className="px-5 md:px-7 pt-5 pb-8 md:overflow-y-auto md:min-h-0 space-y-6">
              <textarea
              ref={titleRef}
              value={form.title}
              onChange={e => setForm(p => ({ ...p, title: e.target.value }))}
              onBlur={handleTitleBlur}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur() } }}
              rows={1}
              className="flex-1 text-[22px] md:text-2xl font-semibold tracking-tight text-gray-900 dark:text-white bg-transparent outline-none pb-0.5 transition-colors resize-none overflow-hidden leading-snug w-full"
              placeholder="Task title"
              />

              {/* Phone: key properties as chips */}
              <div className="md:hidden flex gap-2 overflow-x-auto -mx-5 px-5 pb-1" style={{ scrollbarWidth: 'none' }}>
                <button onClick={e => openChip('status', e)} className="shrink-0 h-9 px-3 inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-white/10 text-body"><StatusIcon status={selectedStatus} />{selectedStatus?.name}</button>
                <button onClick={e => openChip('priority', e)} className="shrink-0 h-9 px-3 inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-white/10 text-body"><PriorityIcon priority={form.priority} />{PRIORITY_CONFIG[form.priority]?.label || 'Priority'}</button>
                <button onClick={() => { setShowDetails(true); setTimeout(() => detailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }} className="shrink-0 h-9 px-3 inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-white/10 text-body text-gray-600 dark:text-gray-300">{form.deadline ? new Date(form.deadline).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'Due date'}</button>
                <button onClick={() => setShowDetails(v => !v)} className="shrink-0 h-9 px-3 inline-flex items-center rounded-lg border border-gray-200 dark:border-white/10 text-body text-gray-600 dark:text-gray-300">{showDetails ? 'Hide details' : 'More details'}</button>
              </div>

              {/* Notes */}
              <div>
                <Label>Description</Label>
                <Suspense fallback={<div className="h-[114px] rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700" />}>
                  <DescriptionEditor value={form.notes} onSave={html => { setForm(p => ({ ...p, notes: html || '' })); persist({ notes: html }) }} />
                </Suspense>
              </div>
              {/* Subtasks */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label>
                    Subtasks{subtasks.length > 0 ? ` (${doneSubs}/${subtasks.length})` : ''}
                  </Label>
                  {subtasks.length > 0 && (
                    <div className="w-20 h-1.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-accent-500 rounded-full transition-all duration-300"
                        style={{ width: `${(doneSubs / subtasks.length) * 100}%` }}
                      />
                    </div>
                  )}
                </div>
                <DndContext sensors={subSensors} collisionDetection={closestCenter} onDragEnd={handleSubtaskDragEnd}>
                  <SortableContext items={subtasks.map(s => s.id)} strategy={verticalListSortingStrategy}>
                    <div className="space-y-2">
                      {subtasks.map(sub => (
                        <SortableSubtaskRow
                          key={sub.id}
                          sub={sub}
                          isEditing={editingSubtaskId === sub.id}
                          editTitle={editSubtaskTitle}
                          onEditTitleChange={setEditSubtaskTitle}
                          onToggle={() => toggleSubtask(sub)}
                          onStartEdit={() => startEditSubtask(sub)}
                          onCommitEdit={() => commitEditSubtask(sub.id)}
                          onCancelEdit={() => setEditingSubtaskId(null)}
                          onDelete={() => deleteSubtask(sub.id)}
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>

                  <div className="flex items-center gap-2 mt-1">
                    <div className="w-4 h-4 rounded border-2 border-dashed border-gray-200 dark:border-gray-700 shrink-0" />
                    <input
                      value={newSubtask}
                      onChange={e => setNewSubtask(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') addSubtask()
                        if (e.key === 'Escape') { e.preventDefault(); setNewSubtask('') }
                      }}
                      placeholder="+ Add Subtask"
                      className="flex-1 text-base md:text-sm bg-transparent outline-none text-accent-600 dark:text-accent-400 placeholder-accent-400 dark:placeholder-accent-600 font-medium"
                    />
                  </div>
              </div>

              {/* Phone: all properties, collapsible */}
              {!isDesktop && showDetails && <div ref={detailsRef} className="space-y-5 rounded-xl bg-gray-50 dark:bg-white/[0.03] p-4">{propsPanel}</div>}

              {/* Routine: per-date history (done / missed, comments) */}
              {form.is_recurring && <RoutineHistory task={{ ...task, ...form, id: task.id, user_id: task.user_id, created_at: task.created_at }} />}

              {/* Comments + activity log */}
              <TaskActivity task={task} />
            </div>

            {/* Desktop: properties column */}
            <aside className="hidden md:block md:min-h-0 border-l border-gray-100 dark:border-white/[0.06] bg-gray-50/60 dark:bg-white/[0.02] px-4 py-5 overflow-y-auto space-y-5">
              {isDesktop && propsPanel}
              <p className="pt-3 border-t border-gray-100 dark:border-white/[0.06] text-[11.5px] leading-relaxed text-gray-500">
                Created {new Date(task.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
              </p>
            </aside>
          </div>
          <PickerMenu at={chip?.at || null} onClose={() => setChip(null)}
            items={chip?.kind === 'priority' ? priorityItems() : statusOptions}
            value={chip?.kind === 'priority' ? form.priority : selectedStatus?.id}
            placeholder={chip?.kind === 'priority' ? 'Set priority…' : 'Change status…'}
            onPick={i => chip?.kind === 'priority' ? handleFieldChange('priority', i.id) : pickStatus(i.status)} />
        </div>
      </div>
    </>
  )
}

// Small uppercase field label used in the properties panel.
function Label({ children }) {
  return (
    <p className="text-[12px] font-medium text-gray-500 dark:text-gray-400 mb-1.5">
      {children}
    </p>
  )
}

// One draggable subtask row: checkbox, title (inline edit) and delete.
function SortableSubtaskRow({ sub, isEditing, editTitle, onEditTitleChange, onToggle, onStartEdit, onCommitEdit, onCancelEdit, onDelete }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sub.id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={clsx('flex items-center gap-2.5 group', isDragging && 'opacity-40')}
    >
      {/* Drag handle */}
      <span
        {...attributes}
        {...listeners}
        className="shrink-0 text-gray-300 dark:text-gray-500 cursor-grab active:cursor-grabbing touch-none text-xs leading-none select-none"
        title="Drag to reorder"
      >⠿</span>
      <button
        onClick={onToggle}
        className={clsx(
          'w-4 h-4 rounded border-2 shrink-0 flex items-center justify-center transition-all active:scale-90',
          sub.is_done ? 'bg-accent-600 border-accent-600 text-white' : 'border-gray-300 dark:border-gray-600 hover:border-accent-400',
        )}
      >
        {sub.is_done && <span className="text-[11px] leading-none font-bold">✓</span>}
      </button>
      {isEditing ? (
        <input
          autoFocus
          value={editTitle}
          onChange={e => onEditTitleChange(e.target.value)}
          onBlur={onCommitEdit}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); onCommitEdit() }
            if (e.key === 'Escape') { e.preventDefault(); onCancelEdit() }
          }}
          className="flex-1 text-base md:text-sm bg-transparent outline-none border-b border-accent-400 text-gray-900 dark:text-white"
        />
      ) : (
        <span className={clsx('flex-1 text-sm text-gray-700 dark:text-gray-300', sub.is_done && 'opacity-40')}>
          {sub.title}
        </span>
      )}
      {!isEditing && (
        <button onClick={onStartEdit} aria-label="Rename subtask"
          className="shrink-0 w-8 h-8 md:w-7 md:h-7 grid place-items-center rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 md:can-hover:opacity-0 md:group-hover:opacity-100"><Pencil size={13} /></button>
      )}
      <button onClick={onDelete} aria-label="Delete subtask"
        className="shrink-0 w-8 h-8 md:w-7 md:h-7 grid place-items-center rounded-md text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 md:can-hover:opacity-0 md:group-hover:opacity-100"><Trash2 size={13} /></button>
    </div>
  )
}
