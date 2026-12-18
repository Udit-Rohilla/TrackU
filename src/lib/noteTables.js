// Shared editable table schema for web and the bundled iPhone notes editor.
// Store structured cells, never raw clipboard HTML or third-party styles.
import { Node } from '@tiptap/core'
import { tableEditing } from '@tiptap/pm/tables'

const roles = { table: 'table', tableRow: 'row', tableCell: 'cell', tableHeader: 'header_cell' }

// Keep merged cells while rejecting invalid or excessively large clipboard spans.
function span(name) {
  return {
    default: 1,
    parseHTML(element) {
      const value = Number(element.getAttribute(name))
      return Number.isInteger(value) && value > 0 && value <= 100 ? value : 1
    },
    renderHTML: attrs => attrs[name] > 1 ? { [name]: attrs[name] } : {},
  }
}

// Native th and td may contain bare text, paragraphs, lists and inline marks.
function cell(name, tag) {
  return Node.create({
    name, content: 'block+', isolating: true,
    addAttributes: () => ({
      colspan: span('colspan'), rowspan: span('rowspan'),
      colwidth: { default: null, rendered: false, parseHTML: () => null },
    }),
    parseHTML: () => [{ tag }],
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  })
}

// The wrapper scrolls independently on small screens. Only tbody is editable content.
export const noteTables = [
  Node.create({
    name: 'table', group: 'block', content: 'tableRow+', isolating: true,
    extendNodeSchema: node => roles[node.name] ? { tableRole: roles[node.name] } : {},
    parseHTML: () => [{ tag: 'table' }],
    renderHTML: () => ['div', { class: 'note-table' }, ['table', ['tbody', 0]]],
    addProseMirrorPlugins: () => [tableEditing()],
  }),
  Node.create({
    name: 'tableRow', content: '(tableCell | tableHeader)*',
    parseHTML: () => [{ tag: 'tr' }],
    renderHTML: () => ['tr', 0],
  }),
  cell('tableCell', 'td'),
  cell('tableHeader', 'th'),
]
