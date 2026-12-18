// Offline clipboard regression tests. No database or browser session is opened.
import assert from 'node:assert/strict'
import test from 'node:test'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { DOMParser } from '@tiptap/pm/model'
import { TableMap } from '@tiptap/pm/tables'
import { noteTables } from '../src/lib/noteTables.js'
import { docToHtml, docToPlain, splitTitlePaste, textToNodes } from '../src/lib/noteText.js'

const schema = getSchema([StarterKit, ...noteTables])

// A minimal tree for ProseMirror's real DOM parser, including clipboard text nodes.
function element(tag, ...children) {
  const childNodes = children.map(c => typeof c === 'string'
    ? { nodeType: 3, nodeName: '#text', nodeValue: c, textContent: c } : c)
  const node = {
    nodeType: 1, tagName: tag.toUpperCase(), nodeName: tag.toUpperCase(),
    querySelector: () => null, getAttribute: () => null, hasAttribute: () => false, style: { length: 0 },
    childNodes, firstChild: childNodes[0], matches: selector => selector === tag,
  }
  childNodes.forEach((child, i) => Object.assign(child, {
    parentNode: node, nextSibling: childNodes[i + 1], previousSibling: childNodes[i - 1],
  }))
  return node
}

test('Claude-style 17-row paste keeps header, inline formatting and following list after reopening', () => {
  const rows = Array.from({length: 17}, (_, i) =>
    element('tr', element('td', String(i + 1)), element('td', 'Before'),
      element('td', element('strong', 'After'), ' ', element('em', 'detail'))))
  const table = element('table',
    element('thead', element('tr', ...['#', 'Current', 'Corrected'].map(t => element('th', t)))),
    element('tbody', ...rows))
  const dom = element('div', element('p', 'Intro'), table, element('ol', element('li', 'Rule')))
  const parsed = DOMParser.fromSchema(schema).parse(dom)
  const reopened = schema.nodeFromJSON(JSON.parse(JSON.stringify(parsed)))
  reopened.check()
  const map = TableMap.get(reopened.child(1))
  assert.deepEqual([map.width, map.height, map.problems], [3, 18, null])
  const html = docToHtml(reopened.toJSON())
  assert.match(html, /<th><p>Current<\/p><\/th>/)
  assert.equal(html.split('<strong>After<\/strong> <em>detail<\/em>').length, 18)
  assert.match(html, /<\/table><ol><li><p>Rule/)
  assert.match(docToPlain(reopened.toJSON()), /17\tBefore\tAfter detail\n1\. Rule/)
})

test('plain tables preserve the first row, empty cells and adjacent blocks', () => {
  for (const text of ['A\tB\tC\n1\t\t3', '| A | B | C |\n| --- | --- | --- |\n| 1 | | 3 |']) {
    const split = splitTitlePaste(text)
    assert.equal(split.title, '')
    const doc = schema.nodeFromJSON({ type: 'doc', content: textToNodes(split.body) })
    doc.check()
    assert.equal(docToPlain(doc.toJSON()), 'A\tB\tC\n1\t\t3')
    assert.deepEqual(textToNodes('Intro\n'+text+'\n1. Rule').map(n => n.type), ['paragraph','table','orderedList'])
  }
  assert.deepEqual(textToNodes('A | B\nordinary text').map(n => n.type), ['paragraph','paragraph'])
})
