// Notes + folders data layer (React Query). Lists hold light columns only;
// a note's body loads when opened. Writes are optimistic with rollback, and
// realtime refetches lists when another device edits. RLS scopes rows per user.

import { useCallback, useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, withSessionRetry } from '../lib/supabase'
import { useToast } from '../components/ui/toastContext'

import { syncNotes, inheritCheckpoint, pageSize } from '../lib/noteSync'

const LIST_COLS = 'id, folder_id, kind, title, plain_text, pinned, deleted_at, created_at, updated_at'
const optimisticNotes = new Map()
export const hasPendingNotes = uid => optimisticNotes.has(uid)
// React Query cache keys. Use these everywhere so invalidation hits.
export const keys = {
  folders: uid => ['note_folders', uid],
  list: uid => ['notes', uid],
  note: id => ['note', id],
}

async function must(run) {
  const { data, error } = await withSessionRetry(run)
  if (error) throw error
  return data
}

// All folders for the user.
export function useFolders(uid) {
  return useQuery({
    queryKey: keys.folders(uid),
    queryFn: () => must(() => supabase.from('note_folders').select('*').eq('user_id', uid).order('position').order('created_at')),
  })
}

// All notes (list columns only, no body).
export function useNoteList(uid) {
  const qc = useQueryClient()
  const key = keys.list(uid)
  return useQuery({
    queryKey: key,
    enabled: !!uid,
    structuralSharing: false,
    queryFn: async ({ signal }) => {
      const previous = qc.getQueryData(key)
      if (previous && optimisticNotes.has(uid)) return previous
      const list = () => supabase.from('notes').select(LIST_COLS).eq('user_id', uid).neq('kind', 'secret')
      const next = await syncNotes({
        owner: uid, previous, signal,
        changes: async cursor => {
          const { data, error } = await supabase.rpc('notes_sync_changes', {
            p_expected_owner: uid, p_after_revision: cursor, p_limit: pageSize,
          }).abortSignal(signal)
          if (error) throw error
          return data
        },
        fetchRows: ids => must(() => list().in('id', ids).abortSignal(signal)),
        fullPage: from => must(() => list().order('id').range(from, from + pageSize - 1).abortSignal(signal)),
      })
      // Never replace edits made while the request was in flight.
      const current = qc.getQueryData(key)
      return current && current !== previous ? current : next
    },
  })
}

// One note with its full body. Disabled when id is empty.
export function useNote(id) {
  return useQuery({
    queryKey: keys.note(id),
    enabled: !!id,
    staleTime: Infinity,          // the open editor is the source of truth while open
    refetchOnWindowFocus: false,
    queryFn: () => must(() => supabase.from('notes').select('*').eq('id', id).neq('kind', 'secret').single()),
  })
}

// Other devices' edits → refetch the lists (bodies refetch when next opened).
export function useNotesRealtime(uid) {
  const qc = useQueryClient()
  useEffect(() => {
    let t
    const bump = () => { clearTimeout(t); t = setTimeout(() => {
      qc.invalidateQueries({ queryKey: keys.list(uid) })
      qc.invalidateQueries({ queryKey: keys.folders(uid) })
    }, 400) }
    const ch = supabase.channel('notes-' + uid)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notes', filter: `user_id=eq.${uid}` }, bump)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'note_folders', filter: `user_id=eq.${uid}` }, bump)
      .subscribe()
    return () => { clearTimeout(t); supabase.removeChannel(ch) }
  }, [qc, uid])
}

// Patch the cached list optimistically; returns a rollback.
function patchList(qc, uid, fn) {
  const key = keys.list(uid)
  const prev = qc.getQueryData(key)
  qc.setQueryData(key, old => inheritCheckpoint(old, fn(old || [])))
  return () => qc.setQueryData(key, prev)
}

function beginWrite(qc, uid) {
  optimisticNotes.set(uid, (optimisticNotes.get(uid) || 0) + 1)
  return () => {
    const remaining = optimisticNotes.get(uid) - 1
    if (remaining) optimisticNotes.set(uid, remaining)
    else {
      optimisticNotes.delete(uid)
      qc.invalidateQueries({ queryKey: keys.list(uid) })
    }
  }
}

// Create / update / trash / restore notes. Optimistic, toast on failure.
export function useNoteActions(uid) {
  const qc = useQueryClient()
  const toast = useToast()
  const fail = useCallback(msg => toast(msg + ' — check your connection', { tone: 'error' }), [toast])

  const update = useCallback(async (id, patch, { quiet } = {}) => {
    // Only content changes count as an edit (pin / move / trash keep their place).
    const edited = 'title' in patch || 'content' in patch || 'plain_text' in patch
    const finish = beginWrite(qc, uid)
    const rollback = patchList(qc, uid, list => list.map(n => n.id === id ? { ...n, ...patch, ...(edited ? { updated_at: new Date().toISOString() } : {}) } : n))
    try {
      const { error } = await withSessionRetry(() => supabase.from('notes').update(patch).eq('id', id))
      if (error) { rollback(); if (!quiet) fail("Couldn't save"); return false }
      return true
    } finally { finish() }
  }, [qc, uid, fail])

  const create = useCallback(async (folderId) => {
    const row = { id: crypto.randomUUID(), user_id: uid, folder_id: folderId || null, kind: 'doc', title: '', plain_text: '', content: null, pinned: false, deleted_at: null }
    const now = new Date().toISOString()
    const finish = beginWrite(qc, uid)
    const rollback = patchList(qc, uid, list => [{ ...row, created_at: now, updated_at: now }, ...list])
    qc.setQueryData(keys.note(row.id), { ...row, created_at: now, updated_at: now })
    const { error } = await withSessionRetry(() => supabase.from('notes').insert(row)).finally(finish)
    if (error) { rollback(); fail("Couldn't create the note"); return null }
    return row.id
  }, [qc, uid, fail])

  const setPinned = useCallback((note, pinned) => update(note.id, { pinned }), [update])

  const trash = useCallback(async (note) => {
    const ok = await update(note.id, { deleted_at: new Date().toISOString() })
    if (ok) toast('Moved to Trash', { action: { label: 'Undo', onClick: () => update(note.id, { deleted_at: null }) } })
    return ok
  }, [update, toast])

  const restore = useCallback(async (note) => {
    const ok = await update(note.id, { deleted_at: null })
    if (ok) toast('Restored')
  }, [update, toast])

  const destroy = useCallback(async (note) => {
    const finish = beginWrite(qc, uid)
    const rollback = patchList(qc, uid, list => list.filter(n => n.id !== note.id))
    const { error } = await withSessionRetry(() => supabase.from('notes').delete().eq('id', note.id)).finally(finish)
    if (error) { rollback(); fail("Couldn't delete") }
  }, [qc, uid, fail])

  // A note left with no title and no text disappears quietly (like Apple Notes).
  const discardIfEmpty = useCallback(async (id) => {
    const n = (qc.getQueryData(keys.list(uid)) || []).find(x => x.id === id)
    if (!n || n.deleted_at || n.title.trim() || n.plain_text.trim() || n.pinned) return
    const finish = beginWrite(qc, uid)
    patchList(qc, uid, list => list.filter(x => x.id !== id))
    await withSessionRetry(() => supabase.from('notes').delete().eq('id', id).neq('kind', 'secret').eq('title', '').eq('plain_text', '')).finally(finish)
  }, [qc, uid])

  return { update, create, setPinned, trash, restore, destroy, discardIfEmpty }
}

// Create / rename / move / delete folders.
export function useFolderActions(uid) {
  const qc = useQueryClient()
  const toast = useToast()
  const key = keys.folders(uid)
  const run = useMutation({
    mutationFn: ({ exec }) => must(exec),
    onMutate: async ({ optimistic }) => {
      await qc.cancelQueries({ queryKey: key })
      const prev = qc.getQueryData(key)
      if (optimistic) qc.setQueryData(key, old => optimistic(old || []))
      return { prev }
    },
    onError: (_e, _v, ctx) => { qc.setQueryData(key, ctx?.prev); toast("Couldn't save the folder — check your connection", { tone: 'error' }) },
  })

  const create = (fields) => {
    const list = qc.getQueryData(key) || []
    const row = { id: crypto.randomUUID(), user_id: uid, kind: 'docs', name: 'New folder', icon: null, color: null, parent_id: null, position: list.length ? Math.max(...list.map(f => f.position || 0)) + 1 : 1, ...fields }
    run.mutate({ optimistic: l => [...l, row], exec: () => supabase.from('note_folders').insert(row) })
    return row.id
  }
  const update = (id, patch) => run.mutate({
    optimistic: l => l.map(f => f.id === id ? { ...f, ...patch } : f),
    exec: () => supabase.from('note_folders').update(patch).eq('id', id),
  })
  // Deletes a folder and its subfolders; their notes go to Trash first.
  const remove = async (id) => {
    const all = qc.getQueryData(key) || []
    const ids = descendantIds(all, id)
    const now = new Date().toISOString()
    const { error } = await withSessionRetry(() => supabase.from('notes').update({ deleted_at: now }).in('folder_id', ids).is('deleted_at', null))
    if (error) { toast("Couldn't delete the folder — check your connection", { tone: 'error' }); return }
    patchList(qc, uid, l => l.map(n => ids.includes(n.folder_id) ? { ...n, folder_id: null, deleted_at: n.deleted_at || now } : n))
    run.mutate({ optimistic: l => l.filter(f => !ids.includes(f.id)), exec: () => supabase.from('note_folders').delete().eq('id', id) })
    toast('Folder deleted · its notes are in Trash')
  }
  return { create, update, remove }
}

// id plus every folder nested under it.
export function descendantIds(folders, id) {
  const out = [id]
  for (let i = 0; i < out.length; i++) folders.forEach(f => { if (f.parent_id === out[i]) out.push(f.id) })
  return out
}

// Folders in tree order with depth.
export function flatten(folders, parent = null, depth = 0, out = []) {
  folders.filter(f => (f.parent_id ?? null) === parent).forEach(f => {
    out.push({ ...f, depth })
    flatten(folders, f.id, depth + 1, out)
  })
  return out
}
