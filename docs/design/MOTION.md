# Motion system — proposed 1 Dec 2026 (Phase 5), awaiting approval

Demo: `prototypes/motion.html` (normal + Reduce Motion toggle).

## Principles
- Motion explains a change (where something went, what opened); it never decorates.
- Fast by default. Nothing a user waits on lasts more than 300 ms; sheets/pages up to 420 ms.
- Only `transform` and `opacity` animate (plus `grid-template-rows` for expand/collapse). No animating width/height/top/left/box-shadow.
- Interruptible: springs (motion library) for anything the finger drives or that can be reversed mid-way.
- Reduce Motion: every movement becomes a ≤120 ms opacity fade; no slides, scales or bounces. Nothing depends on animation to be understood.

## Tokens
| Token | Value | Use |
|---|---|---|
| `--dur-fast` | 120 ms | hover, colour, press feedback |
| `--dur-base` | 200 ms | menus, popovers, segmented highlight, expand/collapse |
| `--dur-slow` | 320 ms | page change, list reflow |
| `--ease-out` | cubic-bezier(.2, .8, .2, 1) | default enter/move |
| `--ease-in` | cubic-bezier(.4, 0, 1, 1) | exits (shorter: ~70% of enter) |
| `spring.snappy` | 0.28 s, bounce .12 | taps, toggles, checks |
| `spring.sheet` | 0.42 s, bounce .1 | sheets, task window, drawers |
| `spring.bouncy` | 0.45 s, bounce .32 | the "done" moment only |
| `spring.gentle` | 0.5 s, bounce 0 | layout reflow |
Press: scale 0.97 on `:active` (already global).

## Patterns
1. **Expand / collapse** (Today sections, Calendar routines line + day bands, Notes folders, history "Show more"): `grid-template-rows 0fr → 1fr` + content fade, `--dur-base`, `--ease-out`; chevron rotates in step.
2. **List reflow** (task completed → Done today; Board column change; Routines tick): FLIP — siblings slide into the gap with `spring.gentle`; the leaving row fades/folds 200 ms.
3. **Segmented / tabs / chips**: one highlight pill slides between options (`spring.snappy`); text colour cross-fades.
4. **Page change**: content fades from 0.6 → 1 and rises 4 px, 220 ms (never starts at 0, so a slow device never shows a blank page).
5. **Popover / menu**: scale .94 → 1 + fade from the anchor corner, `spring.snappy`; exit 120 ms.
6. **Sheet / task window**: phone sheet slides up with `spring.sheet`, drag to dismiss; desktop window scales .97 → 1 + fade.
7. **Done moment** (Board, Today, Routines, Calendar, task window): check-pop (scale .6 → 1.18 → 1) + ring pulse, row tint 420 ms, then reflow; counts bump (scale 1.35, accent colour) 450 ms. Undo always offered.
8. **Toasts**: rise 12 px + fade in, `spring.snappy`; exit fade 150 ms.

## Reduce Motion — the app's own setting (Udit, 1 Dec 2026)
TrackU ignores the phone's Reduce Motion: full motion by default. Settings → General → **Reduce motion** (Off by default) turns the calm version on.
- `lib/reduceMotion.js`: `isReduced()` / `setReduced()`; stored in `tracku_reduce_motion`; puts `.reduce-motion` on `<html>`.
- `MotionRoot` sets `MotionConfig reducedMotion` to `always` / `never` from it.
- CSS uses `.reduce-motion …` instead of `@media (prefers-reduced-motion)`; JS checks call `isReduced()`.
