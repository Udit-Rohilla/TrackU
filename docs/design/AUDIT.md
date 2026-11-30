# Baseline audit — 29 Nov 2026

Evidence: `screenshots/baseline/` (light mode, stubbed data, desktop 1440×900, phone 390×844, captured in the in-app browser).
"Verified" = seen in a render or measured in code. "Assumed" = inferred, not tested.
Not covered: real data, dark mode, a physical iPhone, Core Web Vitals (Lighthouse not run).

## Architecture (verified)
React 19 + Vite 8 + Tailwind 3 + Supabase; React Query (Notes only — Board/Today/Calendar/Recurring still hand-rolled fetch + realtime); `motion` (LazyMotion strict, shared springs in `src/lib/motion.js`); dnd-kit; Tiptap (lazy, Notes chunk 141 KB gz). Main bundle 740 KB / 208 KB gz (one chunk: no route splitting except Notes). 7 pages, ~3,800 lines in `src/pages`; BoardPage alone ~830 lines. ESLint: 14 pre-existing errors.

## Findings (prioritised)

| # | Sev | Area | Finding | Evidence |
|---|---|---|---|---|
| A1 | High | Type system | Tokens exist (`text-title/body/meta/label`) but are bypassed: 130× `text-xs`, 76× `text-sm`, 34× arbitrary 9–13 px sizes. No single scale → uneven hierarchy page to page. | grep `src/` |
| A2 | High | Contrast | 184× `text-gray-400` used for real text (meta, dates, empty states, eyebrows). #9CA3AF on white ≈ 2.5:1 — fails WCAG AA (4.5:1). | grep; all screenshots |
| A3 | High | Identity | Reads as generic SaaS/AI-template: white cards with 1px borders + small shadows on white, coloured pill chips, mono uppercase eyebrows, purple CTA. Nothing ownable. | desktop-board, desktop-dashboard |
| A4 | High | Buttons | Two primaries compete: black `.btn-primary` ("+ New task") vs filled purple ("Mark done", "Save", "Continue"). Dashed "+ New Task" ghost boxes on Board/Recurring add a third. | desktop-board, desktop-recurring, desktop-settings |
| A5 | High | Mobile Calendar | Week view: 64 px day names fill the screen; ~1 day visible; floating control bar covers content. Opens on Sunday, not today. | mobile-calendar |
| A6 | High | Desktop Recurring | 4th column (Yearly) clipped at 1440 px; empty columns shown as large empty boxes. | desktop-recurring |
| A7 | Medium | Navigation | 7 bottom tabs on phone (labels ~10 px, targets ~53 px wide); Settings/Stats occupy prime slots. | mobile-* |
| A8 | Medium | Density | Board cards: title + 2 chips + meta per card in a bordered box → ~6 cards per desktop column, ~6 per phone screen. Linear/Things show 2× the items. | desktop-board, mobile-board |
| A9 | Medium | Radii/shadows | 5 radii (md/lg/xl/2xl/full) and 5 shadow levels used ad hoc; cards, chips, inputs don't share a shape language. | grep |
| A10 | Medium | Headers | Every page re-implements its own header (title + count pill + search + CTA) with diverging spacing; per-page search duplicates ⌘K. | page headers |
| A11 | Medium | Desktop layout | Today is a narrow centred column leaving ~60% of the canvas empty; Settings is a two-column card grid with ragged heights. | desktop-today, desktop-settings |
| A12 | Medium | Dashboard | Mono uppercase labels everywhere, quick-action row duplicating navigation, "0s" time format, bar chart with 6 empty days dominates. | desktop/mobile-dashboard |
| A13 | Medium | Motion | Good foundation (springs, swipe, sheets, push nav) but no signature moment: completing a task — the most frequent, most rewarding action — has no dedicated choreography. | code review of SwipeCard/useTaskActions |
| A14 | Low | Perf | Single 208 KB-gz main chunk; every page eagerly imported (assumed impact on cold PWA start on iPhone; not measured). | build output |
| A15 | Low | Background throttling | Page fade-in uses opacity animations; in a hidden/background tab content stayed at ~10% opacity (seen in the in-app browser). Assumed rare on device, but an entrance animation should never be able to hide content. | capture session |

## Independent review
See `reviews/2026-11-29-baseline.md`.
