// Theme helper shared by Settings and the ⌘K palette.

export function applyTheme(t) {
  const root = document.documentElement
  if (t === 'dark') root.classList.add('dark')
  else if (t === 'light') root.classList.remove('dark')
  else root.classList.toggle('dark', window.matchMedia('(prefers-color-scheme: dark)').matches)
  try { localStorage.setItem('theme', t) } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent('tracku:appearance'))
}
