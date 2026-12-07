// The user's custom task statuses (React Query) and their edit actions.
// See lib/statuses.js for types; a DB trigger keeps tasks.status_id and the
// legacy tasks.status text in sync, so only write status_id via statusPatch().

import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, withSessionRetry } from '../lib/supabase'
import { FALLBACK_STATUSES } from '../lib/statuses'
import { useToast } from '../components/ui/toastContext'

const key = uid => ['task_statuses', uid]

// The user's statuses, ordered. Falls back to the four built-ins until the v2
// SQL has been run (data.fallback = true → statuses can't be edited yet).
export function useStatuses(uid) {
  const q = useQuery({
    queryKey: key(uid),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('task_statuses').select('*').eq('user_id', uid).order('position')
      if (error) return { list: FALLBACK_STATUSES, fallback: true }
      if (!data.length) {
        // New account: let the DB create the defaults, then read them back.
        await supabase.rpc('ensure_task_statuses', { uid })
        const again = await supabase.from('task_statuses').select('*').eq('user_id', uid).order('position')
        if (!again.error && again.data.length) return { list: again.data, fallback: false }
        return { list: FALLBACK_STATUSES, fallback: true }
      }
      return { list: data, fallback: false }
    },
  })
  return { statuses: q.data?.list || FALLBACK_STATUSES, fallback: q.data?.fallback ?? true, loading: q.isLoading }
}

// Add / rename / reorder / delete statuses. Reorder writes every row's position.
export function useStatusActions(uid) {
  const qc = useQueryClient()
  const toast = useToast()
  const patch = fn => qc.setQueryData(key(uid), old => old && { ...old, list: fn(old.list) })
  const run = useCallback(async (optimistic, exec) => {
    const prev = qc.getQueryData(key(uid))
    patch(optimistic)
    const { error } = await withSessionRetry(exec)
    if (error) { qc.setQueryData(key(uid), prev); toast("Couldn't save statuses — " + (error.message || 'check your connection'), { tone: 'error' }); return false }
    return true
  }, [qc, uid, toast]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = (fields) => {
    const list = qc.getQueryData(key(uid))?.list || []
    const row = { id: crypto.randomUUID(), user_id: uid, name: 'New status', type: 'started', color: '#3b82f6', legacy: null,
      position: (list.at(-1)?.position || 0) + 1, ...fields }
    return run(l => [...l, row], () => supabase.from('task_statuses').insert(row))
  }
  const update = (id, fields) => run(l => l.map(s => s.id === id ? { ...s, ...fields } : s), () => supabase.from('task_statuses').update(fields).eq('id', id))
  const reorder = async (ids) => {
    const pos = new Map(ids.map((id, i) => [id, i + 1]))
    patch(l => [...l].map(s => ({ ...s, position: pos.get(s.id) ?? s.position })).sort((a, b) => a.position - b.position))
    const res = await Promise.all(ids.map((id, i) => withSessionRetry(() => supabase.from('task_statuses').update({ position: i + 1 }).eq('id', id))))
    if (res.some(r => r.error)) { qc.invalidateQueries({ queryKey: key(uid) }); toast("Couldn't reorder statuses", { tone: 'error' }) }
  }
  // Moves the status's tasks to `moveTo` first, then deletes it.
  const remove = async (id, moveTo) => {
    if (moveTo) {
      const { error } = await withSessionRetry(() => supabase.from('tasks').update({ status_id: moveTo }).eq('status_id', id))
      if (error) { toast("Couldn't move its tasks — nothing was deleted", { tone: 'error' }); return false }
    }
    return run(l => l.filter(s => s.id !== id), () => supabase.from('task_statuses').delete().eq('id', id))
  }
  return { create, update, reorder, remove }
}
