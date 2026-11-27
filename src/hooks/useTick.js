import { useSyncExternalStore } from 'react'

// One shared clock per interval for the whole app. Components that need "now"
// (deadline colours, relative times, running timers) subscribe here instead of
// each page re-rendering everything on a timer.
//
// subscribe/getSnapshot are created once per interval and cached, so React
// never re-subscribes on re-render (a fresh function each render would tear the
// interval down and up again and cause cascades of extra renders).
const clocks = new Map()   // ms -> { now, subs, id, subscribe, getSnapshot }

function getClock(ms) {
  let c = clocks.get(ms)
  if (c) return c
  c = {
    now: Date.now(),
    subs: new Set(),
    id: null,
    subscribe(cb) {
      c.subs.add(cb)
      if (!c.id) c.id = setInterval(() => { c.now = Date.now(); c.subs.forEach(f => f()) }, ms)
      return () => {
        c.subs.delete(cb)
        if (!c.subs.size) { clearInterval(c.id); c.id = null }
      }
    },
    getSnapshot() { return c.now },
  }
  clocks.set(ms, c)
  return c
}

const NONE = { subscribe: () => () => {}, getSnapshot: () => 0 }

// Returns a timestamp refreshed every `ms` (default one minute). Pass 0 to opt out.
export function useTick(ms = 60_000) {
  const c = ms ? getClock(ms) : NONE
  return useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot)
}
