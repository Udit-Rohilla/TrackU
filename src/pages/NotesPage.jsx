import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import clsx from 'clsx'
import { formatDistanceToNowStrict, isToday, format } from 'date-fns'
import {
  FileText, Pin, Clock, Trash2, ChevronRight, ChevronLeft, Plus, Ellipsis, Search, X, ArrowUpDown, Check,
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

  const f = params.get('f') || (isDesktop ? 'all' : null)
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
  const missingTables = (folderErr || listErr) && /relation|does not exist|schema cache/i.test((folderErr || listErr).message || '')

  const foldersPane = (
    <FoldersPane
      folders={folders} counts={counts} current={f}
      onPick={id => go({ f: id })}
      onNewFolder={parent => setDialog({ parent })}
      onEdit={fo => setDialog({ folder: fo })}
      onDelete={async fo => { if (await ask.confirm({ title: `Delete “${fo.name}”?`, message: 'Its subfolders are deleted too. Their notes move to Trash, where you can restore them for 30 days.', confirmLabel: 'Delete folder', danger: true })) { folderActions.remove(fo.id); if (f && descendantIds(folders, fo.id).includes(f)) go({ f: 'all' }) } }}
      large={!isDesktop}
    />
  )
  const listPane = (
    <ListPane
      sort={sort} setSort={setSort}
      title={listTitle} folder={folder} notes={visible} loading={isLoading} trash={f === 'trash'}
      selected={n} folders={folders} actions={noteActions} query={query} setQuery={setQuery}
      canCreate={f !== 'trash'} onNew={() => newNote()}
      onOpen={id => (isDesktop && n ? setParams(new URLSearchParams({ f, n: id }), { replace: true, state: location.state }) : go({ f, n: id }))}
      onBack={isDesktop ? null : back}
    />
  )
  const editorPane = n
    ? <NoteEditor key={n} noteId={n} listNote={openNote} actions={noteActions} showBack={!isDesktop} onBack={back} />
    : <div className="flex-1 flex flex-col items-center justify-center gap-3 text-gray-400">
        <FileText size={28} strokeWidth={1.5} />
        <p className="text-meta">Select a note, or start a new one</p>
        {f !== 'trash' && <button onClick={() => newNote()} className="btn-primary">New note</button>}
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
          <div className="w-56 shrink-0 border-r border-gray-900/5 dark:border-white/5 flex flex-col min-h-0">{foldersPane}</div>
          <div className="w-72 shrink-0 border-r border-gray-900/5 dark:border-white/5 flex flex-col min-h-0">{listPane}</div>
          <div className="flex-1 min-w-0 flex flex-col min-h-0">{editorPane}</div>
        </div>
      ) : (
        <PushStack depth={n ? 2 : f ? 1 : 0} screens={[foldersPane, listPane, editorPane]} />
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
            {(i < 2 || depth === 2) && screen}
          </m.div>
        )
      })}
    </div>
  )
}

function FoldersPane({ folders, counts, current, onPick, onNewFolder, onEdit, onDelete, large }) {
  const [collapsed, setCollapsed] = useState(() => new Set())
  const tree = flatten(folders)
  const hidden = new Set()
  tree.forEach(fo => { if (collapsed.has(fo.parent_id) || hidden.has(fo.parent_id)) hidden.add(fo.id) })
  const hasKids = new Set(folders.map(fo => fo.parent_id).filter(Boolean))
  const row = large ? 'h-11 text-[16px]' : 'h-8 text-body'

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className={clsx('flex items-center px-3 shrink-0', large ? 'h-14' : 'h-12')}>
        <h1 className={clsx('flex-1 text-gray-900 dark:text-white', large ? 'text-display' : 'text-title')}>Notes</h1>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 pb-4 space-y-4">
        <div className="space-y-0.5">
          {SMART.map(s => (
            <PaneRow key={s.id} active={current === s.id} onClick={() => onPick(s.id)} className={row}
              icon={<s.icon size={large ? 18 : 15} className="text-accent-600 dark:text-accent-400" />} label={s.label} count={counts[s.id]} chevron={large} />
          ))}
        </div>
        <div className="space-y-0.5">
          <div className="flex items-center justify-between pl-2.5 pr-1 pb-1">
            <p className="eyebrow">Folders</p>
            <button type="button" onClick={() => onNewFolder(null)}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-meta font-medium text-accent-600 dark:text-accent-400 hover:bg-accent-500/10 transition-colors">
              <Plus size={13} strokeWidth={2.4} /> New
            </button>
          </div>

          {tree.filter(fo => !hidden.has(fo.id)).map(fo => (
            <FolderRow key={fo.id} folder={fo} active={current === fo.id} row={row} large={large}
              count={counts.byFolder[fo.id]} expandable={hasKids.has(fo.id)} open={!collapsed.has(fo.id)}
              onToggle={() => setCollapsed(s => { const x = new Set(s); x.has(fo.id) ? x.delete(fo.id) : x.add(fo.id); return x })}
              onPick={() => onPick(fo.id)} onNewSub={() => onNewFolder(fo.id)} onEdit={() => onEdit(fo)} onDelete={() => onDelete(fo)} />
          ))}
          {tree.length === 0 && (
            <p className="px-2.5 pt-1 text-meta text-gray-400">Group notes into folders like Work, Ideas or Journal. Folders can go inside folders.</p>
          )}
        </div>
      </nav>
    </div>
  )
}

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
      {!!count && <span className="text-meta text-gray-400 tabular-nums">{count}</span>}
      {chevron && <ChevronRight size={16} className="text-gray-300 dark:text-gray-600" />}
    </div>
  )
}

function FolderRow({ folder, active, row, large, count, expandable, open, onToggle, onPick, onNewSub, onEdit, onDelete }) {
  const [menuAt, setMenuAt] = useState(null)
  const menu = close => (
    <>
      <MenuItem onClick={() => { close(); onNewSub() }}>New subfolder</MenuItem>
      <MenuItem onClick={() => { close(); onEdit() }}>Edit / move…</MenuItem>
      <MenuItem danger onClick={() => { close(); onDelete() }}>Delete folder</MenuItem>
    </>
  )
  return (
    <SwipeCard menu={menu}>
      <PaneRow active={active} onClick={onPick} className={row} chevron={large} count={count}
        style={{ paddingLeft: 10 + folder.depth * 14 }}
        icon={
          <>
            <button type="button" aria-label={open ? 'Collapse' : 'Expand'} onClick={e => { e.stopPropagation(); onToggle() }}
              className={clsx('w-4 -ml-1 flex items-center justify-center text-gray-400', !expandable && 'invisible')}>
              <m.span animate={{ rotate: open ? 90 : 0 }} transition={spring.snappy} className="inline-flex"><ChevronRight size={12} /></m.span>
            </button>
            <span className="w-5 h-5 rounded-md flex items-center justify-center text-[13px] shrink-0" style={{ background: (folder.color || '#8B5CF6') + '22' }}>{folder.icon || '📁'}</span>
          </>
        }
        label={folder.name}
      >
        <button type="button" aria-label="Folder actions"
          onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenuAt({ x: r.left, y: r.bottom + 4 }) }}
          className="w-6 h-6 rounded-md flex items-center justify-center text-gray-400 hover:bg-gray-900/5 dark:hover:bg-white/10 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100">
          <Ellipsis size={14} />
        </button>
      </PaneRow>
      <ContextMenu at={menuAt} onClose={() => setMenuAt(null)}>{menuAt ? menu(() => setMenuAt(null)) : null}</ContextMenu>
    </SwipeCard>
  )
}

function MenuItem({ onClick, danger, children }) {
  return (
    <button type="button" role="menuitem" onClick={onClick}
      className={clsx('w-full text-left px-3 py-2 text-body hover:bg-gray-900/5 dark:hover:bg-white/10', danger ? 'text-red-500' : 'text-gray-700 dark:text-gray-200')}>
      {children}
    </button>
  )
}

function ListPane({ sort, setSort, title, folder, notes, loading, trash, selected, folders, actions, query, setQuery, canCreate, onNew, onOpen, onBack }) {
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex items-center gap-1 px-2 h-12 shrink-0">
        {onBack && (
          <Pressable onClick={onBack} aria-label="Back" className="flex items-center text-accent-600 dark:text-accent-400 text-body font-medium h-10 pr-1">
            <ChevronLeft size={22} /> Folders
          </Pressable>
        )}
        <h2 className="flex-1 truncate text-title text-gray-900 dark:text-white px-1">
          {folder?.icon && <span className="mr-1.5">{folder.icon}</span>}{title}
        </h2>
        {!trash && <SortMenu sort={sort} setSort={setSort} />}
        {canCreate && (
          <Pressable onClick={onNew} aria-label="New note" className="w-9 h-9 rounded-lg flex items-center justify-center text-accent-600 dark:text-accent-400 hover:bg-gray-900/5 dark:hover:bg-white/5">
            <Plus size={20} />
          </Pressable>
        )}
      </div>
      <div className="px-3 pb-2 shrink-0">
        <div className="flex items-center gap-2 px-2.5 h-9 rounded-xl bg-gray-900/[0.04] dark:bg-white/5">
          <Search size={14} className="text-gray-400 shrink-0" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search"
            className="flex-1 min-w-0 bg-transparent text-[16px] md:text-body text-gray-900 dark:text-white placeholder-gray-400 outline-none" />
          {query && <button onClick={() => setQuery('')} aria-label="Clear search" className="text-gray-400"><X size={14} /></button>}
        </div>
      </div>
      {trash && <p className="px-4 pb-2 text-meta text-gray-400">Notes in Trash are deleted after {TRASH_DAYS} days.</p>}
      <div className="flex-1 overflow-y-auto px-2 pb-6">
        {loading ? <p className="px-3 py-6 text-meta text-gray-400">Loading…</p>
          : notes.length === 0 ? (
            <p className="px-3 py-10 text-center text-meta text-gray-400">{query ? 'No matches' : trash ? 'Trash is empty' : 'No notes here yet'}</p>
          ) : (
            <ul className="space-y-0.5">
              <AnimatePresence initial={false}>
                {notes.map(note => (
                  <m.li key={note.id} layout="position" transition={spring.snappy}
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
                    <NoteRow note={note} active={note.id === selected} trash={trash} folders={folders} currentFolderId={folder?.id} actions={actions} onOpen={() => onOpen(note.id)} />
                  </m.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
      </div>
    </div>
  )
}

function NoteRow({ note, active, trash, folders, currentFolderId, actions, onOpen }) {
  const dialog = useDialog()
  // Show which folder a note lives in, except inside that same folder.
  const home = note.folder_id && note.folder_id !== currentFolderId ? folders.find(fo => fo.id === note.folder_id) : null
  const [moving, setMoving] = useState(false)
  const preview = note.plain_text.replace(/\s+/g, ' ').trim().slice(0, 120)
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
      <MenuItem onClick={() => { close(); actions.setPinned(note, !note.pinned) }}>{note.pinned ? 'Unpin' : 'Pin'}</MenuItem>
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
          active ? 'bg-accent-500/10 dark:bg-accent-400/15' : 'bg-white dark:bg-gray-950 md:bg-transparent md:dark:bg-transparent hover:bg-gray-900/[0.04] dark:hover:bg-white/5')}>
        <div className="flex items-center gap-1.5">
          {note.pinned && <Pin size={12} className="text-accent-500 shrink-0" fill="currentColor" />}
          <p className="flex-1 truncate text-body font-medium text-gray-900 dark:text-white">{note.title || 'Untitled'}</p>
        </div>
        <p className="mt-0.5 text-meta text-gray-500 dark:text-gray-400 line-clamp-2">
          <span className="text-gray-400 dark:text-gray-500 mr-1.5">{stamp}</span>{preview || 'No text'}
        </p>
        {home && (
          <p className="mt-1 inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded-md text-[11px] text-gray-500 dark:text-gray-400"
            style={{ background: (home.color || '#8B5CF6') + '1f' }}>
            <span>{home.icon || '📁'}</span><span className="truncate">{home.name}</span>
          </p>
        )}
      </div>
    </SwipeCard>
  )
}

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
