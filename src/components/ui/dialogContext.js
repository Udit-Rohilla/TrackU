// Context + hook for the dialogs in Dialog.jsx (kept separate for fast refresh).

import { createContext, useContext } from 'react'

export const DialogContext = createContext(null)

// const dialog = useDialog()
// if (await dialog.confirm({ title: 'Delete?', message: '…', confirmLabel: 'Delete', danger: true })) …
// const url = await dialog.prompt({ title: 'Add link', value: '', placeholder: 'https://…' })  // null = cancelled
export function useDialog() {
  return useContext(DialogContext)
}
