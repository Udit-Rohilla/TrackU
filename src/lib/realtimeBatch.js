// Shared realtime plumbing for the tasks table: one select shape, batched
// refetches, and an ordering guard. Used by Board, Calendar, Recurring, etc.

import { supabase } from './supabase'

// Columns + joins every task list loads (tags and subtask done counts).
export const TASK_SELECT = '*, task_tags(tags(id, name, color)), subtasks(id, is_done)'

// Collects task ids from realtime events and refetches them in ONE query per
// short window, instead of one query per event (a 30-card reorder used to fire
// 30 refetches and 30 re-renders). `onRows(rows, ids)` gets the fresh rows;
// ids missing from `rows` were deleted or are no longer visible.
export function createTaskBatcher(onRows, windowMs = 120) {
  let ids = new Set()
  let timer = null
  let stopped = false

  async function flush() {
    timer = null
    const batch = [...ids]
    ids = new Set()
    if (!batch.length) return
    const { data } = await supabase.from('tasks').select(TASK_SELECT).in('id', batch)
    if (stopped) return
    if (!data) { batch.forEach(id => ids.add(id)); timer = setTimeout(flush, 2000); return }   // retry once the network is back
    onRows(data, batch)
  }

  return {
    add(id) {
      if (stopped || !id) return
      ids.add(id)
      if (!timer) timer = setTimeout(flush, windowMs)   // fixed window: a stream of events can't starve it
    },
    stop() { stopped = true; clearTimeout(timer) },
  }
}

// Subscribe to a user's task changes with batching. Supabase can't filter
// DELETE events by user_id (unless REPLICA IDENTITY FULL), so DELETE is
// unfiltered — RLS still keeps other users' rows out of the payload's effect
// because we only remove ids we already have.
export function subscribeTasks(channelName, userId, { onRows, onDelete }) {
  const batcher = createTaskBatcher(onRows)
  const channel = supabase
    .channel(channelName)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tasks', filter: `user_id=eq.${userId}` }, p => batcher.add(p.new?.id))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tasks', filter: `user_id=eq.${userId}` }, p => batcher.add(p.new?.id))
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'tasks' }, p => { if (p.old?.id) onDelete?.(p.old.id) })
    .subscribe()
  return () => { batcher.stop(); supabase.removeChannel(channel) }
}

// True if `incoming` is not older than what we already show. Batches can land
// out of order, or after a local optimistic change; an older row must not win.
export function isNewer(incoming, existing) {
  if (!existing?.updated_at || !incoming?.updated_at) return true
  return new Date(incoming.updated_at) >= new Date(existing.updated_at)
}
