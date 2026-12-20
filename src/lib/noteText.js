// Notes ⇄ clipboard: "Copy all text", Share, and pasting a whole note into the title.
// Notes are Tiptap JSON (notes.content). Copying writes two versions to the clipboard:
//  - text/html  → pasting into a note (here, the iPhone app, Docs, Notion…) keeps headings,
//                 numbered/bullet lists, checklists and links;
//  - text/plain → readable anywhere: "1." / "-" / "- [ ]" markers and full URLs.
// The iPhone app mirrors this in NoteExport.swift and editor/main.js; keep them in step.

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const SAFE_HREF = /^(https?:|mailto:|tel:)/i

// ── Tiptap JSON → plain text with list markers ────────────────
function inlineText(nodes) {
  return (nodes || []).map(n => {
    if (n.type === 'hardBreak') return '\n'
    if (n.type !== 'text') return inlineText(n.content)
    const link = n.marks?.find(m => m.type === 'link')?.attrs?.href
    // A short link ("github.com › org…") or a title: keep the real URL next to it.
    return link && link !== n.text ? `${n.text} (${link})` : n.text
  }).join('')
}
/** The note body as readable plain text (Markdown-style markers, no ** or #). */
export function docToPlain(doc, depth = 0) {
  const ind = '    '.repeat(depth)
  const out = []
  for (const n of doc?.content || []) {
    switch (n.type) {
      case 'paragraph': case 'heading': out.push(ind + inlineText(n.content)); break
      case 'blockquote': out.push(docToPlain(n, depth).split('\n').map(l => '> ' + l).join('\n')); break
      case 'codeBlock': out.push(inlineText(n.content)); break
      case 'horizontalRule': out.push(ind + '---'); break
      case 'table':
        for (const row of n.content || []) {
          out.push((row.content || []).map(cell => docToPlain(cell, 0).replace(/\n/g, ' ')).join('\t'))
        }
        break
      case 'bulletList': case 'orderedList': case 'taskList':
        (n.content || []).forEach((li, i) => {
          const mark = n.type === 'orderedList' ? `${(n.attrs?.start || 1) + i}.` : n.type === 'taskList' ? (li.attrs?.checked ? '- [x]' : '- [ ]') : '-'
          const [first, ...rest] = li.content || []
          out.push(`${ind}${mark} ${first ? inlineText(first.content) : ''}`)
          for (const r of rest) out.push(docToPlain({ content: [r] }, depth + 1))
        })
        break
      default: if (n.content) out.push(docToPlain(n, depth))
    }
  }
  return out.join('\n')
}

function safeSpan(attrs, key) {
  const value = attrs?.[key]
  return Number.isInteger(value) && value > 1 && value <= 100 ? ` ${key}="${value}"` : ''
}

// ── Tiptap JSON → HTML (what Tiptap itself parses back) ──────
function inlineHtml(nodes) {
  return (nodes || []).map(n => {
    if (n.type === 'hardBreak') return '<br>'
    if (n.type !== 'text') return inlineHtml(n.content)
    let t = esc(n.text)
    for (const m of n.marks || []) {
      if (m.type === 'bold') t = `<strong>${t}</strong>`
      else if (m.type === 'italic') t = `<em>${t}</em>`
      else if (m.type === 'strike') t = `<s>${t}</s>`
      else if (m.type === 'code') t = `<code>${t}</code>`
      else if (m.type === 'link' && SAFE_HREF.test(m.attrs?.href || '')) t = `<a href="${esc(m.attrs.href)}">${t}</a>`
    }
    return t
  }).join('')
}
/** The note body as HTML. Checklists use Tiptap's own markup so they paste back as checklists. */
export function docToHtml(doc) {
  return (doc?.content || []).map(n => {
    switch (n.type) {
      case 'paragraph': return `<p>${inlineHtml(n.content)}</p>`
      case 'heading': { const l = n.attrs?.level || 1; return `<h${l}>${inlineHtml(n.content)}</h${l}>` }
      case 'blockquote': return `<blockquote>${docToHtml(n)}</blockquote>`
      case 'codeBlock': return `<pre><code>${esc((n.content || []).map(c => c.text || '').join(''))}</code></pre>`
      case 'horizontalRule': return '<hr>'
      case 'bulletList': return `<ul>${(n.content || []).map(li => `<li>${docToHtml(li)}</li>`).join('')}</ul>`
      case 'orderedList': return `<ol${n.attrs?.start > 1 ? ` start="${n.attrs.start}"` : ''}>${(n.content || []).map(li => `<li>${docToHtml(li)}</li>`).join('')}</ol>`
      case 'taskList': return `<ul data-type="taskList">${(n.content || []).map(li =>
        `<li data-type="taskItem" data-checked="${li.attrs?.checked ? 'true' : 'false'}">${docToHtml(li)}</li>`).join('')}</ul>`
      case 'table': return `<table><tbody>${(n.content || []).map(row => `<tr>${(row.content || []).map(cell => {
        const tag = cell.type === 'tableHeader' ? 'th' : 'td'
        return `<${tag}${safeSpan(cell.attrs, 'colspan')}${safeSpan(cell.attrs, 'rowspan')}>${docToHtml(cell)}</${tag}>`
      }).join('')}</tr>`).join('')}</tbody></table>`
      default: return n.content ? docToHtml(n) : ''
    }
  }).join('')
}

/** Title, blank line, body: the plain-text version of a whole note. */
export function noteToText(title, doc, fallbackPlain = '') {
  const body = doc ? docToPlain(doc) : fallbackPlain
  return [String(title || '').trim(), String(body || '').trim()].filter(Boolean).join('\n\n')
}

/**
 * Copy a whole note (title + body) as HTML and plain text. `doc` is the Tiptap JSON;
 * pass `fallbackPlain` (notes.plain_text) when the content isn't loaded. Returns true when it worked.
 */
export async function copyNote(title, doc, fallbackPlain = '') {
  const text = noteToText(title, doc, fallbackPlain)
  try {
    if (doc && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const html = (title?.trim() ? `<h1>${esc(title.trim())}</h1>` : '') + docToHtml(doc)
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      })])
      return true
    }
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try { await navigator.clipboard.writeText(text); return true } catch { return false }
  }
}

// ── Pasting a whole note into the title ───────────────────────
const URL_RE = /https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/g
// One line of text → text nodes, with URLs turned into links.
function linkified(t) {
  const out = []
  let last = 0
  for (const m of t.matchAll(URL_RE)) {
    if (m.index > last) out.push({ type: 'text', text: t.slice(last, m.index) })
    out.push({ type: 'text', text: m[0], marks: [{ type: 'link', attrs: { href: m[0] } }] })
    last = m.index + m[0].length
  }
  if (last < t.length) out.push({ type: 'text', text: t.slice(last) })
  return out
}

/**
 * Plain text → Tiptap nodes: paragraphs, bullet lists, numbered lists and checklists, with URLs as links.
 * Understands what Apple Notes and Markdown copy: "•", "-", "*", "1.", "- [ ]", "[x]", "☐", "☑".
 * Blank lines only separate paragraphs (they don't become empty paragraphs).
 */
export function textToNodes(text) {
  const para = t => { const c = linkified(t); return c.length ? { type: 'paragraph', content: c } : { type: 'paragraph' } }
  // Every cell needs a paragraph, even if the clipboard left it empty.
  const tableCell = (value, header = false) => ({
    type: header ? 'tableHeader' : 'tableCell',
    content: [para(value.trim())],
  })
  // A pipe in ordinary prose is only structural when a delimiter line follows.
  const pipeCells = line => {
    const trimmed = line.trim()
    if (!trimmed.includes('|')) return null
    const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|').map(s => s.trim())
    return cells.length >= 2 ? cells : null
  }
  const isPipeDelimiter = cells => cells?.every(cell => /^:?-{3,}:?$/.test(cell))
  // Require either a Markdown separator or multiple compatible tab-separated rows.
  const tableAt = (lines, index) => {
    const header = pipeCells(lines[index])
    const delimiter = pipeCells(lines[index + 1] || '')
    if (header && delimiter && delimiter.length === header.length && isPipeDelimiter(delimiter)) {
      const rows = [{ type: 'tableRow', content: header.map(cell => tableCell(cell, true)) }]
      let end = index + 2
      while (end < lines.length) {
        const cells = pipeCells(lines[end])
        if (!cells || cells.length !== header.length) break
        rows.push({ type: 'tableRow', content: cells.map(cell => tableCell(cell)) })
        end++
      }
      return { node: { type: 'table', content: rows }, end }
    }

    const tsvCells = line => line.includes('\t') ? line.split('\t') : null
    const firstRow = tsvCells(lines[index])
    if (!firstRow || firstRow.length < 2 || !firstRow[0].trim()) return null
    let end = index
    const rows = []
    while (end < lines.length) {
      const cells = tsvCells(lines[end])
      if (!cells || cells.length !== firstRow.length || !lines[end].trim()) break
      rows.push({ type: 'tableRow', content: cells.map(cell => tableCell(cell)) })
      end++
    }
    return rows.length >= 2 ? { node: { type: 'table', content: rows }, end } : null
  }
  const out = []
  let list = null
  const lines = String(text).replace(/\r/g, '').split('\n')
  for (let i = 0; i < lines.length;) {
    const table = tableAt(lines, i)
    if (table) {
      list = null
      out.push(table.node)
      i = table.end
      continue
    }
    const raw = lines[i++]
    const line = raw.replace(/\t/g, '  ')
    let m, kind, item
    if ((m = line.match(/^\s*(?:[-*•◦▪]\s*)?\[( |x|X)\]\s+(.*)$/)) || (m = line.match(/^\s*([☐☑✓✔])\s*(.*)$/))) {
      kind = 'taskList'; item = { type: 'taskItem', attrs: { checked: /x|☑|✓|✔/i.test(m[1]) }, content: [para(m[2])] }
    } else if ((m = line.match(/^\s*[-*•◦▪]\s+(.*)$/))) {
      kind = 'bulletList'; item = { type: 'listItem', content: [para(m[1])] }
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      kind = 'orderedList'; item = { type: 'listItem', content: [para(m[1])] }
    }
    if (kind) {
      if (!list || list.type !== kind) { list = { type: kind, content: [] }; out.push(list) }
      list.content.push(item)
    } else if (line.trim()) {
      list = null
      out.push(para(line))
    } else {
      list = null   // blank line: ends a list, adds nothing
    }
  }
  return out
}

/**
 * Splits pasted text for the title field: the first non-empty line becomes the title,
 * everything after it is the body. Returns null for single-line text (paste normally).
 */
export function splitTitlePaste(text) {
  const lines = String(text).replace(/\r/g, '').split('\n')
  const first = lines.findIndex(l => l.trim())
  if (first === -1 || !lines.slice(first + 1).some(l => l.trim())) return null
  // A standalone table is body content, so don't promote its header row to the title.
  const parsed = textToNodes(lines.slice(first).join('\n'))
  if (parsed[0]?.type === 'table') return { title: '', body: lines.slice(first).join('\n') }
  return { title: lines[first].trim(), body: lines.slice(first + 1).join('\n').replace(/^\n+|\n+$/g, '') }
}

/**
 * Same split for pasted HTML (a note copied from TrackU, Docs, Notion…): the first block's text is
 * the title, the remaining HTML is the body, so lists and links survive. Returns null when there's
 * only one block.
 */
export function splitTitleHtml(html) {
  if (!html || typeof DOMParser === 'undefined') return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('meta, style, script, title').forEach(el => el.remove())
  // Copies from some apps wrap everything in one <div>/<span>; step into single wrappers.
  let root = doc.body
  while (root.children.length === 1 && ![...root.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && /^(DIV|SPAN|SECTION|ARTICLE|B)$/.test(root.firstElementChild.tagName) && !root.firstElementChild.matches('[data-type]')) root = root.firstElementChild
  // Ignore clipboard fragment markers. Never turn an entire table into the note title.
  const blocks = [...root.childNodes].filter(n => n.nodeType !== 8 &&
    ((n.textContent || '').trim() || n.nodeName === 'HR' || n.nodeName === 'TABLE'))
  const firstBlock = blocks[0]
  if (firstBlock?.nodeName === 'TABLE' || firstBlock?.querySelector?.('table')) {
    return { title: '', bodyHtml: root.innerHTML }
  }
  if (blocks.length < 2) return null
  const first = blocks[0]
  // A list as the first block has no title line: use its first item and keep the rest of the list.
  if (/^(UL|OL)$/.test(first.nodeName)) {
    const li = first.querySelector('li')
    const title = (li?.textContent || '').trim()
    li?.remove()
    return { title, bodyHtml: [...root.childNodes].map(n => n.outerHTML ?? n.textContent).join('') }
  }
  const title = (first.textContent || '').replace(/\s+/g, ' ').trim()
  first.remove()
  return { title, bodyHtml: [...root.childNodes].map(n => n.outerHTML ?? esc(n.textContent)).join('') }
}

/**
 * editorProps.handlePaste helper: multi-line plain text with no HTML (e.g. copied from a text
 * field or a chat) is rebuilt into lists, checklists and links instead of flat lines.
 * Returns false to let the editor's normal paste run.
 */
export function plainListPaste(view, event) {
  const editor = view.dom.editor
  const cd = event.clipboardData
  if (!editor || !cd || cd.getData('text/html')) return false
  const text = cd.getData('text/plain')
  if (!text || text.split('\n').filter(l => l.trim()).length < 2) return false
  const nodes = textToNodes(text)
  if (!nodes.length) return false
  editor.chain().focus().insertContent(nodes).run()
  return true
}
