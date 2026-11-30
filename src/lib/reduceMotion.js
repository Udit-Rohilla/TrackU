// "Reduce motion" (Settings). The app's own switch — off by default, so the app
// animates even when the phone's Reduce Motion is on. When on: quick fades only.
const KEY = 'tracku_reduce_motion'

export function isReduced() {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

// Puts .reduce-motion on <html> (CSS uses it) and tells MotionConfig to update.
export function setReduced(on) {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* private mode */ }
  applyReduced()
  window.dispatchEvent(new Event('tracku:motion'))
}

export function applyReduced() {
  document.documentElement.classList.toggle('reduce-motion', isReduced())
}
