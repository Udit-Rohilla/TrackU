// Note editor pane for pages/NotesPage.jsx: title + Tiptap body, toolbar, pin/trash, autosave.
// Content is saved as Tiptap JSON (notes.content) plus plain_text for list previews and search;
// the iOS app reads the same columns, so keep that format stable.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { TaskList } from '@tiptap/extension-task-list'
import { TaskItem } from '@tiptap/extension-task-item'
import Placeholder from '@tiptap/extension-placeholder'
import { useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import {
  Heading1, Heading2, Bold, Italic, ListChecks, List, Code2, Link2, Pin, Trash2, ChevronLeft, ChevronRight, RotateCcw, PanelLeftClose, PanelLeftOpen,
} from 'lucide-react'
import Pressable from '../ui/Pressable'
import { useNote, keys } from '../../hooks/useNotes'
import LinkBubble from './LinkBubble'
import { linkPasteHandler, insertShortLink } from '../../lib/linkPaste'
import { useDialog } from '../ui/dialogContext'

// Autosave debounce after the last keystroke.
const SAVE_MS = 700

// Rich-text doc editor. Title + Tiptap body, debounced autosave (flushed on
// close / note switch / app backgrounded). Markdown shortcuts come from the
// StarterKit input rules: "# ", "## ", "- ", "1. ", "[ ] ", "```", **bold**.
export default function NoteEditor({ noteId, listNote, actions, onBack, showBack, crumb, listHidden, onToggleList }) {
  const { data: note, isLoading, error } = useNote(noteId)
  if (error) return <Empty text="Couldn't open this note." />
  if (isLoading || !note) return <Empty text="Loading…" />
  return <Editor key={noteId} note={note} listNote={listNote} actions={actions} onBack={onBack} showBack={showBack} crumb={crumb} listHidden={listHidden} onToggleList={onToggleList} />
}

// Centered placeholder text while loading or on error.
function Empty({ text }) {
  return <div className="flex-1 flex items-center justify-center text-meta text-gray-500">{text}</div>
}

// The real editor, mounted once the full note has loaded. `listNote` (from the list cache) is
// preferred for pinned/trashed so realtime changes show without refetching the full note.
function Editor({ note, listNote, actions, onBack, showBack, crumb, listHidden, onToggleList }) {
  const qc = useQueryClient()
  const dialog = useDialog()
  const [title, setTitle] = useState(note.title || '')
  const [status, setStatus] = useState('saved')     // saved | dirty | saving | error
  const pending = useRef({})
  const timer = useRef(null)
  const titleRef = useRef(null)
  const trashed = !!(listNote?.deleted_at ?? note.deleted_at)
  const pinned = listNote?.pinned ?? note.pinned

  // flush: send all queued changes now. Kept in a ref (refreshed every render) so timers and
  // unmount handlers always call the latest version. On failure the patch is re-queued.
  const flush = useRef(null)
  useLayoutEffect(() => { flush.current = async () => {
    clearTimeout(timer.current)
    const patch = pending.current
    if (!Object.keys(patch).length) return
    pending.current = {}
    setStatus('saving')
    qc.setQueryData(keys.note(note.id), old => old ? { ...old, ...patch } : old)
    const ok = await actions.update(note.id, patch, { quiet: true })
    if (!ok) { pending.current = { ...patch, ...pending.current }; setStatus('error'); return }
    setStatus(Object.keys(pending.current).length ? 'dirty' : 'saved')
  } })
  // Merge a change into the pending patch and restart the debounce timer.
  const queue = patch => {
    pending.current = { ...pending.current, ...patch }
    setStatus('dirty')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => flush.current(), SAVE_MS)
  }

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, linkOnPaste: false, defaultProtocol: 'https' },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: 'Start writing…  (# heading, [ ] checklist, ``` code)' }),
    ],
    content: note.content || '',
    editable: !trashed,
    immediatelyRender: true,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { class: 'note-prose focus:outline-none min-h-[50vh] pb-24' }, handlePaste: linkPasteHandler },
    // Only real edits save (opening a note must not bump its 'last edited' time).
    onUpdate: ({ editor, transaction }) => transaction?.docChanged && queue({ content: editor.getJSON(), plain_text: editor.getText({ blockSeparator: '\n' }).slice(0, 20000) }),
  })

  // emitUpdate=false: toggling editable isn't an edit.
  useEffect(() => { if (editor && editor.isEditable === trashed) editor.setEditable(!trashed, false) }, [editor, trashed])

  // New, empty note → cursor in the title.
  useEffect(() => { if (!note.title && !note.plain_text && !trashed) titleRef.current?.focus() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Save before leaving: unmount (note switch / back), tab hidden, page closing.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flush.current() }
    const onUnload = () => flush.current()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onUnload)
    const id = note.id
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onUnload)
      // Leaving a brand-new note with nothing typed deletes it.
      flush.current().then(() => actions.discardIfEmpty(id))
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Add / edit / remove a link via the prompt dialog. An empty URL removes the link.
  async function setLink() {
    const prev = editor.getAttributes('link').href || ''
    const { from, to } = editor.state.selection
    const url = await dialog.prompt({
      title: prev ? 'Edit link' : 'Add link',
      message: prev || from !== to ? null : 'Select some text first to turn it into a link, or paste a URL to insert it.',
      value: prev, placeholder: 'https://example.com', inputMode: 'url', confirmLabel: prev ? 'Save' : 'Add link',
    })
    if (url === null) return
    // No text selected and not inside a link → insert the URL itself as the link text.
    if (url.trim() && !prev && from === to) {
      insertShortLink(editor, url.trim())
      return
    }
    if (!url.trim()) editor.chain().focus().extendMarkRange('link').unsetLink().run()
    else editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run()
  }

  const tools = editor ? [
    { icon: Heading1, label: 'Heading', on: editor.isActive('heading', { level: 1 }), run: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
    { icon: Heading2, label: 'Subheading', on: editor.isActive('heading', { level: 2 }), run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { icon: Bold, label: 'Bold', on: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
    { icon: Italic, label: 'Italic', on: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
    { icon: ListChecks, label: 'Checklist', on: editor.isActive('taskList'), run: () => editor.chain().focus().toggleTaskList().run() },
    { icon: List, label: 'Bullets', on: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
    { icon: Code2, label: 'Code block', on: editor.isActive('codeBlock'), run: () => editor.chain().focus().toggleCodeBlock().run() },
    { icon: Link2, label: 'Link', on: editor.isActive('link'), run: setLink },
  ] : []

  const statusText = { saved: 'Saved', dirty: 'Saving…', saving: 'Saving…', error: 'Offline — will retry' }[status]
  useEffect(() => {
    if (status !== 'error') return
    // After a failed save, retry every 4 s until it succeeds.
    const t = setTimeout(() => flush.current(), 4000)
    return () => clearTimeout(t)
  }, [status])

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Top bar */}
      <div className="flex items-center gap-1 px-2 md:px-4 h-12 md:h-14 border-b border-gray-100 dark:border-white/[0.06] shrink-0">
        {onToggleList && (
          <button type="button" onClick={onToggleList} title={listHidden ? 'Show list (⌘\\)' : 'Hide list (⌘\\)'} aria-label={listHidden ? 'Show list' : 'Hide list'}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-500 hover:text-gray-900 dark:hover:text-white hover:bg-gray-900/5 dark:hover:bg-white/5">
            {listHidden ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        )}
        {crumb !== undefined && (
          <span className="hidden md:flex items-center gap-1 min-w-0 text-meta text-gray-500 pl-1">
            {crumb ? <><span>{crumb.icon || '📁'}</span><span className="truncate max-w-[10rem]">{crumb.name}</span></> : <span>Notes</span>}
            <ChevronRight size={12} className="shrink-0" />
            <span className="truncate max-w-[16rem] font-medium text-gray-900 dark:text-white">{title || 'Untitled'}</span>
          </span>
        )}
        {showBack && (
          <Pressable onClick={onBack} className="flex items-center text-accent-600 dark:text-accent-400 text-body font-medium pr-2 h-10" aria-label="Back">
            <ChevronLeft size={22} /> Notes
          </Pressable>
        )}
        <span className={clsx('text-meta mr-auto pl-1', crumb !== undefined && 'md:ml-auto md:mr-2', status === 'error' ? 'text-red-500' : 'text-gray-500')} aria-live="polite">{trashed ? 'In Trash' : statusText}</span>
        {trashed ? (
          <Pressable onClick={() => actions.restore(listNote || note)} className="flex items-center gap-1.5 px-2.5 h-9 rounded-lg text-body text-accent-600 dark:text-accent-400 hover:bg-gray-900/5 dark:hover:bg-white/5">
            <RotateCcw size={15} /> Restore
          </Pressable>
        ) : (
          <>
            <Pressable onClick={() => actions.setPinned(listNote || note, !pinned)} aria-label={pinned ? 'Unpin' : 'Pin'} aria-pressed={pinned}
              className={clsx('w-9 h-9 rounded-lg flex items-center justify-center hover:bg-gray-900/5 dark:hover:bg-white/5', pinned ? 'text-accent-600 dark:text-accent-400' : 'text-gray-500')}>
              <Pin size={16} fill={pinned ? 'currentColor' : 'none'} />
            </Pressable>
            <Pressable onClick={async () => { await flush.current(); if (await actions.trash(listNote || note)) onBack?.() }} aria-label="Move to Trash"
              className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-500 hover:text-red-500 hover:bg-gray-900/5 dark:hover:bg-white/5">
              <Trash2 size={16} />
            </Pressable>
          </>
        )}
      </div>

      {!trashed && (
        <div className="flex items-center gap-0.5 px-2 md:px-4 py-1 border-b border-gray-900/5 dark:border-white/5 overflow-x-auto shrink-0" role="toolbar" aria-label="Formatting">
          {tools.map(t => (
            <button key={t.label} type="button" title={t.label} aria-label={t.label} aria-pressed={t.on}
              onMouseDown={e => e.preventDefault()} onClick={t.run}
              className={clsx('w-9 h-9 shrink-0 rounded-lg flex items-center justify-center transition-colors',
                t.on ? 'bg-accent-500/10 text-accent-600 dark:text-accent-400' : 'text-gray-500 hover:bg-gray-900/5 dark:hover:bg-white/5')}>
              <t.icon size={16} />
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[640px] mx-auto px-5 md:px-8 pt-5 md:pt-8">
          <input
            ref={titleRef}
            value={title}
            readOnly={trashed}
            onChange={e => { setTitle(e.target.value); queue({ title: e.target.value }) }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); editor?.commands.focus('start') } }}
            placeholder="Title"
            className="w-full bg-transparent text-display !text-[26px] md:!text-[28px] text-gray-900 dark:text-white placeholder-gray-300 dark:placeholder-gray-600 outline-none mb-3"
          />
          <EditorContent editor={editor} />
          <LinkBubble editor={editor} onEdit={setLink} />
        </div>
      </div>
    </div>
  )
}
