// One Board column (one status): header with count, sortable card list,
// the purple drop line during drags and the inline "add task" box.
// Rendered by pages/BoardPage.jsx, which owns all drag logic and DB writes.
import { useRef, useEffect, useState, Fragment } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import clsx from 'clsx'
import { StatusIcon } from './StatusMenu'
import TaskCard from './TaskCard'

const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'

// The insertion line shown where a dragged card will land.
function DropLine() {
  return (
    // Zero-height, so showing the line never pushes the cards below it (-mb-2 cancels the space-y-2 gap it adds).
    <div className="relative h-0 -mb-2 pointer-events-none z-10" aria-hidden>
      <div className="absolute inset-x-0 -top-1.5 flex items-center">
        <div className="w-3 h-3 rounded-full border-2 border-accent-500 bg-white dark:bg-gray-950 shrink-0 -mr-0.5" />
        <div className="flex-1 h-0.5 bg-accent-500 rounded-full" />
      </div>
    </div>
  )
}

// Column count that pops only when it changes after the column appears.
function BumpCount({ n }) {
  const ref = useRef(null)
  const prev = useRef(n)
  useEffect(() => {
    if (prev.current !== n && ref.current) { ref.current.classList.remove('count-bump'); void ref.current.offsetWidth; ref.current.classList.add('count-bump') }
    prev.current = n
  }, [n])
  return <span ref={ref} className="inline-block text-xs text-gray-500 dark:text-gray-500 font-medium tabular-nums">{n}</span>
}

// Column. Key props: id (status id, also the droppable id), status (row for the
// icon), tasks (already filtered + sorted), dropIndicator ({ beforeId } or
// { atEnd } for this column), onAddTask(statusId, title, tagIds).
// New tasks pre-select the tag currently filtered on the Board.
export default function KanbanColumn({
  id, label, tasks, onAddTask, onCardClick, onHold,
  isAdding, onStartAdding, onStopAdding, allTags, activeFilterTagId,
  dropIndicator, status,
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  const [newTitle, setNewTitle]             = useState('')
  const [selectedTagIds, setSelectedTagIds] = useState(new Set())
  const inputRef = useRef(null)
  const cancelRef = useRef(false)

  useEffect(() => {
    if (isAdding) {
      inputRef.current?.focus()
      setSelectedTagIds(activeFilterTagId && activeFilterTagId !== 'all'
        ? new Set([activeFilterTagId])
        : new Set()
      )
    }
  }, [isAdding, activeFilterTagId])

  function save() {
    const title = newTitle.trim()
    if (title) {
      onAddTask(id, title, [...selectedTagIds])
    }
    setNewTitle('')
    setSelectedTagIds(new Set())
    onStopAdding()
  }

  // Enter / Esc leave the field (which also drops the iPhone keyboard); the
  // blur handler does the single save, so nothing is ever added twice.
  function handleKeyDown(e) {
    if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
    if (e.key === 'Escape') { e.preventDefault(); cancelRef.current = true; e.currentTarget.blur() }
  }

  function toggleTag(tagId) {
    setSelectedTagIds(prev => {
      const next = new Set(prev)
      next.has(tagId) ? next.delete(tagId) : next.add(tagId)
      return next
    })
  }

  const showAtEnd = dropIndicator?.atEnd && !isAdding

  return (
    <div className="flex flex-col w-full md:self-start">
      {/* Header — desktop only; on phones the segmented switcher shows the column + count */}
      <div className="hidden md:flex items-center gap-2 mb-3 px-1">
        <StatusIcon status={status} />
        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">{label}</span>
        <BumpCount n={tasks.length} />
      </div>

      {/* Drop zone */}
      <div
        ref={setNodeRef}
        className={clsx(
          'rounded-xl p-2 space-y-2 transition-colors duration-150',
          isOver && !dropIndicator
            ? 'bg-accent-50/60 dark:bg-accent-950/20'
            : 'bg-gray-50/80 dark:bg-gray-900/40',
        )}
      >
        <SortableContext items={tasks.map(t => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map(task => (
            <Fragment key={task.id}>
              {dropIndicator?.beforeId === task.id && <DropLine />}
              <TaskCard task={task} onCardClick={onCardClick} onHold={onHold} />
            </Fragment>
          ))}
        </SortableContext>

        {/* Drop line at end of column */}
        {showAtEnd && <DropLine />}

        {tasks.length === 0 && !isAdding && !showAtEnd && (
          <div className="flex items-center justify-center h-24 text-xs text-gray-300 dark:text-gray-700 select-none">
            Drop here
          </div>
        )}

        {/* Inline add input */}
        <div style={{
          display: 'grid',
          gridTemplateRows: isAdding ? '1fr' : '0fr',
          transition: `grid-template-rows 0.22s ${EASE}`,
        }}>
          <div className="overflow-hidden">
            <div className="pt-1">
              <div className="bg-white dark:bg-gray-800 rounded-lg border-2 border-accent-300 dark:border-accent-700 px-3 py-2.5 shadow-sm">
                <input
                  ref={inputRef}
                  type="text"
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onBlur={e => {
                    if (cancelRef.current) {
                      cancelRef.current = false
                      setNewTitle(''); setSelectedTagIds(new Set()); onStopAdding()
                      return
                    }
                    if (e.currentTarget.parentElement?.parentElement?.parentElement?.contains(e.relatedTarget)) return
                    save()
                  }}
                  placeholder="Task title…"
                  className="w-full text-sm bg-transparent text-gray-900 dark:text-white outline-none placeholder-gray-300 dark:placeholder-gray-600"
                />
                {allTags?.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {allTags.map(tag => (
                      <button
                        key={tag.id}
                        tabIndex={0}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => toggleTag(tag.id)}
                        className={clsx(
                          'text-xs px-2.5 min-h-[24px] py-1 rounded-full font-medium transition-all duration-150 border active:scale-95',
                          selectedTagIds.has(tag.id) ? 'opacity-100' : 'opacity-40 hover:opacity-70',
                        )}
                        style={{
                          backgroundColor: `${tag.color}22`,
                          color: tag.color,
                          borderColor: selectedTagIds.has(tag.id) ? tag.color : 'transparent',
                        }}
                      >{tag.name}</button>
                    ))}
                  </div>
                )}
                <p className="text-xs text-gray-300 dark:text-gray-500 mt-1.5">↵ Add · Esc Cancel</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Add task button */}
      {!isAdding && (
        <button
          onClick={onStartAdding}
          className={clsx(
            'mt-2 flex items-center justify-center gap-1.5 px-3 py-2 w-full rounded-lg',
            'text-xs font-medium text-accent-600 dark:text-accent-400 border border-dashed border-accent-300 dark:border-accent-700',
            'hover:bg-accent-50 dark:hover:bg-accent-950/40 hover:border-accent-400 dark:hover:border-accent-500',
            'transition-all duration-200 active:scale-95',
          )}
        >
          <span className="text-sm leading-none">+</span>
          New Task
        </button>
      )}
    </div>
  )
}
