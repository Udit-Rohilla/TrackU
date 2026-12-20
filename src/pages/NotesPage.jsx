// Notes page (/notes): folder switcher, note list and the Tiptap editor (components/notes/NoteEditor).
// Data is React Query + Supabase via hooks/useNotes (notes, note_folders); useNotesRealtime pushes
// changes from other devices (incl. the iOS app) into the cache. Deleting a note soft-deletes (deleted_at).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import clsx from 'clsx'
import { formatDistanceToNowStrict, isToday, isYesterday, format } from 'date-fns'
import {
  FileText, Pin, Clock, Trash2, ChevronRight, ChevronLeft, ChevronDown, Plus, Ellipsis, Search, X, ArrowUpDown, Check, PenSquare, ArrowUp, ArrowDown,
} from 'lucide-react'
import Pressable from '../components/ui/Pressable'
import Popover from '../components/ui/Popover'
import { useDialog } from '../components/ui/dialogContext'
import SwipeCard, { ContextMenu } from '../components/ui/SwipeCard'
import NoteEditor from '../components/notes/NoteEditor'
import FolderDialog from '../components/notes/FolderDialog'
import { useIsDesktop } from '../hooks/useMediaQuery'
import {
  useFolders, useNoteList, useNoteActions, useFolderActions, useNotesRealtime, descendantIds, flatten,
} from '../hooks/useNotes'
import { spring } from '../lib/motion'
import { useToast } from '../components/ui/toastContext'
import { copyNote } from '../lib/noteText'
import { supabase } from '../lib/supabase'
import { DndContext, closestCenter, PointerSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, horizontalListSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

// Built-in views shown above the user's folders. Their ids share the ?f= param with folder ids.
const SMART = [
  { id: 'all',    label: 'All notes', icon: FileText },
  { id: 'pinned', label: 'Pinned',    icon: Pin },
  { id: 'recent', label: 'Recent',    icon: Clock },
  { id: 'trash',  label: 'Trash',     icon: Trash2 },
]
const RECENT_DAYS = 7
const SORTS = [
  { id: 'edited',  label: 'Last edited' },
  { id: 'created', label: 'Date created' },
  { id: 'title',   label: 'Title (A–Z)' },
]
const SORT_KEY = 'tracku_notes_sort'
// Sort prefs from localStorage, with defaults for missing keys or bad JSON.
function loadSort() {
  try { return { by: 'edited', pinnedTop: true, ...JSON.parse(localStorage.getItem(SORT_KEY) || '{}') } } catch { return { by: 'edited', pinnedTop: true } }
}
const TRASH_DAYS = 30

// Notes: folders · list · editor. Desktop shows all three panes; iPhone pushes
// folders → list → doc as screens with spring push/pop. State lives in the URL
// (?f=<view|folderId>&n=<noteId>) so reloads, deep links and Back all work.
export default function NotesPage({ session }) {
  const uid = session.user.id
  const isDesktop = useIsDesktop()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { data: folders = [], error: folderErr } = useFolders(uid)
  const { data: notes = [], isLoading, error: listErr } = useNoteList(uid)
  useNotesRealtime(uid)
  const noteActions = useNoteActions(uid)
  const folderActions = useFolderActions(uid)
  const ask = useDialog()
  const [dialog, setDialog] = useState(null)    // { folder?, parent? }
  const [query, setQuery] = useState('')
  const [sort, setSortState] = useState(loadSort)
  const setSort = patch => setSortState(old => {
    const next = { ...old, ...patch }
    try { localStorage.setItem(SORT_KEY, JSON.stringify(next)) } catch { /* private mode */ }
    return next
  })
  const [now] = useState(() => Date.now())   // 'Recent' / Trash cut-offs: fixed per visit
  // Desktop focus mode: hide the list so the note fills the page (⌘\\).
  const [focus, setFocusState] = useState(() => { try { return localStorage.getItem('tracku_notes_focus') === '1' } catch { return false } })
  const setFocus = v => setFocusState(old => { const next = typeof v === 'function' ? v(old) : v; try { localStorage.setItem('tracku_notes_focus', next ? '1' : '0') } catch { /* private mode */ } return next })
  useEffect(() => {
    if (!isDesktop) return
    const onKey = e => { if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); setFocus(v => !v) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isDesktop])

  // Phone and desktop both open on the notes list (folders live in the title switcher).
  const f = params.get('f') || 'all'
  const n = params.get('n')
  const folder = folders.find(x => x.id === f)

  // Push a screen (adds history) / pop back (uses history when we pushed).
  const go = useCallback((next, replace) => {
    const p = new URLSearchParams()
    if (next.f) p.set('f', next.f)
    if (next.n) p.set('n', next.n)
    // Replacing (the ⌘K ?new=1 entry) keeps Back from creating another note.
    setParams(p, replace ? { replace: true } : { state: { notesPush: true } })
  }, [setParams])
  const back = useCallback(() => {
    if (location.state?.notesPush) navigate(-1)
    else {
      const p = new URLSearchParams()
      if (n && f) p.set('f', f)
      setParams(p, { replace: true })
    }
  }, [location.state, navigate, n, f, setParams])

  // ⌘K "New note" → /notes?new=1
  const creating = useRef(false)
  const newNote = useCallback(async (replace) => {
    // Guard against double-creating when the effect and a click race.
    if (creating.current) return
    creating.current = true
    const id = await noteActions.create(folder ? folder.id : null)
    creating.current = false
    if (id) go({ f: folder ? folder.id : (f && f !== 'trash' ? f : 'all'), n: id }, replace === true)
  }, [noteActions, folder, f, go])
  const handledNew = useRef(null)
  useEffect(() => {
    if (params.get('new') !== '1' || handledNew.current === location.key) return
    handledNew.current = location.key   // once per navigation, however often this re-runs
    newNote(true)
  }, [params, location.key, newNote])

  // Trash keeps notes 30 days; older ones are removed when Trash is opened.
  useEffect(() => {
    if (f !== 'trash') return
    const cutoff = Date.now() - TRASH_DAYS * 864e5
    notes.filter(x => x.deleted_at && new Date(x.deleted_at).getTime() < cutoff).forEach(x => noteActions.destroy(x))
  }, [f]) // eslint-disable-line react-hooks/exhaustive-deps

  // Notes for the current view: Trash, Pinned, Recent, a folder (incl. subfolders), or all; then search + sort.
  const visible = useMemo(() => {
    const live = notes.filter(x => !x.deleted_at)
    let out
    if (f === 'trash') out = notes.filter(x => x.deleted_at).sort((a, b) => b.deleted_at.localeCompare(a.deleted_at))
    else if (f === 'pinned') out = live.filter(x => x.pinned)
    else if (f === 'recent') { const c = now - RECENT_DAYS * 864e5; out = live.filter(x => new Date(x.updated_at).getTime() > c) }
    else if (folder) { const ids = new Set(descendantIds(folders, folder.id)); out = live.filter(x => ids.has(x.folder_id)) }
    else out = live
    const q = query.trim().toLowerCase()
    if (q) out = out.filter(x => (x.title + ' ' + x.plain_text).toLowerCase().includes(q))
    // Notes move only when their sort key changes (a real edit, for "Last edited").
    if (f !== 'trash') {
      const cmp = sort.by === 'title'
        ? (a, b) => (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { sensitivity: 'base', numeric: true })
        : sort.by === 'created'
          ? (a, b) => b.created_at.localeCompare(a.created_at)
          : (a, b) => b.updated_at.localeCompare(a.updated_at)
      out = [...out].sort((a, b) => (sort.pinnedTop ? b.pinned - a.pinned : 0) || cmp(a, b) || a.id.localeCompare(b.id))
    }
    return out
  }, [notes, folders, folder, f, query, now, sort])

  // Sidebar counts. byFolder counts direct notes only (not subfolders).
  const counts = useMemo(() => {
    const c = { all: 0, pinned: 0, recent: 0, trash: 0 }, byFolder = {}
    const cut = now - RECENT_DAYS * 864e5
    notes.forEach(x => {
      if (x.deleted_at) { c.trash++; return }
      c.all++
      if (x.pinned) c.pinned++
      if (new Date(x.updated_at).getTime() > cut) c.recent++
      if (x.folder_id) byFolder[x.folder_id] = (byFolder[x.folder_id] || 0) + 1
    })
    return { ...c, byFolder }
  }, [notes, now])

  const openNote = notes.find(x => x.id === n)
  const listTitle = folder ? folder.name : SMART.find(s => s.id === f)?.label || 'Notes'
  // Friendly banner when the notes migration hasn't been run on this database.
  const missingTables = (folderErr || listErr) && /relation|does not exist|schema cache/i.test((folderErr || listErr).message || '')

  const foldersPane = (
    <FoldersPane
      folders={folders} counts={counts} current={f}
      onPick={id => go({ f: id })}
      onNewFolder={parent => setDialog({ parent })}
      onEdit={fo => setDialog({ folder: fo })}
      onMove={(fo, dir) => moveFolder(folders, fo, dir, folderActions.update)}
      onDelete={async fo => { if (await ask.confirm({ title: `Delete “${fo.name}”?`, message: 'Its subfolders are deleted too. Their notes move to Trash, where you can restore them for 30 days.', confirmLabel: 'Delete folder', danger: true })) { folderActions.remove(fo.id); if (f && descendantIds(folders, fo.id).includes(f)) go({ f: 'all' }) } }}
      compact
      pinned={notes.filter(x => x.pinned && !x.deleted_at).slice(0, 8)}
      onOpenNote={id => go({ f: 'pinned', n: id })}
      onSearch={q => { setQuery(q); go({ f: 'all' }) }}
      onNewNote={() => newNote()}
    />
  )
  const listPane = (
    <ListPane
      sort={sort} setSort={setSort}
      title={listTitle} folder={folder} notes={visible} loading={isLoading} trash={f === 'trash'}
      selected={n} folders={folders} actions={noteActions} query={query} setQuery={setQuery}
      canCreate={f !== 'trash'} onNew={() => newNote()}
      // Desktop: swapping notes replaces history so Back doesn't walk through every note clicked.
      onOpen={id => (isDesktop && n ? setParams(new URLSearchParams({ f, n: id }), { replace: true, state: location.state }) : go({ f, n: id }))}
      onBack={null}
      grouped={sort.by === 'edited' && f !== 'trash'}
      switcher={foldersPane}
      chips={[{ id: 'all', label: 'All' }, { id: 'pinned', label: 'Pinned' }, ...flatten(folders).filter(fo => !fo.parent_id).map(fo => ({ id: fo.id, label: fo.name, icon: fo.icon }))]}
      current={f} onPick={id => go({ f: id })}
    />
  )
  const editorPane = n
    ? <NoteEditor key={n} noteId={n} listNote={openNote} actions={noteActions} showBack={!isDesktop} onBack={back}
        crumb={isDesktop ? (folders.find(x => x.id === openNote?.folder_id) || null) : undefined}
        listHidden={isDesktop ? focus : undefined} onToggleList={isDesktop ? () => setFocus(v => !v) : undefined} />
    : <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
        <p className="text-body font-semibold text-gray-900 dark:text-white">No note selected</p>
        <p className="text-meta text-gray-500 mt-1">Pick one from the list, or start a new note.</p>
        {f !== 'trash' && <button onClick={() => newNote()} className="btn-primary mt-4"><Plus size={14} strokeWidth={2.4} />New note</button>}
      </div>

  return (
    <div className="flex-1 min-h-0 flex flex-col relative">
      {missingTables && (
        <div className="m-3 p-3 rounded-xl bg-amber-500/10 text-meta text-amber-700 dark:text-amber-300">
          Notes tables aren't set up yet — run <code>migrations/2026-11-27-phase6-notes.sql</code> in Supabase.
        </div>
      )}
      {isDesktop ? (
        <div className="flex-1 min-h-0 flex">
          {!(focus && n) && <div className="w-80 shrink-0 border-r border-gray-100 dark:border-white/[0.06] flex flex-col min-h-0">{listPane}</div>}
          <div className="flex-1 min-w-0 flex flex-col min-h-0">{editorPane}</div>
        </div>
      ) : (
        <PushStack depth={n ? 1 : 0} screens={[listPane, editorPane]} />
      )}
      <AnimatePresence>
        {dialog && (
          <FolderDialog
            key="folder-dialog"
            folder={dialog.folder} folders={folders} defaultParent={dialog.parent}
            onClose={() => setDialog(null)}
            onSave={vals => dialog.folder ? folderActions.update(dialog.folder.id, vals) : go({ f: folderActions.create(vals) })}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

// iOS navigation stack: the screen above slides in from the right; the one
// below parallaxes left and dims. Reduce Motion (MotionConfig) → instant.
function PushStack({ depth, screens }) {
  return (
    <div className="flex-1 min-h-0 relative overflow-hidden">
      {screens.map((screen, i) => {
        const pos = i < depth ? 'under' : i === depth ? 'top' : 'off'
        return (
          <m.div
            key={i}
            className="absolute inset-0 flex flex-col bg-white dark:bg-gray-950"
            style={{ zIndex: i, boxShadow: i > 0 && pos !== 'off' ? '-8px 0 24px rgba(0,0,0,0.06)' : undefined }}
            initial={false}
            animate={{ x: pos === 'under' ? '-28%' : pos === 'top' ? '0%' : '100%', filter: pos === 'under' ? 'brightness(0.94)' : 'brightness(1)' }}
            transition={spring.sheet}
            aria-hidden={pos !== 'top'}
            inert={pos !== 'top'}
          >
            {/* The editor only mounts while a note is open. */}
            {(i < screens.length - 1 || depth === screens.length - 1) && screen}
          </m.div>
        )
      })}
    </div>
  )
}

// Smart views + folder tree. Used inside the list's title switcher (compact) and as a full phone screen (large).
function FoldersPane({ folders, counts, current, onPick, onNewFolder, onEdit, onDelete, onMove, large, pinned = [], onOpenNote, onSearch, onNewNote, compact }) {
  const [q, setQ] = useState('')
  const [collapsed, setCollapsed] = useState(() => new Set())
  const tree = flatten(folders)
  const hidden = new Set()
  // flatten() returns parents before children, so one pass hides every descendant of a collapsed folder.
  tree.forEach(fo => { if (collapsed.has(fo.parent_id) || hidden.has(fo.parent_id)) hidden.add(fo.id) })
  const hasKids = new Set(folders.map(fo => fo.parent_id).filter(Boolean))
  const row = large ? 'h-12 text-[16px] !rounded-none !px-4' : 'h-8 text-body'

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {!compact && (
        <div className={clsx('flex items-center px-4 shrink-0', large ? 'h-14' : 'h-12')}>
          <h1 className={clsx('flex-1 text-gray-900 dark:text-white', large ? 'text-display' : 'text-title')}>Notes</h1>
        </div>
      )}
      {large && (
        <form className="px-4 pb-2 shrink-0" onSubmit={e => { e.preventDefault(); if (q.trim()) onSearch?.(q.trim()) }}>
          <div className="flex items-center gap-2 px-3 h-10 rounded-xl bg-gray-900/[0.04] dark:bg-white/5">
            <Search size={15} className="text-gray-500 shrink-0" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search all notes" enterKeyHint="search"
              className="flex-1 min-w-0 bg-transparent text-[16px] text-gray-900 dark:text-white placeholder-gray-500 outline-none" />
          </div>
        </form>
      )}
      <nav className={clsx('flex-1 overflow-y-auto pb-28 md:pb-4', large ? 'space-y-1' : 'px-2 space-y-4')}>
        {large && pinned.length > 0 && (
          <div>
            <p className="px-5 pt-3 pb-1.5 text-[12.5px] font-semibold text-gray-500">Pinned</p>
            <div className="flex gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
              {pinned.map(nt => (
                <button key={nt.id} type="button" onClick={() => onOpenNote?.(nt.id)}
                  className="shrink-0 w-[150px] h-[104px] rounded-2xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/[0.03] px-3 py-2.5 text-left flex flex-col active:scale-[0.98] transition-transform">
                  <span className="text-[13.5px] font-semibold text-gray-900 dark:text-white truncate">{nt.title || 'Untitled'}</span>
                  <span className="mt-1 text-[12px] leading-snug text-gray-500 dark:text-gray-400 line-clamp-3">{nt.plain_text?.replace(/\s+/g, ' ').trim() || 'No text'}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {large && <p className="px-5 pt-3 pb-1.5 text-[12.5px] font-semibold text-gray-500">Library</p>}
        <div className={clsx(large ? 'mx-4 rounded-2xl border border-gray-200 dark:border-white/10 overflow-hidden divide-y divide-gray-100 dark:divide-white/[0.06]' : 'space-y-0.5')}>
          {SMART.filter(s => !large || s.id !== 'pinned').map(s => (
            <PaneRow key={s.id} active={current === s.id} onClick={() => onPick(s.id)} className={row}
              icon={<s.icon size={large ? 18 : 15} className="text-accent-600 dark:text-accent-400" />} label={s.label} count={counts[s.id]} chevron={large} />
          ))}
        </div>
        <div className={large ? '' : 'space-y-0.5'}>
          <div className={clsx('flex items-center justify-between pb-1', large ? 'px-5 pt-3' : 'pl-2.5 pr-1')}>
            <p className={large ? 'text-[12.5px] font-semibold text-gray-500' : 'text-[11.5px] font-semibold text-gray-500'}>Folders</p>
            <button type="button" onClick={() => onNewFolder(null)}
              className="flex items-center gap-0.5 px-1.5 min-h-[28px] rounded-md text-meta font-medium text-accent-600 dark:text-accent-400 hover:bg-accent-500/10 transition-colors">
              <Plus size={13} strokeWidth={2.4} /> New
            </button>
          </div>
          <div className={clsx(large && tree.length > 0 && 'mx-4 rounded-2xl border border-gray-200 dark:border-white/10 overflow-hidden divide-y divide-gray-100 dark:divide-white/[0.06]')}>

          {tree.filter(fo => !hidden.has(fo.id)).map(fo => (
            <FolderRow key={fo.id} folder={fo} active={current === fo.id} row={row} large={large}
              count={counts.byFolder[fo.id]} expandable={hasKids.has(fo.id)} open={!collapsed.has(fo.id)}
              onToggle={() => setCollapsed(s => { const x = new Set(s); x.has(fo.id) ? x.delete(fo.id) : x.add(fo.id); return x })}
              onPick={() => onPick(fo.id)} onNewSub={() => onNewFolder(fo.id)} onEdit={() => onEdit(fo)} onDelete={() => onDelete(fo)}
              siblings={tree.filter(x => x.parent_id === fo.parent_id)} onMove={onMove ? dir => onMove(fo, dir) : null} />
          ))}
          </div>
          {tree.length === 0 && (
            <p className={clsx('pt-1 text-meta text-gray-500', large ? 'px-5' : 'px-2.5')}>Group notes into folders like Work, Ideas or Journal. Folders can go inside folders.</p>
          )}
        </div>
      </nav>
      {large && onNewNote && <NewNoteFab onClick={onNewNote} />}
    </div>
  )
}

// Clickable row used for smart views and folders.
function PaneRow({ active, onClick, icon, label, count, chevron, className, style, children }) {
  return (
    <div
      role="button" tabIndex={0} onClick={onClick}
      onKeyDown={e => { if (e.key === 'Enter') onClick() }}
      style={style}
      className={clsx('group flex items-center gap-2 px-2.5 rounded-lg cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-accent-400 transition-colors', className,
        active ? 'bg-gray-900/[0.06] dark:bg-white/10 text-gray-900 dark:text-white' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-900/[0.04] dark:hover:bg-white/5')}
    >
      {icon}
      <span className="flex-1 truncate">{label}</span>
      {children}
      {!!count && <span className="text-meta text-gray-500 tabular-nums">{count}</span>}
      {chevron && <ChevronRight size={16} className="text-gray-300 dark:text-gray-500" />}
    </div>
  )
}

// One folder in the tree: indent by depth, expand/collapse arrow, and an actions menu (… or long-press/right-click).
function FolderRow({ folder, active, row, large, count, expandable, open, onToggle, onPick, onNewSub, onEdit, onDelete, siblings = [], onMove }) {
  const [menuAt, setMenuAt] = useState(null)
  const menu = close => (
    <>
      <MenuItem onClick={() => { close(); onNewSub() }}>New subfolder</MenuItem>
      <MenuItem onClick={() => { close(); onEdit() }}>Edit / move…</MenuItem>
      {onMove && siblings[0]?.id !== folder.id && <MenuItem onClick={() => { close(); onMove(-1) }}><ArrowUp size={14} className="inline mr-1.5 -mt-0.5" />Move up</MenuItem>}
      {onMove && siblings[siblings.length - 1]?.id !== folder.id && <MenuItem onClick={() => { close(); onMove(1) }}><ArrowDown size={14} className="inline mr-1.5 -mt-0.5" />Move down</MenuItem>}
      <MenuItem danger onClick={() => { close(); onDelete() }}>Delete folder</MenuItem>
    </>
  )
  return (
    <SwipeCard menu={menu}>
      <PaneRow active={active} onClick={onPick} className={row} chevron={large} count={count}
        style={{ paddingLeft: (large ? 6 : 10) + folder.depth * 14 }}
        icon={
          <>
            <button type="button" aria-label={open ? 'Collapse' : 'Expand'} onClick={e => { e.stopPropagation(); onToggle() }}
              className={clsx('w-4 -ml-1 flex items-center justify-center text-gray-500', !expandable && 'invisible')}>
              <m.span animate={{ rotate: open ? 90 : 0 }} transition={spring.snappy} className="inline-flex"><ChevronRight size={12} /></m.span>
            </button>
            <span className="w-5 h-5 rounded-md flex items-center justify-center text-[13px] shrink-0" style={{ background: (folder.color || '#8B5CF6') + '22' }}>{folder.icon || '📁'}</span>
          </>
        }
        label={folder.name}
      >
        <button type="button" aria-label="Folder actions"
          onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenuAt({ x: r.left, y: r.bottom + 4 }) }}
          className="w-6 h-6 rounded-md flex items-center justify-center text-gray-500 hover:bg-gray-900/5 dark:hover:bg-white/10 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100">
          <Ellipsis size={14} />
        </button>
      </PaneRow>
      <ContextMenu at={menuAt} onClose={() => setMenuAt(null)}>{menuAt ? menu(() => setMenuAt(null)) : null}</ContextMenu>
    </SwipeCard>
  )
}

// Item for SwipeCard / ContextMenu menus.
function MenuItem({ onClick, danger, children }) {
  return (
    <button type="button" role="menuitem" onClick={onClick}
      className={clsx('w-full text-left px-3 py-2 text-body hover:bg-gray-900/5 dark:hover:bg-white/10', danger ? 'text-red-500' : 'text-gray-700 dark:text-gray-200')}>
      {children}
    </button>
  )
}

// Floating "new note" button on phones, placed above the tab bar.
function NewNoteFab({ onClick }) {
  return (
    <Pressable onClick={onClick} aria-label="New note"
      className="md:hidden absolute right-4 z-10 w-[52px] h-[52px] rounded-2xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 flex items-center justify-center shadow-lg"
      style={{ bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))' }}>
      <PenSquare size={20} />
    </Pressable>
  )
}

// Pinned · Today · Yesterday · Previous 7 days · Earlier (when sorted by last edited).
function groupNotes(notes, pinnedTop) {
  const out = [], add = (label, n) => { const g = out.at(-1); if (g?.label === label) g.items.push(n); else out.push({ label, items: [n] }) }
  const week = Date.now() - 7 * 864e5
  for (const n of notes) {
    const d = new Date(n.updated_at)
    add(pinnedTop && n.pinned ? 'Pinned' : isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : d.getTime() > week ? 'Previous 7 days' : 'Earlier', n)
  }
  return out
}

// Note list: title / folder switcher, sort menu, search, folder chips and grouped rows.
function ListPane({ sort, setSort, title, folder, notes, loading, trash, selected, folders, actions, query, setQuery, canCreate, onNew, onOpen, onBack, grouped, switcher, chips, current, onPick }) {
  const [chipOrder, setChipOrder] = useChipOrder()
  const [switchOpen, setSwitchOpen] = useState(false)
  const groups = grouped ? groupNotes(notes, sort.pinnedTop) : [{ label: null, items: notes }]
  const row = note => (
    <m.li key={note.id} layout="position" transition={spring.snappy}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
      <NoteRow note={note} active={note.id === selected} trash={trash} folders={folders} currentFolderId={folder?.id} actions={actions} onOpen={() => onOpen(note.id)} />
    </m.li>
  )
  return (
    <div className="flex-1 min-h-0 flex flex-col relative">
      <div className={clsx('flex items-center gap-1 px-2 shrink-0 relative', switcher ? 'h-14 border-b border-gray-100 dark:border-white/[0.06] mb-2' : 'h-12')}>
        {onBack && (
          <Pressable onClick={onBack} aria-label="Back" className="flex items-center text-accent-600 dark:text-accent-400 text-body font-medium h-10 pr-1">
            <ChevronLeft size={22} /> Notes
          </Pressable>
        )}
        {switcher ? (
          <div className="flex-1 min-w-0 flex items-center gap-1.5">
            <button type="button" onClick={() => setSwitchOpen(o => !o)} aria-expanded={switchOpen} aria-label="Switch folder"
              className="min-w-0 inline-flex items-center gap-1.5 h-9 px-2 rounded-lg hover:bg-gray-900/[0.04] dark:hover:bg-white/5 text-[15px] font-semibold text-gray-900 dark:text-white">
              {folder?.icon && <span>{folder.icon}</span>}<span className="truncate">{title}</span>
              <ChevronDown size={14} className={clsx('text-gray-500 shrink-0 transition-transform', switchOpen && 'rotate-180')} />
            </button>
            <span className="text-meta text-gray-500 tabular-nums">{notes.length}</span>
            <Popover open={switchOpen} onClose={() => setSwitchOpen(false)} origin="top left"
              className="absolute left-2 top-12 z-50 w-64 max-h-[70vh] overflow-y-auto py-1.5 rounded-xl bg-white dark:bg-gray-900 shadow-xl ring-1 ring-black/10 dark:ring-white/10">
              <div onClick={e => { if (e.target.closest('[role=button]') && !e.target.closest('button[aria-label]')) setSwitchOpen(false) }}>{switcher}</div>
            </Popover>
          </div>
        ) : (
          <h2 className="flex-1 truncate text-title text-gray-900 dark:text-white px-1">
            {folder?.icon && <span className="mr-1.5">{folder.icon}</span>}{title}
          </h2>
        )}
        {!trash && <SortMenu sort={sort} setSort={setSort} />}
        {canCreate && (
          <Pressable onClick={onNew} aria-label="New note" className="hidden md:flex w-9 h-9 rounded-lg items-center justify-center text-accent-600 dark:text-accent-400 hover:bg-gray-900/5 dark:hover:bg-white/5">
            <Plus size={20} />
          </Pressable>
        )}
      </div>
      <div className="px-3 pb-2 shrink-0">
        <div className="flex items-center gap-2 px-2.5 h-9 rounded-xl bg-gray-900/[0.04] dark:bg-white/5">
          <Search size={14} className="text-gray-500 shrink-0" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search"
            className="flex-1 min-w-0 bg-transparent text-[16px] md:text-body text-gray-900 dark:text-white placeholder-gray-400 outline-none" />
          {query && <button onClick={() => setQuery('')} aria-label="Clear search" className="text-gray-500"><X size={14} /></button>}
        </div>
      </div>
      {chips && <ChipStrip chips={sortChips(chips, chipOrder)} current={current} onPick={onPick} onReorder={setChipOrder} />}
      {trash && <p className="px-4 pb-2 text-meta text-gray-500">Notes in Trash are deleted after {TRASH_DAYS} days.</p>}
      <div className="flex-1 overflow-y-auto px-2 pb-6">
        {loading ? <p className="px-3 py-6 text-meta text-gray-500">Loading…</p>
          : notes.length === 0 ? (
            <p className="px-3 py-10 text-center text-meta text-gray-500">{query ? 'No matches' : trash ? 'Trash is empty' : 'No notes here yet'}</p>
          ) : (
            groups.map(g => (
              <div key={g.label || 'all'}>
                {g.label && <p className="px-3 pt-3 pb-1 text-[11.5px] font-semibold text-gray-500">{g.label}</p>}
                <ul className="space-y-0.5">
                  <AnimatePresence initial={false}>{g.items.map(row)}</AnimatePresence>
                </ul>
              </div>
            ))
          )}
      </div>

      {/* Phone: New note sits bottom-right above the tab bar (the header + is desktop-only). */}
      {canCreate && <NewNoteFab onClick={onNew} />}
    </div>
  )
}

// One note in the list. Swipe right pins (or restores in Trash), swipe left trashes; menu has Move to folder.
function NoteRow({ note, active, trash, folders, currentFolderId, actions, onOpen }) {
  const navigate = useNavigate()
  const dialog = useDialog()
  const toast = useToast()
  // Show which folder a note lives in, except inside that same folder.
  const home = note.folder_id && note.folder_id !== currentFolderId ? folders.find(fo => fo.id === note.folder_id) : null
  const [moving, setMoving] = useState(false)
  const preview = (note.plain_text || '').replace(/\s+/g, ' ').trim().slice(0, 120)
  const when = new Date(note.updated_at)
  const stamp = isToday(when) ? format(when, 'p') : formatDistanceToNowStrict(when, { addSuffix: true })
  const menu = close => trash ? (
    <>
      <MenuItem onClick={() => { close(); actions.restore(note) }}>Restore</MenuItem>
      <MenuItem danger onClick={() => { close(); dialog.confirm({ title: 'Delete forever?', message: `“${note.title || 'Untitled'}” will be gone for good. This can’t be undone.`, confirmLabel: 'Delete', danger: true }).then(yes => yes && actions.destroy(note)) }}>Delete forever</MenuItem>
    </>
  ) : moving ? (
    <>
      <MenuItem onClick={() => { close(); setMoving(false); actions.update(note.id, { folder_id: null }) }}>No folder</MenuItem>
      {flatten(folders).map(fo => (
        <MenuItem key={fo.id} onClick={() => { close(); setMoving(false); actions.update(note.id, { folder_id: fo.id }) }}>
          {'  '.repeat(fo.depth)}{fo.icon || '📁'} {fo.name}{fo.id === note.folder_id ? ' ✓' : ''}
        </MenuItem>
      ))}
    </>
  ) : (
    <>
      <MenuItem onClick={() => { close(); onOpen() }}>Open</MenuItem>
      {note.kind === 'doc' && <MenuItem onClick={() => {
        close()
        if (active) { toast('Use the lock button in the open note after it saves.'); return }
        navigate('/vault', {state:{moveNote:note.id}})
      }}>Move to Vault…</MenuItem>}
      <MenuItem onClick={() => { close(); actions.setPinned(note, !note.pinned) }}>{note.pinned ? 'Unpin' : 'Pin'}</MenuItem>
      <MenuItem onClick={() => { close(); copyFullNote(note).then(ok => toast(ok ? 'Note copied' : "Couldn't copy", ok ? undefined : { tone: 'error' })) }}>Copy all text</MenuItem>
      {folders.length > 0 && <MenuItem onClick={() => setMoving(true)}>Move to folder…</MenuItem>}
      <MenuItem danger onClick={() => { close(); actions.trash(note) }}>Move to Trash</MenuItem>
    </>
  )
  return (
    <SwipeCard
      onSwipeRight={trash ? () => actions.restore(note) : () => actions.setPinned(note, !note.pinned)}
      rightLabel={trash ? 'Restore' : note.pinned ? 'Unpin' : 'Pin'}
      onDelete={trash ? null : () => actions.trash(note)}
      menu={close => menu(() => { setMoving(false); close() })}
    >
      <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={e => { if (e.key === 'Enter') onOpen() }}
        className={clsx('px-3 py-2.5 rounded-lg cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent-400 transition-colors',
          active ? 'bg-gray-900/[0.06] dark:bg-white/[0.08]' : 'bg-white dark:bg-gray-950 md:bg-transparent md:dark:bg-transparent hover:bg-gray-900/[0.04] dark:hover:bg-white/5')}>
        <div className="flex items-center gap-1.5">
          {note.pinned && <Pin size={12} className="text-accent-500 shrink-0" fill="currentColor" />}
          <p className="flex-1 truncate text-[14px] font-semibold text-gray-900 dark:text-white">{note.title || 'Untitled'}</p>
        </div>
        <p className="mt-0.5 text-[12.5px] leading-snug text-gray-500 dark:text-gray-400 line-clamp-2">{preview || 'No text'}</p>
        <p className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-gray-500 dark:text-gray-400 tabular-nums min-w-0">
          <span>{stamp}</span>
          {home && <><span>·</span><span className="shrink-0" aria-hidden>{home.icon || '📁'}</span><span className="truncate">{home.name}</span></>}
        </p>
      </div>
    </SwipeCard>
  )
}

// Sort popover: sort key + "Pinned on top". Saved to localStorage by setSort.
function SortMenu({ sort, setSort }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <Pressable onClick={() => setOpen(o => !o)} aria-label="Sort notes" aria-expanded={open}
        className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-900/5 dark:hover:bg-white/5">
        <ArrowUpDown size={17} />
      </Pressable>
      <Popover open={open} onClose={() => setOpen(false)}
        className="absolute right-0 top-10 z-50 w-48 py-1 rounded-xl bg-white/95 dark:bg-gray-900/95 backdrop-blur shadow-xl ring-1 ring-black/10 dark:ring-white/10">
        <p className="eyebrow px-3 pt-1.5 pb-1">Sort by</p>
        {SORTS.map(o => (
          <button key={o.id} type="button" role="menuitemradio" aria-checked={sort.by === o.id}
            onClick={() => { setSort({ by: o.id }); setOpen(false) }}
            className="w-full flex items-center gap-2 px-3 py-2 text-body text-left text-gray-700 dark:text-gray-200 hover:bg-gray-900/5 dark:hover:bg-white/10">
            <span className="flex-1">{o.label}</span>
            {sort.by === o.id && <Check size={14} className="text-accent-600 dark:text-accent-400" />}
          </button>
        ))}
        <div className="my-1 border-t border-gray-900/5 dark:border-white/10" />
        <button type="button" role="menuitemcheckbox" aria-checked={sort.pinnedTop}
          onClick={() => setSort({ pinnedTop: !sort.pinnedTop })}
          className="w-full flex items-center gap-2 px-3 py-2 text-body text-left text-gray-700 dark:text-gray-200 hover:bg-gray-900/5 dark:hover:bg-white/10">
          <span className="flex-1">Pinned on top</span>
          {sort.pinnedTop && <Check size={14} className="text-accent-600 dark:text-accent-400" />}
        </button>
      </Popover>
    </div>
  )
}

// ── Folder order ──────────────────────────────────────────────
// Moves a folder one place up (-1) or down (+1) among its siblings, then saves positions
// (1000, 2000, …) for the siblings whose position changed. The iPhone app reads the same order.
function moveFolder(folders, folder, dir, update) {
  const sibs = flatten(folders).filter(f => f.parent_id === folder.parent_id)
  const i = sibs.findIndex(f => f.id === folder.id), j = i + dir
  if (i < 0 || j < 0 || j >= sibs.length) return
  const next = arrayMove(sibs, i, j)
  next.forEach((f, k) => { const pos = (k + 1) * 1000; if (f.position !== pos) update(f.id, { position: pos }) })
}

// ── Chip order (All, Pinned, folders) ─────────────────────────
// Drag a chip to reorder; the order is kept in this browser (like the iPhone app keeps it on the phone).
const CHIP_KEY = 'tracku_notes_chip_order'
function useChipOrder() {
  const [order, setOrder] = useState(() => { try { return JSON.parse(localStorage.getItem(CHIP_KEY)) || [] } catch { return [] } })
  const save = ids => { setOrder(ids); try { localStorage.setItem(CHIP_KEY, JSON.stringify(ids)) } catch { /* private mode */ } }
  return [order, save]
}
// Saved order first; chips not in it (new folders) keep their natural place at the end.
function sortChips(chips, order) {
  const rank = id => { const i = order.indexOf(id); return i === -1 ? Infinity : i }
  return chips.map((c, i) => ({ c, i })).sort((a, b) => (rank(a.c.id) - rank(b.c.id)) || (a.i - b.i)).map(x => x.c)
}
function ChipStrip({ chips, current, onPick, onReorder }) {
  // Mouse: drag after 6px. Touch: hold 200ms first, so a swipe still scrolls the strip.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
  )
  const onDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return
    const ids = chips.map(c => c.id)
    onReorder(arrayMove(ids, ids.indexOf(active.id), ids.indexOf(over.id)))
  }
  return (
    <div className="flex gap-1.5 overflow-x-auto px-3 pb-2 shrink-0 [scrollbar-width:none] [mask-image:linear-gradient(to_right,#000_calc(100%-20px),transparent)]">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={chips.map(c => c.id)} strategy={horizontalListSortingStrategy}>
          {chips.map(c => <SortableChip key={c.id} chip={c} active={current === c.id} onPick={() => onPick(c.id)} />)}
        </SortableContext>
      </DndContext>
    </div>
  )
}
function SortableChip({ chip, active, onPick }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: chip.id })
  return (
    <button ref={setNodeRef} type="button" onClick={onPick} aria-pressed={active} {...attributes} {...listeners}
      style={{ transform: CSS.Transform.toString(transform), transition: transition ?? 'transform 200ms cubic-bezier(0.16,1,0.3,1)', opacity: isDragging ? 0.5 : 1, zIndex: isDragging ? 10 : undefined }}
      className={clsx('shrink-0 h-7 px-2.5 rounded-full border text-[12px] font-medium whitespace-nowrap transition-colors select-none touch-manipulation',
        active ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-gray-900 dark:border-white' : 'border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:border-gray-300')}>
      {chip.icon && <span className="mr-1">{chip.icon}</span>}{chip.label}
    </button>
  )
}

// Copy all text from the list: the list only has plain_text, so fetch the note's formatted content
// first (falls back to plain text if offline).
async function copyFullNote(note) {
  const { data } = await supabase.from('notes').select('content').eq('id', note.id).maybeSingle().then(r => r, () => ({ data: null }))
  return copyNote(note.title, data?.content || null, note.plain_text)
}
