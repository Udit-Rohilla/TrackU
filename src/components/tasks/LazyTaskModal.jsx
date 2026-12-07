import { lazy, Suspense } from 'react'
import { loadTaskModal } from './taskModalLoader'

// The task window loads on first open (it carries Tiptap, activity and routine
// history), keeping it out of the first-load bundle.
const TaskModal = lazy(loadTaskModal)

// Drop-in for TaskModal (same props); renders nothing until the chunk arrives.
export default function LazyTaskModal(props) {
  return <Suspense fallback={null}><TaskModal {...props} /></Suspense>
}
