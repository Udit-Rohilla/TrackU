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
  // menus growing from their button, the tab-bar pill — a soft landing
  pop:    { type: 'spring', visualDuration: 0.38, bounce: 0.22 },
}

// Page switch: fades in out of a light blur. filter ends at 'none' so
// position:fixed sheets inside pages keep working.
export const pageIn = {
  initial: { opacity: 0.4, filter: 'blur(8px)' },
  animate: { opacity: 1, filter: 'blur(0px)', transitionEnd: { filter: 'none' } },
  transition: { duration: 0.32, ease: [0.2, 0.8, 0.2, 1] },
}

// How far a pressed control shrinks.
export const PRESS_SCALE = 0.97

// Popover / dropdown that grows from its anchor.
export const popover = {
  // Grows out of the button and un-blurs (ChatGPT-style), shrinks back on close.
  initial: { opacity: 0, scale: 0.7, filter: 'blur(8px)' },
  animate: { opacity: 1, scale: 1, filter: 'blur(0px)', transition: { ...spring.pop, opacity: { duration: 0.18 }, filter: { duration: 0.25 } }, transitionEnd: { filter: 'none' } },
  exit:    { opacity: 0, scale: 0.8, filter: 'blur(6px)', transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } },
}

// Backdrop fade for sheets and dialogs.
export const backdrop = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2 } },
  exit:    { opacity: 0, transition: { duration: 0.18 } },
}
