// Context + hook for toasts in Toast.jsx (kept separate for fast refresh).

import { createContext, useContext } from 'react'

export const ToastContext = createContext(() => {})

// toast('Saved') · toast("Couldn't save — check your connection", { tone: 'error' })
// toast('Task archived', { action: { label: 'Undo', onClick } })
export function useToast() {
  return useContext(ToastContext)
}
