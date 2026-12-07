import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { TaskList } from '@tiptap/extension-task-list'
import { TaskItem } from '@tiptap/extension-task-item'
import Placeholder from '@tiptap/extension-placeholder'

// Rich-text task description (same editor as Notes, lazy-loaded with it).
// Stored as HTML in tasks.notes; old plain-text notes are shown as paragraphs.
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const toHtml = v => !v ? '' : /^\s*</.test(v) ? v : v.split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')

// Tiptap editor for a task description. Props: value (HTML or old plain text),
// onSave(html | null), called on blur and on unmount only when the text changed.
export default function DescriptionEditor({ value, onSave }) {
  const [initial] = useState(() => toHtml(value))
  const last = useRef(initial)
  const save = useRef(onSave)
  useLayoutEffect(() => { save.current = onSave })
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: true, autolink: true, defaultProtocol: 'https' } }),
      TaskList, TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: 'Add a description…  (## heading, [ ] checklist, links)' }),
    ],
    content: initial,
    editorProps: { attributes: { class: 'note-prose note-prose-sm focus:outline-none min-h-[88px]' } },
    onBlur: ({ editor }) => {
      const html = editor.isEmpty ? '' : editor.getHTML()
      if (html !== last.current) { last.current = html; save.current(html || null) }
    },
  })
  // Save if the window closes while typing.
  useEffect(() => () => {
    if (!editor || editor.isDestroyed) return
    const html = editor.isEmpty ? '' : editor.getHTML()
    if (html !== last.current) save.current(html || null)
  }, [editor])
  return (
    <div className="rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-4 py-3 focus-within:border-accent-400 transition-colors">
      <EditorContent editor={editor} />
    </div>
  )
}
