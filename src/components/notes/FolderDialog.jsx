// Folder create/edit sheet for pages/NotesPage.jsx. Folders live in note_folders (parent_id makes the tree).
import { useEffect, useRef, useState } from 'react'
import * as m from 'motion/react-m'
import clsx from 'clsx'
import { spring, backdrop } from '../../lib/motion'
import { descendantIds, flatten } from '../../hooks/useNotes'

const ICONS = ['📁', '💼', '🏠', '📚', '💡', '🎬', '🛍️', '✈️', '🧠', '📝', '🎯', '💰', '🧪', '🎨', '❤️', '⭐']
const COLORS = ['#8B5CF6', '#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#EC4899', '#6B7280']

// Create / edit a folder: name, emoji, colour, parent (move).
// Props: folder (edit mode; omit to create), folders (all, for the parent picker), defaultParent,
// onSave(fields) with { name, icon, color, parent_id }, onClose().
export default function FolderDialog({ folder, folders, defaultParent, onSave, onClose }) {
  const [name, setName] = useState(folder?.name ?? '')
  const [icon, setIcon] = useState(folder?.icon ?? '📁')
  const [color, setColor] = useState(folder?.color ?? COLORS[0])
  const [parent, setParent] = useState(folder ? folder.parent_id ?? '' : defaultParent ?? '')
  const inputRef = useRef(null)
  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select() }, [])
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  // Can't move a folder into itself or its own subfolders.
  const blocked = folder ? new Set(descendantIds(folders, folder.id)) : new Set()
  const options = flatten(folders).filter(f => !blocked.has(f.id))

  function submit(e) {
    e.preventDefault()
    onSave({ name: name.trim() || 'Untitled folder', icon, color, parent_id: parent || null })
    onClose()
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-end md:items-center justify-center">
      <m.div className="absolute inset-0 bg-black/20 dark:bg-black/50 backdrop-blur-[6px]" {...backdrop} onClick={onClose} />
      <m.form
        onSubmit={submit}
        role="dialog" aria-label={folder ? 'Edit folder' : 'New folder'}
        initial={{ opacity: 0, y: 40, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: spring.sheet }}
        exit={{ opacity: 0, y: 30, transition: { duration: 0.15 } }}
        className="relative w-full md:max-w-sm rounded-t-2xl md:rounded-2xl bg-white dark:bg-gray-900 border border-gray-200/70 dark:border-white/10 shadow-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4"
      >
        <p className="text-title text-gray-900 dark:text-white">{folder ? 'Edit folder' : 'New folder'}</p>
        <div className="flex items-center gap-2">
          <span className="w-10 h-10 rounded-xl flex items-center justify-center text-xl shrink-0" style={{ background: color + '22' }}>{icon}</span>
          <input ref={inputRef} value={name} onChange={e => setName(e.target.value)} placeholder="Folder name"
            className="flex-1 min-w-0 px-3 h-10 rounded-xl bg-gray-900/[0.04] dark:bg-white/5 text-[16px] md:text-body text-gray-900 dark:text-white outline-none focus:ring-2 focus:ring-accent-500/40" />
        </div>
        <div className="grid grid-cols-8 gap-1">
          {ICONS.map(i => (
            <button key={i} type="button" onClick={() => setIcon(i)} aria-label={'Icon ' + i}
              className={clsx('h-9 rounded-lg text-lg', icon === i ? 'bg-accent-500/15 ring-1 ring-accent-500/40' : 'hover:bg-gray-900/5 dark:hover:bg-white/5')}>{i}</button>
          ))}
        </div>
        <div className="flex gap-2">
          {COLORS.map(c => (
            <button key={c} type="button" onClick={() => setColor(c)} aria-label={'Colour ' + c}
              className={clsx('w-7 h-7 rounded-full', color === c && 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-gray-900')}
              style={{ background: c, '--tw-ring-color': c }} />
          ))}
        </div>
        <label className="block">
          <span className="eyebrow">Inside</span>
          <select value={parent} onChange={e => setParent(e.target.value)}
            className="mt-1 w-full h-10 px-2 rounded-xl bg-gray-900/[0.04] dark:bg-white/5 text-[16px] md:text-body text-gray-900 dark:text-white outline-none">
            <option value="">Top level</option>
            {options.map(f => <option key={f.id} value={f.id}>{'  '.repeat(f.depth) + (f.icon || '📁') + ' ' + f.name}</option>)}
          </select>
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="submit" className="btn-primary">{folder ? 'Save' : 'Create'}</button>
        </div>
      </m.form>
    </div>
  )
}
