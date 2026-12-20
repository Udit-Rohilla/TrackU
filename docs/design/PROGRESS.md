# Progress

## 29 Nov 2026 — setup + baseline audit
- Installed (project-scoped, in repo `.claude/` + `.mcp.json`): Impeccable 4.12.0 (engine 0.1.32, hooks not installed), Emil Kowalski skills from emilkowalski/skills via skills@1.9.1 (animate, animation-performance, apple-design, choreograph, emil-design-eng, find-animation-opportunities, gestures, improve-animations, mobile-native, prototype, review-animations), Playwright MCP 0.0.86. Playwright MCP loads on the next Claude Code session start.
- Baseline screenshots + AUDIT.md written. No app code changed.
- Next: Udit's decisions D1–D5 (DECISIONS.md) → Phase 0 or concepts.
- Blocker to watch: `~/.npm` cache has permission errors (EACCES); `npx` from Claude may fail until fixed with `sudo chown -R $(id -u) ~/.npm`.

## 29 Nov 2026 — Phase 0 + concepts (branch `design/overhaul`, worktree `../TrackU-design`, uncommitted)
- Phase 0: greys raised for contrast (text-gray-400 → 500 light; dark pairs 500 → 400, 600 → 500; 28 files), min text size 11 px (no 9/10 px), every page except Board lazy-loaded + idle prefetch (main chunk 208 → 154 KB gz), page fade starts at 0.6 opacity (content can't be hidden by a throttled animation), ESLint ignores `.claude/` (installed skill scripts).
- Verified: build; lint 14 errors (pre-existing); all 7 routes render via stubbed harness, no console errors; page wrapper opacity 1 with the pane hidden.
- Not verified: dark mode visually, real device, real data.
- Concepts: `prototypes/board-concepts.html` (?c=A|B|C, ?v=desk|phone, ?fonts); screenshots in `screenshots/concepts/`.
- Next: D6 direction → hi-fi Board prototype (desktop + phone + completion interaction) → DESIGN.md / MOTION.md.
- Direction A · Ledger approved (no strikethrough on done). Hi-fi prototype: `prototypes/board-hifi.html` (desktop + phone, light/dark, Reduce Motion). Interactions: check draws + ring pop → row holds 380 ms → folds away → Done count bumps → Undo toast; desktop detail panel (spring slide), drag between columns, C = inline quick add, Esc; phone: segmented tabs with sliding underline tied to the swipe pager, detail/quick-add sheet with drag-to-dismiss (30% or flick), centre + in a 5-slot tab bar. Verified in browser: complete → Done 2→3 + toast, panel opens, phone sheet opens, Done column has no strikethrough, no console errors. Awaiting approval (D8).

## 29–30 Nov 2026 — Tasks v2 (built, uncommitted, branch design/overhaul)
- SQL `migrations/2026-11-30-tasks-v2.sql` (Udit runs it): task_statuses (+ legacy key for the 4 built-ins), tasks.status_id with two-way sync trigger, defaults per user (ensure_task_statuses), task_comments, DB-written task_activity (status/priority/title/deadline/archive/created). Tested on local Postgres 14: re-run, backfill, custom status → legacy text, legacy text → status, activity rows, activity not writable by users, RLS isolation, auto-defaults for new users.
- App: `lib/statuses.js` (statusIdOf / statusPatch / legacyOf, fallback to 4 built-ins before the SQL), `hooks/useStatuses.js`; Board columns = statuses, empty hidden; card status icon + priority bars with filterable pickers (type, arrows, number keys); StatusManager (rename, type, colour, reorder, delete-with-move; built-ins renameable not deletable); TaskModal custom status + 5 priorities + rich-text description (lazy Tiptap, HTML in notes) + TaskActivity (activity, time sessions, comments add/delete); phone column switcher scrolls when > 3 statuses.
- Verified (stubbed harness): columns render from statuses, empty hidden; status picker moves card + starts timer; priority key 1 → Urgent; modal shows custom status, description editor, activity + comments; Statuses manager desktop + phone; no console errors; no horizontal overflow at 390 px. Build OK; lint 14 (pre-existing).
- Open: main bundle 212 KB gz (Phase 0 measured 154 KB) — cause not yet identified (Tiptap is not in it). Independent review running.
- Review fixes applied (see reviews/2026-11-30-tasks-v2-engineering.md); SQL re-tested incl. timers/completed_at/advisory lock; build OK, lint 14; Board re-checked (no errors). Open: canceled counted as done on Dashboard (decision), main bundle 212 KB gz cause.

## 30 Nov 2026 — Board slice 1 (built, uncommitted)
- Trim migration run by Udit: account has Not started / In progress / On hold / Done (verified via API).
- Statuses moved to Settings; Board columns fixed 340 px with sideways scroll.
- Phone: 5-slot tab bar (Today · Board · + · Calendar · More), More sheet, quick add (task/note). Cards: Ledger surface, red edge only when overdue, tag = square + text. Completion moment (check pop + glow 420 ms → settle, Undo, count bump). Shared PageHeader on Board/Today/Routines; page search → ⌘K. Nav renamed Routines / Stats everywhere.
- Task window on phone was already a draggable sheet (useSheet) — unchanged.
- Verified on real data (read-only): desktop + phone Board, More sheet, quick add sheet (focus, aria-modal, inert, Escape), no count bump on load, no console errors (except preview-only font 403). Build OK, lint 14. Completion animation not triggered on real data (would change it).
- Review: reviews/2026-11-30-slice1.md (all findings fixed except accepted #10).
- Header search: visible bordered button. ≤ 3 visible statuses → columns stretch to full width.
- Task window redesign (approved prototype prototypes/task-window.html): 1040 px window; writing column (title, description, subtasks, activity + comments) + properties column (status, priority, due/reminder, tags, colour, repeat, created). Delete + Copy link in a ··· menu. Phone: full sheet above the tab bar, chips (status, priority, due, More details), collapsible details, subtask rename/delete as quiet icons. Existing blocks were moved, not rewritten (logic unchanged).
- Verified read-only on real data: desktop + phone render, no console errors, no horizontal overflow. Not run: an independent review of this batch; Delete/Copy link not exercised on real data (Testing-tag rule).
- Task window review: all findings fixed/checked (reviews/2026-11-30-task-window.md).
- Reverted ≤3-column stretch (always 340 px); comment box auto-grows; Recurring toggle knob fixed (off = left).
- Tags row: one-tap pill chips with colour dot + open-task count, active = filled dark, tap again = All, edge fade for scroll. Verified desktop + phone (read-only).

## 1 Dec 2026 — Phase 4 starts: Today (built, uncommitted)
- Prototype `prototypes/today.html` approved. Built in `src/pages/TodayPage.jsx` (data logic kept): Ledger list rows; "Working on" panel (running or paused task, live h:mm:ss clock, Pause/Resume, Done); sections In progress · Overdue (red) · Due today (+ inline "Add a task for today", tagged with the active tag filter) · Done today (folded, remembered); progress bar "x of y done"; Board-style tag chips with counts; Sort + priority filter merged into one Display menu; completion moment = Board's (check pop 420 ms → Done today, Undo). Fetch now also loads tasks completed today.
- Verified (stubbed harness): desktop + phone render, complete → Done today + progress + Undo toast, Pause → On hold/Resume, no horizontal overflow at 375 px, no console errors. Build OK; lint errors 11 (≤ baseline 14). Not verified: real data, real iPhone, swipe gesture, quick add (stub can't insert), dark mode.
- Today pushed (57907a2).

## 1 Dec 2026 — Dark pass, step 1 (uncommitted)
- Dark greys were Tailwind's navy-tinted gray (task window and cards read blue on a black page). Greys now come from CSS variables: light = Tailwind gray (unchanged), dark = zinc (neutral). `color-scheme: dark` on `.dark` so date pickers/scrollbars/form controls go dark. iOS theme-color → #09090b.
- Verified (harness): Board, task window, Today in dark are neutral; light-mode greys identical. Build OK.
- Next in the pass: card/lane separation and contrast check (WCAG) on Board/Today/task window, accent tints in dark, then login screen.
- Contrast audit (script: every text node vs its real background, WCAG AA) in dark on Board, Today, task window: grey-500 secondary text was 3.1–4.1:1 → dark --gray-500 raised to 145 145 155; task-window tag chips were hardcoded light grey → theme-aware with tag colour dot. Re-audit: no failures (except the white "!" on the orange Urgent badge, 2.8:1, same in light; left as an icon).
- Login prototype `prototypes/login.html` (light, dark, iPhone) — awaiting approval.
- Login built (`src/pages/AuthPage.jsx`) from the approved prototype: Google first, labelled fields, Show/Hide, Forgot? beside the label, ink primary button, plain-word errors (Supabase messages mapped), sign-up 8-char check + "confirm your email" notice, phone layout without a card. Verified (harness, signed-out stub): desktop light, iPhone dark, wrong-password message, no overflow at 375 px. Build + lint OK. Not verified: real Google/email sign-in.

## 1 Dec 2026 — Calendar (built, uncommitted)
- Prototype `prototypes/calendar.html` approved; Udit asked to keep the phone week layout (stacked day bands with the big weekday) and improve it.
- Built: `pages/CalendarPage.jsx` + `components/calendar/CalendarViews.jsx` (DeskWeek, MonthGrid, DayList, PhoneWeek, CalRow, QuickAdd). Desktop: shared header (range, ‹ Today ›, Week|Month, Search, New task), tag chips + Display (status, type), week columns of Ledger rows or month grid (3 + "more"), day panel with quick add. Phone: week = day bands (today purple, past dimmed, folded summary "n open / n overdue", Ledger rows, quick add per day); month = grid with dots (red = overdue) + chosen day's list; header controls replace the floating bottom bar. Old MonthView/WeekView/DayPanel/MobileWeekView removed (unused).
- Verified (harness): desktop week + month (light), phone week + month (dark), no overflow at 375 px, no console errors. Build OK. Not verified: real data, real iPhone swipe paging.

## 1 Dec 2026 — Notes (built, uncommitted)
- Prototype `prototypes/notes.html` v2 approved (Udit: no stacked sidebars on desktop).
- Desktop: two panes (list + editor). Folders moved into a switcher on the list title (Library + folder tree + New folder, same menus) and quick chips (All, Pinned, top-level folders). Focus mode hides the list (button in the editor header, ⌘\, remembered). Editor header: breadcrumb (folder › title), 640 px page. Empty state "No note selected" + New note.
- List: date groups (Pinned · Today · Yesterday · Previous 7 days · Earlier) when sorted by last edited; rows = title, 2-line preview, time · folder.
- Phone: Notes home with search (searches all notes), pinned cards, Library and Folders as grouped lists, floating New note button (home + list); back button reads "Notes".
- Verified (harness): desktop light (two panes, switcher picks + closes, ⌘\ toggles), phone dark (home, list), no overflow at 375 px. Build + lint OK. Not verified: real data, real iPhone.

## 1 Dec 2026 — Routines v2 (built, uncommitted)
- Prototype `prototypes/routines-v2.html` approved (Udit: logs in the same task window as Board; calm the calendar).
- `lib/routineLog.js`: per-occurrence log from schedule + recurring_history (was_completed true = done, false = missed-with-comment), completion windows (a late weekly completion fills its occurrence), last-7 runs, rate, week rate, setRun (mark done/missed/comment any date), completeToday (+ undo). No SQL needed: recurring_history already has note + was_completed and RLS FOR ALL.
- Routines page: summary tiles (today ring, best streak, this week %), frequency chips, sections Overdue · Due today · Done today · Coming up, rows with schedule/time/🔥/last-or-next + last-7 squares, tick → check-pop → "Add a note?" (Save/Skip) + Undo toast, inline add with frequency. Old RecurringCard/RecurringColumn removed.
- Task window: RoutineHistory for recurring tasks — 12-week strip (done/missed/not due, amber ring = comment, click to focus a day), streak · done/due · rate, per-date entries with Comment / Mark done / Mark missed, "Show N more". Today's done goes through the normal completion (streak).
- Calendar: routines fold into one line per day ("↻ n routines", progress, expand) in week columns, day panel, phone week bands (n/n in the folded summary), month cells (↻ done/total). Display → "Fold routines into one line" (on by default).
- Verified (harness, stub extended with history + write echo): Routines desktop light + phone dark, squares/rate from history, tick → note → Done today, task window history (comment on a missed day, then Mark done keeps the comment), calendar week folded. Build OK, lint 12 (≤14). Not verified: real data writes, real iPhone.

## 1 Dec 2026 — Stats (built, uncommitted)
- Prototype `prototypes/stats.html` approved. `pages/DashboardPage.jsx` rewritten: period switch (Week · Month · 3 months, remembered), 4 KPIs vs the previous period (tasks done excl. routines and canceled, time tracked from time_logs clipped to the period, routine hit rate from routineLog, on-time % for tasks with a deadline) with sparklines, insights (best day, slipping routine, overdue pile), done per day/week (tasks + routine completions, hover tooltip), time by tag, routines (rate + last 12 runs), where the time went (top 5 by tracked time). Quick links / action items removed.
- Verified (harness): desktop light (week), phone dark (month), no overflow at 375 px. Build OK, lint 12. Not verified: real data, real iPhone.

## 1 Dec 2026 — Settings (built, uncommitted)
- Udit picked the first draft (single column) after reviewing 4 desktop variations (`prototypes/settings-variants.html`), with changes: Danger zone = Sign out only (red, with confirm); Clear local data / Delete account removed; Account + Danger share the Account chip; last chip lights at the bottom, active chip scrolls into view, extra bottom padding on phone.
- `pages/SettingsPage.jsx`: 680 px column of grouped rows, sticky jump chips with scroll-spy. General (theme segmented, Board opens on, Week starts on), Tags (colour dot cycles colours, inline rename, open-task count, delete with confirm, inline new tag), Statuses (existing manager in a group), Notifications (ntfy topic, Save, Send test → ✓ Working), Account (email, sign-in method, Change password opens the existing safe PasswordForm), Danger zone.
- Week starts on (`lib/weekStart.js`) wired into Calendar week/month grids and ranges.
- Verified (harness): desktop light, phone dark scrolled to bottom (Account active + visible, Danger reachable), no overflow. Build OK, lint 11. Not verified: real data writes, real iPhone.

## 1 Dec 2026 — Phase 5 start: motion rules + Reduce motion setting (uncommitted)
- MOTION.md proposed + demo `prototypes/motion.html` (6 patterns). Not yet applied screen by screen.
- Udit: animations on even when the phone's Reduce Motion is on; give a setting instead. Done: `lib/reduceMotion.js`, `components/ui/MotionRoot.jsx`, CSS `.reduce-motion`, every `matchMedia('(prefers-reduced-motion)')` check replaced (SwipeCard, SwipePager, ColumnTabs, TaskCard, useSheet, Today, Settings); Settings → General → Reduce motion (Off/On).
- Verified (harness): default off (no class), On → transitions ~0, Off restores, no console errors. Build OK, lint 10.

## 2 Dec 2026 — Phase 5: motion applied (uncommitted)
- Tokens in index.css (--dur-fast/base/slow, --ease-out/in). `components/ui/Expand.jsx` (grid-rows 0fr↔1fr + fade, 200 ms) on Today sections, Calendar routines line and phone week bands. `components/ui/Segmented.jsx` (pill slides between options, CSS transition, 280 ms spring curve) on Calendar Week/Month, Stats period, Settings switches. Today rows and Routines rows reflow with `layout="position"` + spring.gentle (Routines rows slide between sections via layoutId). Page fade, toasts, popovers, sheets and the done moment already matched MOTION.md — unchanged.
- Harness rebuilt in this session's scratchpad (old one was cleared).
- Verified (harness): Today section collapses 87→0 px over ~200 ms; Settings pill transitions transform/width 0.28 s; Routines tick moves the row to Done today; Stats phone dark renders, no overflow; no console errors. Build OK, lint 10. Not verified: feel on a real iPhone (pane was hidden, so frame timing wasn't measurable).

## 2 Dec 2026 — Phase 6: speed, accessibility, screen sizes (uncommitted)
- Bundle: measured with sourcemaps. First load was one 219 KB-gz file; now ~209 KB gz across 6 files (main 150 + supabase 50 + helpers). Task window (Tiptap, activity, routine history), login and ⌘K palette load on demand (task window + palette preloaded when idle). The rest is libraries the Board needs (react-dom, supabase, motion, router, dnd-kit).
- Accessibility (WCAG 2.2 AA): DOM audit on all 7 screens at desktop + phone. Fixed: tap targets under 24 px (routine tick, tag colour square, Notes + New, quick-add tag chips), unlabelled select in Settings; global keyboard focus ring (2 px accent outline, base layer so custom focus styles win) — before, only the browser's faint 1 px outline showed. No unnamed buttons/inputs found.
- Screen sizes: overflow sweep at 320 / 768 / 1024 / 1280 / 2560 on all screens — none. Calendar week view was unreadable below 1280 (7 columns + day panel); it now uses the stacked-week layout below 1280 px.
- Not verified: VoiceOver on a real device, real-data contrast in charts, iPhone performance.

## 2 Dec 2026 — Phone navigation v2 (uncommitted)
- Prototype `prototypes/mobile-nav.html` (recommended vs current vs alternative); Udit picked the recommended.
- Tab bar: Today · Board · ＋ · Notes · More. More = 2×2 tiles (Calendar, Routines, Stats, Settings) with a one-line description each.
- Today: phone week strip (`components/today/WeekStrip.jsx`; dots = open tasks due, red = past; tap a day or "Open calendar" → Calendar on that week with that day expanded), and today's routines inline (`components/today/TodayRoutines.jsx`: due/overdue/done today, tick → markDone + Undo, 🔥 streak, "All ›" to Routines) on desktop and phone.
- Verified (harness, 375 px): tab order, strip, routine tick (0/2 → 1/2 + Undo toast), More tiles, strip tap → Calendar with the day open, no overflow, no console errors. Build OK, lint 10. Not verified: real iPhone.
- Notes on phone now matches web: opens on the notes list (title folder switcher, search, chips, date groups) → tap a note → editor (Back → list). The separate phone folders home screen and floating New-note button are gone (+ in the header, ＋ in the tab bar). Verified (harness, 375 px): switcher lists Library + folders, picking a folder filters, open note, Back returns to that folder.

## 7 Dec 2026 — Motion v2 + cleaner surfaces (uncommitted)
- Demo `prototypes/motion-v2.html` approved by Udit ("Apply it").
- Last tab remembered: AppShell saves the path (`tracku_last_tab`) and reopens on it when the app starts at plain `/`.
- Page switch fades in from blur 8px (`pageIn` in lib/motion.js; filter ends at `none` so fixed sheets still work).
- Popovers grow out of their button with blur (scale .7 → 1, `spring.pop`), shrink back with blur on close.
- Every backdrop (sheets, More/quick add, task window, dialogs, ⌘K) blurs the page behind (6px) with a lighter tint.
- Phone tab bar is frosted (75% + backdrop blur); its pill moves with `spring.pop`. More tiles: soft fills instead of borders.
- Board task cards + `.card`: soft grey fill, no border/shadow, radius 2xl. `.eyebrow`: sans semibold instead of mono.
- Build OK, lint 10 errors (baseline). Browser (phone width, dark, real account, read-only): More sheet blurs page, tiles soft, board cards borderless, no new console errors. Not verified: real iPhone.

## 10 Dec 2026 · Notes table paste
- Shared table support in the web and iPhone editors. HTML tables keep their formatting, with tab-separated and Markdown fallbacks. Verified a synthetic 17-row round trip, export, Vite build and targeted lint. Device and browser checks pending. Uncommitted and undeployed.

## Web navigation fix · main base 2a44bdb

In src/pages/AppShell.jsx consume the saved last tab once at startup. Later pathname changes update the preference without redirecting. Keep deep links, URL queries and fragments intact. tests/tabRestore.test.mjs reproduces the original Notes → Settings redirect using the shell effects with simulated navigation callbacks and passes on the fix. A separate build using only the navigation fix against HEAD passed, as did both working tree builds and scoped lint. No deployment or live UI verification.
