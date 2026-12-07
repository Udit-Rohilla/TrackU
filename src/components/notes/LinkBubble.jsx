// Link hover card for the Tiptap editor (rendered by components/notes/NoteEditor.jsx), portalled to <body>.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import { Copy, ExternalLink, Pencil, Unlink } from 'lucide-react'
import { popover } from '../../lib/motion'

// Google Docs-style link card: hover a link (or put the cursor in it / tap it on
// iPhone) → a small card under it shows the URL. Click the URL to open it in a new
// tab; Edit / Remove change it. ⌘/Ctrl-click a link opens it directly.
// Only these schemes are ever opened; anything else (e.g. javascript:) is shown but not clickable.
const SAFE = /^(https?:|mailto:|tel:)/i
const safeHref = href => (SAFE.test(href || '') ? href : null)

// Props: editor (Tiptap instance), onEdit() opens the link prompt after the link is selected.
export default function LinkBubble({ editor, onEdit }) {
  const [at, setAt] = useState(null)          // { href, x, y, a }
  const hoverTimer = useRef(null)
  const overBubble = useRef(false)

  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const show = a => {
      clearTimeout(hoverTimer.current)
      const r = a.getBoundingClientRect()
      setAt({ href: a.getAttribute('href'), x: r.left, y: r.bottom + 6, a })
    }
    const hideSoon = () => {
      clearTimeout(hoverTimer.current)
      hoverTimer.current = setTimeout(() => { if (!overBubble.current) setAt(null) }, 250)
    }

    // Hover (mouse only — touch uses the cursor path below).
    const onOver = e => { const a = e.target.closest?.('a'); if (a && dom.contains(a)) show(a) }
    const onOut = e => { if (e.target.closest?.('a') && !e.relatedTarget?.closest?.('a')) hideSoon() }

    // Cursor inside a link (click, tap, arrow keys) keeps the card up.
    const onSel = () => {
      const { from, empty } = editor.state.selection
      if (!empty || !editor.isActive('link')) { if (!overBubble.current) hideSoon(); return }
      const node = editor.view.domAtPos(from).node
      const a = (node.nodeType === 3 ? node.parentElement : node)?.closest?.('a')
      if (a) show(a)
    }

    // ⌘/Ctrl-click opens; in a read-only note a plain click opens.
    const onClick = e => {
      const a = e.target.closest?.('a')
      if (!a || !dom.contains(a)) return
      if (e.metaKey || e.ctrlKey || !editor.isEditable) {
        e.preventDefault()
        const href = safeHref(a.getAttribute('href'))
        if (href) window.open(href, '_blank', 'noopener,noreferrer')
      }
    }
    const onScroll = () => setAt(null)

    dom.addEventListener('mouseover', onOver)
    dom.addEventListener('mouseout', onOut)
    dom.addEventListener('click', onClick)
    window.addEventListener('scroll', onScroll, true)
    editor.on('selectionUpdate', onSel)
    editor.on('blur', hideSoon)
    return () => {
      clearTimeout(hoverTimer.current)
      dom.removeEventListener('mouseover', onOver)
      dom.removeEventListener('mouseout', onOut)
      dom.removeEventListener('click', onClick)
      window.removeEventListener('scroll', onScroll, true)
      editor.off('selectionUpdate', onSel)
      editor.off('blur', hideSoon)
    }
  }, [editor])

  const href = at && safeHref(at.href)
  const left = at ? Math.max(8, Math.min(at.x, window.innerWidth - 300)) : 0

  return createPortal(
    <AnimatePresence>
      {at && (
        <m.div
          key="link-bubble"
          role="dialog" aria-label="Link"
          initial={popover.initial} animate={popover.animate} exit={popover.exit}
          style={{ left, top: at.y, transformOrigin: 'top left' }}
          onMouseEnter={() => { overBubble.current = true; clearTimeout(hoverTimer.current) }}
          onMouseLeave={() => { overBubble.current = false; setAt(null) }}
          onMouseDown={e => e.preventDefault()}   // keep the editor's selection
          className="fixed z-[70] flex items-center gap-1 max-w-[292px] pl-3 pr-1 py-1 rounded-xl bg-white/95 dark:bg-gray-900/95 backdrop-blur shadow-xl ring-1 ring-black/10 dark:ring-white/10"
        >
          {href ? (
            <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => setAt(null)}
              className="flex items-center gap-1.5 min-w-0 text-meta text-accent-600 dark:text-accent-400 hover:underline">
              <ExternalLink size={13} className="shrink-0" />
              <span className="truncate">{at.href.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>
            </a>
          ) : (
            <span className="text-meta text-gray-500 truncate">Unsupported link</span>
          )}
          <span className="w-px h-4 bg-gray-200 dark:bg-white/10 mx-1 shrink-0" />
          <button type="button" aria-label="Copy link" title="Copy link"
            onClick={() => { navigator.clipboard?.writeText(at.href); setAt(null) }}
            className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-900/5 dark:hover:bg-white/10"><Copy size={14} /></button>
          {editor.isEditable && (
            <>
              <span className="w-px h-4 bg-gray-200 dark:bg-white/10 mx-1 shrink-0" />
              <button type="button" aria-label="Edit link" title="Edit link"
                onClick={() => { const a = at.a; setAt(null); selectLink(editor, a); onEdit() }}
                className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-900/5 dark:hover:bg-white/10"><Pencil size={14} /></button>
              <button type="button" aria-label="Remove link" title="Remove link"
                onClick={() => { const a = at.a; setAt(null); selectLink(editor, a); editor.chain().focus().extendMarkRange('link').unsetLink().run() }}
                className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-900/5 dark:hover:bg-white/10"><Unlink size={14} /></button>
            </>
          )}
        </m.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

// Put the cursor inside the hovered link so edit/remove act on that link.
function selectLink(editor, a) {
  try {
    const pos = editor.view.posAtDOM(a, 0)
    editor.chain().focus().setTextSelection(pos + 1).run()
  } catch { /* link already gone */ }
}
