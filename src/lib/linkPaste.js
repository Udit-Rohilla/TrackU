// Google Docs-style links: paste a bare URL → a short link ("github.com › org › repo…"),
// then the page's title once it loads. Paste a URL over selected text → that text becomes the link.
const URL_RE = /^(https?:\/\/|www\.)[^\s]+$/i
// Autolink would re-scan our short text and cut the link at "…"; tell it to skip our inserts.
const noAuto = ({ tr }) => { tr.setMeta('preventAutolink', true); return true }

export function shorten(url) {
  try {
    const u = new URL(/^[a-z]+:/i.test(url) ? url : 'https://' + url)
    const host = u.hostname.replace(/^www\./, '')
    const segs = u.pathname.split('/').filter(Boolean)
    const parts = segs.slice(0, 2).map(p => { try { return decodeURIComponent(p).slice(0, 24) } catch { return p.slice(0, 24) } })
    return [host, ...parts].join(' › ') + (segs.length > 2 || u.search ? '…' : '')
  } catch { return url }
}

async function pageTitle(href) {
  try {
    const r = await fetch('/api/title?url=' + encodeURIComponent(href), { signal: AbortSignal.timeout(8000) })
    if (!r.ok) return null
    return (await r.json()).title || null
  } catch { return null }
}

// Swap the short text for the title, if that link is still untouched.
function applyTitle(editor, href, short, title) {
  if (!title || editor.isDestroyed) return
  const { state } = editor
  let found = null
  state.doc.descendants((node, pos) => {
    if (found || !node.isText || node.text !== short) return
    if (node.marks.some(m => m.type.name === 'link' && m.attrs.href === href)) found = { from: pos, to: pos + node.nodeSize, marks: node.marks }
  })
  if (!found) return
  const clean = title.replace(/\s+/g, ' ').trim().slice(0, 80)
  editor.view.dispatch(state.tr.replaceWith(found.from, found.to, state.schema.text(clean, found.marks)).setMeta('preventAutolink', true))
}

/** Insert a short link for `url` at the cursor, then fetch its title. */
export function insertShortLink(editor, url) {
  const href = /^[a-z]+:/i.test(url) ? url : 'https://' + url
  const short = shorten(url)
  editor.chain().focus().command(noAuto)
    .insertContent([{ type: 'text', text: short, marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ' ' }]).run()
  pageTitle(href).then(t => applyTitle(editor, href, short, t))
}

/** editorProps.handlePaste. Tiptap puts the editor on its root element. */
export const linkPasteHandler = (view, event) => {
  const editor = view.dom.editor
  if (!editor) return false
  const cd = event.clipboardData
  const uri = (cd?.getData('text/uri-list') || '').split(/\r?\n/).find(l => l && !l.startsWith('#'))?.trim()
  const plain = cd?.getData('text/plain')?.trim()
  const text = plain && URL_RE.test(plain) ? plain : (!plain || plain === uri) && uri && URL_RE.test(uri) ? uri : null
  if (!text) return false
  const href = /^[a-z]+:/i.test(text) ? text : 'https://' + text
  if (!view.state.selection.empty) { editor.chain().focus().setLink({ href }).run(); return true }
  insertShortLink(editor, text)
  return true
}
