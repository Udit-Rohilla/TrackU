// Board tag filter chips that can be dragged to reorder, plus the "new tag" input.
// Used by pages/BoardPage.jsx, which saves the order to tags.position.
import {
  DndContext, closestCenter, PointerSensor, TouchSensor,
  useSensor, useSensors,
} from '@dnd-kit/core'
import {
  SortableContext, horizontalListSortingStrategy,
  useSortable, arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import clsx from 'clsx'

// One tag chip: click filters, drag reorders. count = open tasks with this tag.
function SortableTagButton({ tag, isActive, onClick, count }) {
  const {
    attributes, listeners, setNodeRef,
    transform, transition, isDragging,
  } = useSortable({ id: tag.id })

  return (
    <button
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition ?? 'transform 200ms cubic-bezier(0.16,1,0.3,1)',
        opacity: isDragging ? 0.4 : 1,
        zIndex: isDragging ? 10 : undefined,
        cursor: isDragging ? 'grabbing' : 'pointer',
      }}
      {...attributes}
      {...listeners}
      onClick={onClick}
      className={clsx(
        'shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-meta font-medium whitespace-nowrap transition-colors duration-150 select-none',
        isActive ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-gray-900 dark:border-white' : 'bg-white dark:bg-white/5 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20',
      )}
    >
      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
      {tag.name}
      {count != null && <span className={clsx('tabular-nums text-[11px]', isActive ? 'opacity-70' : 'text-gray-500 dark:text-gray-400')}>{count}</span>}
    </button>
  )
}

// Tag strip. onTagsReorder(newTags) gets the full reordered list; newTag /
// setNewTag / onCreateTag drive the inline create box (state lives in BoardPage).
// Touch needs a 200ms hold before dragging so a swipe still scrolls the strip.
export default function SortableTagStrip({
  tags, activeFilter, onFilterChange, onTagsReorder, counts = {},
  newTag, setNewTag, onCreateTag, newTagInputRef,
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor,   { activationConstraint: { delay: 200, tolerance: 6 } }),
  )

  function handleDragEnd({ active, over }) {
    if (!over || active.id === over.id) return
    const oldIdx = tags.findIndex(t => t.id === active.id)
    const newIdx = tags.findIndex(t => t.id === over.id)
    if (oldIdx === -1 || newIdx === -1) return
    onTagsReorder(arrayMove(tags, oldIdx, newIdx))
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={tags.map(t => t.id)} strategy={horizontalListSortingStrategy}>
        {tags.map(tag => (
          <SortableTagButton
            key={tag.id}
            tag={tag}
            isActive={activeFilter === tag.id}
            count={counts[tag.id] ?? 0}
            // One tap filters; tapping the active tag again goes back to All.
            onClick={() => onFilterChange(activeFilter === tag.id ? 'all' : tag.id)}
          />
        ))}
      </SortableContext>

      {/* New tag inline form */}
      {newTag ? (
        <div className="flex items-center gap-1.5 px-2 py-1.5 animate-fade-up">
          <input
            ref={newTagInputRef}
            autoFocus
            value={newTag.name}
            onChange={e => setNewTag(p => ({ ...p, name: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter') onCreateTag(); if (e.key === 'Escape') setNewTag(null) }}
            placeholder="Tag name"
            className="text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 w-24 outline-none focus:border-accent-400 text-gray-900 dark:text-white"
          />
          <div className="flex gap-1">
            {['#7C3AED','#2563EB','#0891B2','#059669','#D97706','#DC2626','#DB2777','#9CA3AF'].map(c => (
              <button
                key={c}
                onClick={() => setNewTag(p => ({ ...p, color: c }))}
                className="w-4 h-4 rounded-full transition-transform hover:scale-125 active:scale-95 shrink-0"
                style={{ backgroundColor: c, outline: newTag.color === c ? `2px solid ${c}` : 'none', outlineOffset: 2 }}
              />
            ))}
          </div>
          <button onClick={onCreateTag} className="text-xs text-accent-600 dark:text-accent-400 font-medium hover:text-accent-700 transition-colors">Add</button>
        </div>
      ) : (
        <button
          onClick={() => setNewTag({ name: '', color: '#7C3AED' })}
          className="px-2 py-2.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors whitespace-nowrap"
        >+ Tag</button>
      )}
    </DndContext>
  )
}
