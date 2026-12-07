// Entry point: applies theme + reduce-motion before first paint, then mounts
// <App> inside the router, React Query, motion and toast/dialog providers.

import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LazyMotion } from 'motion/react'
import MotionRoot from './components/ui/MotionRoot'
import { applyReduced } from './lib/reduceMotion'
import App from './App.jsx'
import { ToastProvider } from './components/ui/Toast'
import { DialogProvider } from './components/ui/Dialog'
import { applyTheme } from './lib/appearance'
import '@fontsource-variable/geist'
import './index.css'

// Pages move onto React Query in later phases; these defaults apply as they do.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 1,
    },
  },
})

// Follow the OS when the theme is "System" (e.g. dark mode at sunset).
try {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    let t = 'system'
    try { t = localStorage.getItem('theme') || 'system' } catch { /* private mode */ }
    if (t === 'system') applyTheme('system')
  })
} catch { /* very old Safari */ }

applyReduced()   // app setting, not the OS (Settings → Reduce motion)

const loadMotionFeatures = () => import('./lib/motionFeatures').then(r => r.default)

// iOS Safari only shows :active (press feedback) when a touch listener exists.
document.addEventListener('touchstart', () => {}, { passive: true })

ReactDOM.createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <QueryClientProvider client={queryClient}>
      <MotionRoot>
        <LazyMotion features={loadMotionFeatures} strict>
          <ToastProvider>
            <DialogProvider>
              <App />
            </DialogProvider>
          </ToastProvider>
        </LazyMotion>
      </MotionRoot>
    </QueryClientProvider>
  </BrowserRouter>
)
