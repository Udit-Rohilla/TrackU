# Review — task window redesign (30 Nov 2026)
Reviewer: independent Claude subagent (Sonnet), read-only, static (diffed against the pre-change file).
| # | Sev | Finding | Status |
|---|---|---|---|
| 1 | High | Desktop columns couldn't scroll (unconstrained grid row) | Fixed — grid-rows minmax(0,1fr) + min-h-0; verified left column scrolls to the bottom |
| 2 | Med | Properties panel mounted twice | Fixed — rendered once (desktop column or phone details); verified 1 status menu |
| 3 | Med | Phone "Due date" chip did nothing visible | Fixed — opens details and scrolls to them |
| 4 | Med | Esc could close the whole window while a picker was open | Fixed — Esc ignored while a picker/menu is open |
| 5 | Med | "Link copied" shown even when copy failed | Fixed — awaited, error toast on failure |
| 6 | Med | ··· menu: Esc closed the whole window; no menu roles | Fixed — Esc closes the menu first; role=menu/menuitem |
| 7 | Low | z-index layering | Checked: picker 61, palette 100, toasts 200 above the window (56) |
| 8 | Low | scrollRef/useSheet on desktop | No action (phone-only) |
| 9 | Low | Status crumb looked clickable but wasn't; duplicated on phone | Fixed — opens the status picker on desktop; hidden on phone (chip used) |
| 10 | Low | Double-tap Delete could run twice | Fixed — re-entry guard |
