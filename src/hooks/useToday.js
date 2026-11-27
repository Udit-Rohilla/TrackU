import { useEffect, useState } from 'react'
import { startOfDay } from 'date-fns'

// Today's date (midnight) that updates itself at midnight and when the app
// comes back from the background — so a PWA left open overnight doesn't keep
// showing yesterday as "today".
export function useToday() {
  const [today, setToday] = useState(() => startOfDay(new Date()))

  useEffect(() => {
    let timer
    const sync = () => {
      const now = startOfDay(new Date())
      setToday(prev => (prev.getTime() === now.getTime() ? prev : now))
    }
    const schedule = () => {
      clearTimeout(timer)
      const next = startOfDay(new Date())
      next.setDate(next.getDate() + 1)
      timer = setTimeout(() => { sync(); schedule() }, next - Date.now() + 1000)
    }
    const onVisible = () => { if (document.visibilityState === 'visible') { sync(); schedule() } }
    schedule()
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  return today
}
