// Plain-text helpers for notes, shared by the Notes list and the editor (same behaviour as the iPhone app).

/** Title, blank line, body: what "Copy all text" puts on the clipboard. */
export function noteToText(title, body) {
  return [String(title || '').trim(), String(body || '').trim()].filter(Boolean).join('\n\n')
}

/** Copy a note to the clipboard. Returns true when it worked. */
export async function copyNote(title, body) {
  try { await navigator.clipboard.writeText(noteToText(title, body)); return true } catch { return false }
}

/**
 * Plain text → Tiptap nodes: paragraphs, bullet lists, numbered lists and checklists.
 * Understands what Apple Notes and Markdown copy: "•", "-", "*", "1.", "- [ ]", "[x]", "☐", "☑".
 * Used when a whole note is pasted into the title field (the rest goes to the body).
 */
export function textToNodes(text) {
  const para = t => (t ? { type: 'paragraph', content: [{ type: 'text', text: t }] } : { type: 'paragraph' })
  const out = []
  let list = null
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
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
    } else {
      list = null
      out.push(para(line.trim() ? line : ''))
    }
  }
  // Drop trailing empty paragraphs.
  while (out.length && out[out.length - 1].type === 'paragraph' && !out[out.length - 1].content) out.pop()
  return out
}

/**
 * Splits pasted text for the title field: the first non-empty line becomes the title,
 * everything after it is the body. Returns null for single-line text (paste normally).
 */
export function splitTitlePaste(text) {
  const lines = String(text).replace(/\r/g, '').split('\n')
  if (lines.length < 2) return null
  const first = lines.findIndex(l => l.trim())
  if (first === -1) return null
  return { title: lines[first].trim(), body: lines.slice(first + 1).join('\n').replace(/^\n+|\n+$/g, '') }
}
