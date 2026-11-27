// Shared spring presets — Apple-style "response + damping" springs.
// motion's `visualDuration` ≈ SwiftUI `response`, `bounce` ≈ 1 − dampingFraction.
// Use these everywhere instead of ad-hoc durations so the app moves as one system.

export const spring = {
  // taps, toggles, checkboxes — quick, no visible wobble
  snappy: { type: 'spring', visualDuration: 0.28, bounce: 0.12 },
  // sheets, modals, palette — iOS sheet feel
  sheet:  { type: 'spring', visualDuration: 0.42, bounce: 0.1 },
  // success moments (task done, streak) — a small, friendly overshoot
  bouncy: { type: 'spring', visualDuration: 0.45, bounce: 0.32 },
  // layout reflow, list reorder — smooth, no overshoot
  gentle: { type: 'spring', visualDuration: 0.5, bounce: 0 },
}

// How far a pressed control shrinks.
export const PRESS_SCALE = 0.97

// Popover / dropdown that grows from its anchor.
export const popover = {
  initial: { opacity: 0, scale: 0.94, y: -4 },
  animate: { opacity: 1, scale: 1, y: 0, transition: spring.snappy },
  exit:    { opacity: 0, scale: 0.96, y: -2, transition: { duration: 0.12 } },
}

// Backdrop fade for sheets and dialogs.
export const backdrop = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2 } },
  exit:    { opacity: 0, transition: { duration: 0.18 } },
}
