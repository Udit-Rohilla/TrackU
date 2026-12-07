# TrackU

TrackU is a personal app for **tasks, routines, calendar planning and notes**. It comes in three parts that share one database, so a change in one shows up in the others right away:

| Part | What it is | Where |
|---|---|---|
| **Website** | React app for desktop and phone browsers; installable on iPhone as a home-screen app | [tracku-app.vercel.app](https://tracku-app.vercel.app) · this repo |
| **iPhone app** | Native SwiftUI app that works offline and syncs when back online | `../TrackU-iOS` |
| **TrackU MCP** | A small server that lets Claude (or another AI) read and change your tasks and notes | `../TrackU-mcp` |

Every person signs in with their own account and can only ever see their own data (Row Level Security on every table).

---

## Contents

1. [Quick start](#1-quick-start)
2. [Features, page by page (phone and desktop)](#2-features-page-by-page)
3. [The iPhone app](#3-the-iphone-app)
4. [Installing the app on any iPhone](#4-installing-the-app-on-any-iphone)
5. [TrackU MCP: let Claude manage your tasks and notes](#5-trackU-mcp-let-claude-manage-your-tasks-and-notes)
6. [How it works (architecture)](#6-how-it-works-architecture)
7. [Database](#7-database)
8. [Reminders](#8-reminders)
9. [Setup from scratch](#9-setup-from-scratch)
10. [Deploying](#10-deploying)
11. [Project structure](#11-project-structure)
12. [Rules for changing the code](#12-rules-for-changing-the-code)
13. [Troubleshooting](#13-troubleshooting)

---

## 1. Quick start

```bash
# Website
cd TrackU && npm install && npm run dev        # http://localhost:5173

# iPhone app (Mac with Xcode)
cd TrackU-iOS && xcodegen && open TrackU.xcodeproj

# MCP server for Claude
cd TrackU-mcp && npm install && node login.mjs
claude mcp add tracku -s user -- node ~/Documents/TrackU/TrackU-mcp/server.mjs
```

The website needs a `.env` file (see [Setup](#9-setup-from-scratch)).

---

## 2. Features, page by page

**Phone vs desktop.** The website switches layout at **768px** wide: under that is the phone layout (called *mweb* below), 768px and up is the desktop layout (*dweb*). Calendar is the one exception: it switches to the desktop layout at **1280px**. Board dragging follows the input type (touch vs mouse), not width.

### Navigation

| | Phone (mweb) | Desktop (dweb) |
|---|---|---|
| Main nav | Bottom tab bar: **Today · Board · ＋ · Notes · More** with a sliding highlight | Floating glass sidebar: **Plan** (Board, Today, Calendar, Notes), **Track** (Routines, Stats), Settings at the bottom with your initials and email |
| More | Bottom sheet with Calendar, Routines, Stats, Settings | Always visible in the sidebar |
| ＋ | Quick add sheet with a **Task / Note** toggle | "New task" buttons in page headers; ⌘K |
| Search | Search buttons in page headers open the command palette | "Search or jump to…" button, or **⌘K / Ctrl K** anywhere |

- The app reopens on the tab you used last.
- Pages fade in when you switch. Every page except Board loads on demand and is prefetched while the app is idle.
- Your device time zone is saved to your account on start-up, so reminders arrive at the right local time.

### Command palette (⌘K / Ctrl K, both layouts)

- Search tasks by title (top 6, newest first) and open one.
- "Create task …" with whatever you typed.
- Jump to any page; New task; New note; switch light/dark.
- ↑/↓ to move, Enter to pick, Esc to close.

### Board (`/`)

- **Columns:**
  - One column per status. Not started, In progress and Done always show; other statuses show when they have tasks.
  - Completed and canceled columns keep the **last 7 days**.
- **Tag strip:**
  - "All" plus your tags with open counts.
  - Tap to filter; drag to reorder; create a tag inline.
  - Settings → "Board opens on" picks the default tag.
- **Sort:** Custom order, Priority, Deadline, Date created ↑/↓.
- **Filter:** All, Urgent, High, Medium, Low, Recurring.
- **Drag and drop:**
  - Desktop: drag after moving 8px.
  - Phone: press and hold 250ms, then drag.
  - Dropping in another column changes the status. Reordering within a column works in Custom order.
- **Timer:** moving a task into In progress starts its timer; moving it out stops the timer and logs the time.
- **Cards:**
  - Status and priority buttons open a picker: type to filter, use the number keys, Enter.
  - Pause/resume button for running tasks; live timer; red edge when overdue.
  - Completing a task plays an animation and shows a toast with Undo.
- **Menus:**
  - Phone: hold and release a card. Desktop: right-click.
  - Open, Move to, Priority, Delete (with Undo).
- **Add:** type in a column's inline field. It saves when you click away; you don't need to press Enter.

| | Phone | Desktop |
|---|---|---|
| Layout | One full-width column at a time; swipe sideways, or tap the segmented switcher | 340px columns side by side |
| Column headers | Hidden (the switcher shows the names) | Shown |
| Sort/Filter labels | Icons only | Icons + labels |

**Links:** `/?task=<id>` opens a task, `/?new=<title>` creates one, `/?add=1` opens the add field.

### Today (`/today`)

- **Working on** panel for the running or on-hold task: timer, Pause/Resume, Complete.
- **Sections:** In progress, Overdue (red), Due today, Done today (folded by default). Every section can be folded.
- Progress bar ("X of Y done") and tag chips.
- **Display menu:**
  - Sort: Due date, Priority, Name, Newest, Oldest.
  - Filter: priority or Recurring only.
- **Add:** "Add a task for today" (due end of today; it gets the selected tag).
- **Rows:**
  - Swipe right to complete. Swipe left to reveal Delete; a long swipe deletes.
  - Hold (450ms) or right-click for the menu. Tap the circle to complete or reopen.
- **Today's routines:** routines due today. Tick one to complete it, with Undo.
- **Phone only:** a **week strip** with dots for due days (red = overdue). Tap a day to open the Calendar there.
- The page rolls over at midnight by itself.

### Calendar (`/calendar`)

- **Views:** Week / Month, with Prev, Today and Next. The week starts on Sunday or Monday (set in Settings).
- **Filters:**
  - Tag chips.
  - Display menu:
    - Status: Any, In progress, Overdue, Done.
    - Type: All, Recurring only, One-time only.
    - **Fold routines:** one line per day instead of one per routine.
- Past routine completions show as done entries.
- **Add:** each day has "Add a task for …".

| | Phone / under 1280px | Desktop ≥1280px |
|---|---|---|
| Week | One band per day; today and overdue days start open | Seven columns + a day list on the side |
| Month | Month grid above the chosen day's list | Month grid + side day list |
| Change week/month | **Swipe left/right** | Prev / Next buttons |

### Notes (`/notes`)

- **Smart views:** All notes, Pinned, Recent, Trash.
- **Folders:**
  - Nested folders, each with an emoji (16 choices) and a colour (7 choices).
  - New subfolder, Edit/move, Delete. Deleting a folder deletes its subfolders, and their notes go to Trash.
- **Sort:** Last edited, Date created, Title A–Z, with "Pinned on top". Sorting by Last edited groups the list: Pinned · Today · Yesterday · Previous 7 days · Earlier.
- **Search** by title and text.
- **Reorder:** drag the chips (All, Pinned, folders) to reorder them (kept in this browser); folder menu → Move up / Move down reorders folders (saved, shared with the iPhone app).
- **Note menu:** Open, Pin/Unpin, Move to folder, Move to Trash (with Undo).
- **Trash:** keeps notes **30 days**; Restore or Delete forever. Notes there are read-only.
- **Editor (Tiptap):**
  - Title field; Enter jumps into the body.
  - Toolbar: undo/redo, heading, subheading, bold, italic, strikethrough, checklist, bullets, numbered list, outdent/indent, quote, code block, link, divider line.
  - **Copy all text** (title + body) and **Share** (where the browser supports it) in the top bar; also "Copy all text" in each note's menu.
  - Paste a whole note into the title: the first line stays the title and the rest goes to the top of the body, with bullets, numbers and checkboxes (☐/☑) as real lists.
  - Markdown shortcuts: `#`, `##`, `-`, `1.`, `[ ]`, ```` ``` ````, `**bold**`.
  - Autosaves as you type, and again when you leave. Only real edits change "Last edited".
  - An empty, untitled note is removed when you leave it.
- **Links:**
  - Paste a bare URL and it becomes a short link (`github.com › org › repo…`), then switches to the page's title.
  - Paste a URL over selected text to turn that text into a link.
  - Hover a link, or put the cursor in it, for a card with the URL, Copy, Edit and Remove. ⌘/Ctrl-click opens the link.

| | Phone | Desktop |
|---|---|---|
| Layout | Pushed screens: list → note, with Back; the title switches folder | Side-by-side panes: list + editor; folder breadcrumb |
| New note | Round button bottom-right, above the tab bar | + in the list header |
| Focus mode | — | ⌘\ or the toolbar button hides the list |

**Links:** `/notes?f=<all|pinned|recent|trash|folderId>&n=<noteId>`; `/notes?new=1` creates a note.

### Routines (`/recurring`)

- **Header:** three summary tiles, then frequency chips: All, Daily, Weekly, Monthly, Yearly.
- **Sections:** Overdue, Due today, Done today, Coming up. Each row shows its last 7 occurrences as squares.
- **Complete a routine:**
  - Tick it, or swipe right.
  - You can add an optional note. A toast confirms, with Undo.
  - Hold or right-click for Open / Mark done.
- **New routine:** pick a frequency. The reminder defaults to the current time and the schedule to today.

### Stats (`/dashboard`)

- **Period:** Week, Month or 3 months, each compared with the period before.
- **KPIs:** Tasks done, Time tracked, Routine hit rate, On time %. Each has a change versus last period and a small trend line.
- **Insights:** your best day, routines slipping (3+ misses in a week), and the overdue count with the oldest overdue task.
- **Cards:** done per day, time by tag, routines (top 6), where the time went (top tasks).
- **Layout:** one column on phone, KPIs 2 across. A 12-column grid on desktop, KPIs 4 across.

### Settings (`/settings`)

Jump chips at the top (General, Tags, Statuses, Notifications, Account) highlight as you scroll; on phone they scroll sideways.

- **General:**
  - Theme: Light / Dark / System. Saved to your account.
  - Board opens on: the default tag.
  - Week starts on: Sun / Mon.
  - Reduce motion: Off / On. This is the app's own switch and ignores the phone's setting.
- **Tags:** rename, recolour (8 colours), delete (shows how many open tasks use it), add.
- **Statuses:**
  - Add, rename, recolour, reorder, change type.
  - Deleting a status first moves its tasks to another status.
  - Built-in statuses can't be deleted.
- **Notifications:** your ntfy topic, Save, Send test.
- **Account:**
  - Change password; you confirm the current one first.
  - Google-only accounts can set a password.
  - "Email me a reset link".
- **Danger zone:** Sign out (with a confirm). This also clears this browser's saved preferences.

### Sign in (`/auth`)

- **Google** or **email + password** (8+ characters); sign up from the same screen.
- **Forgot password** emails a link that opens `/?reset=1` to set a new one.
- Sessions refresh when the home-screen app comes back to the foreground, so you stay signed in.

### Task window (opens from anywhere)

| | Phone | Desktop |
|---|---|---|
| Shape | Bottom sheet; drag down to close | Centred window with a properties column on the right |
| Properties | Key chips at the top + "More details" panel | Side column |

- **Top bar:**
  - Status crumb, saving indicator, Close.
  - ··· menu: **Copy link** (`/?task=<id>`) and **Delete**.
- **Esc:** the first press leaves the field you're typing in; the second closes the window.
- **Title and description:** rich text in the description.
- **Subtasks:** add, tick, rename, delete, drag to reorder.
- **Properties:**
  - Status (starts and stops the timer).
  - Priority: None, Urgent, High, Medium, Low.
  - Deadline (one-time tasks); tags; colour (9 swatches).
- **Recurring switch:**
  - Daily; weekly (pick days); monthly (day 1–31); yearly (month + day).
  - Reminder time.
  - Routine history: 12 weeks of done / missed squares, streak, rate, and a note on each day.
- **Activity:**
  - Every change, kept automatically by the database: status, priority, title, due date, delete/restore.
  - Timer sessions.
  - Repeated changes fold into one line.
- **Comments:** add, edit (⌘/Ctrl+Enter saves), delete.
- **Delete:** stops a running timer, logs its time, and offers Undo.

### Gestures (website)

| Gesture | Where | Does |
|---|---|---|
| Swipe right | Today, Routines rows | Complete |
| Swipe left / long swipe | Today rows | Reveal Delete / delete |
| Hold 450ms (phone) or right-click (desktop) | Task rows and cards, notes, routines | Context menu |
| Hold 250ms then drag | Board cards on touch | Move or reorder |
| Swipe sideways | Board (phone), Calendar | Next column / week / month |
| Drag down | Sheets, phone task window | Close |

### Install the website as an app (any phone)

- **iPhone:** in Safari, open the site → Share → **Add to Home Screen**. It opens full-screen with its own icon.
- **Android:** in Chrome, use the menu → **Install app**.

---

## 3. The iPhone app

A native SwiftUI app (iOS 17+) in `../TrackU-iOS`. It has the same features and rules as the website, built with iPhone controls.

### What's the same as the website

- **Everything you see:** Today, Board, Notes, Calendar, Routines, Stats and Settings, with the same statuses, tags, priorities, recurrence maths, reminder timing and wording.
- **Sorting, filtering and rules:** the same as the website's; the recurrence and routine maths is copied directly.
- **Notes:** the **website's own Tiptap editor** runs inside the app, so a note looks and saves identically on both.

### What's different (built for iPhone)

- **Works offline:**
  - Everything is saved on the phone first; changes queue up and sync when you're back online.
  - A full sync runs on launch, on returning to the app, on reconnecting and on pull to refresh. After an edit only your change is sent.
- **Tab bar:**
  - Floating glass bar: **Today · Board · Notes · More**.
  - Tap a tab, or **press and slide** across it to switch.
  - It hides while the keyboard is up, and the keyboard closes when you switch tabs.
- **Feedback:** haptics on actions. Toasts confirm status moves ("In progress · timer started", "On hold · timer paused", "Completed") and offer **Undo**.
- **Notes:**
  - Formatting bar above the keyboard.
  - Tap a link for an Open / Edit / Copy bar.
  - Hold a note for **Copy all text** (title + body).
  - Paste a whole note into the title and it splits into title and body, with real lists and checklists.
  - New note button at the bottom right.
  - Reorder folders, and the Pinned/Recent chips.
- **Reminders on the phone itself:**
  - Free local notifications using the website's timing: due soon, overdue, routine reminders, quiet hours 22:00–07:00.
  - **Done** and **Snooze 1h** buttons on the alert. Tapping the alert opens the task.
  - Switches for each reminder type in Settings.
  - iOS allows 64 waiting alerts per app, so the app keeps the next ~3 days scheduled and tops them up in the background.
- **Settings:** a separate **Password** section: confirm the current password, then set a new one, or email a reset link.
- **Copy link** in the task window opens the task on the website.

### Building it

```bash
brew install xcodegen          # once
cd TrackU-iOS
xcodegen                       # makes TrackU.xcodeproj from project.yml
open TrackU.xcodeproj          # pick your iPhone, press Run
```

- Install **Release** builds on a phone; Debug builds feel laggy.
- **Notes editor:** if you change `editor/main.js`, rebuild the bundle with `bash editor/build.sh`. It needs the website's `node_modules`, so run `npm install` in `TrackU/` first. The output goes to `TrackU/Editor/editor.html`.

### Auto-refresh (no weekly reinstall)

Apps signed with a free Apple account stop opening after 7 days. On the developer's Mac, a background job reinstalls the app **every 3 days over Wi-Fi**:

- **Job:** `~/Library/LaunchAgents/app.tracku.refresh.plist` runs `~/Library/Application Support/TrackU-refresh/refresh.sh`.
- **What it does:** builds Release from a copy of the project in `…/TrackU-refresh/app` (background jobs can't read `~/Documents`), installs with `devicectl`, tries 3 times, and shows a Mac notification.
- **Log:** `…/TrackU-refresh/refresh.log`.
- **After changing the app:** run `scripts/sync-refresh-copy.sh`, or the next refresh reinstalls the old version.
- **Run it now:**

  ```bash
  launchctl kickstart gui/$(id -u)/app.tracku.refresh
  ```

- **Needs:** the Mac awake, the phone unlocked and on the same Wi-Fi, and Wi-Fi pairing turned on once in Xcode → Devices.

---

## 4. Installing the app on any iPhone

| Who | How | Cost | Lasts |
|---|---|---|---|
| **You, another of your devices** | Plug it into the Mac once, pick it in Xcode, press Run | Free | 7 days per install (auto-refresh can renew it) |
| **Someone else (technical)** | They use their own Mac + Xcode + free Apple ID: download `TrackU-iOS`, open it, set **Signing → Team** to their Apple ID, change the bundle ID (e.g. `app.tracku.<name>`), plug in, Run | Free | 7 days per install |
| **Anyone, the proper way** | Apple Developer account → upload a build to **TestFlight** → send an invite link; they install with Apple's TestFlight app | $99 / year | 90 days per build; up to 10,000 testers |
| **Anyone, no app at all** | Website → Safari → Share → **Add to Home Screen** | Free | Always |

### Step by step: another device of yours (free)

1. Plug the iPhone or iPad into the Mac and tap **Trust** on it.
2. On the device, turn on **Settings → Privacy & Security → Developer Mode**, then restart it.
3. In Xcode, choose the device at the top and press **Run** (⌘R), using the Release scheme.
4. The first time, on the device go to **Settings → General → VPN & Device Management**, tap your Apple ID, then **Trust**.
5. Optional: in Xcode → Window → Devices and Simulators, tick **Connect via network** so future installs work over Wi-Fi.

A free Apple account can have **3 devices** registered at a time.

### Keeping a second device refreshed

The refresh job installs on the phone named in `refresh.sh`. To keep another device alive too, add a second install step to `refresh.sh` that uses that device's ID. You can find the ID with:

```bash
xcrun devicectl list devices
```

### Notes for everyone

- Each person **signs up with their own account** on the login screen and only sees their own data.
- Free installs can't get server push notifications. The app's own on-phone reminders work, as long as the app opens now and then.
- A paid account unlocks TestFlight, server push and builds that last a year.

---

## 5. TrackU MCP: let Claude manage your tasks and notes

`../TrackU-mcp` is a small [MCP](https://modelcontextprotocol.io) server. Once it's connected you can ask Claude things like "what's overdue?", "add a task to call mom tomorrow, high priority" or "write these ideas into a note in my LetChatDecide folder". Changes appear on the website and the phone right away.

### Set up (once)

```bash
cd ~/Documents/TrackU/TrackU-mcp
npm install
node login.mjs            # your TrackU email + password. The password is not saved.
```

The sign-in is stored in `~/.config/tracku-mcp/session.json`, which only you can read, and it refreshes itself.

- `node login.mjs --status` shows who is signed in.
- `node login.mjs --logout` signs out.
- If you only use Google sign-in, set a password first: **Settings → Password → Email me a link**.

### Connect it to an AI app

**Claude Code** (all your projects; new sessions load it automatically):

```bash
claude mcp add tracku -s user -- node ~/Documents/TrackU/TrackU-mcp/server.mjs
```

**Claude desktop chat, Cursor, Windsurf, VS Code and others**: add this to the app's MCP settings, then restart the app:

```json
{
  "mcpServers": {
    "tracku": {
      "command": "/usr/local/bin/node",
      "args": ["/Users/<you>/Documents/TrackU/TrackU-mcp/server.mjs"]
    }
  }
}
```

- **Claude desktop:** Settings → Developer → Edit Config. The file is `~/Library/Application Support/Claude/claude_desktop_config.json`.
- **Cursor:** Settings → MCP, or `~/.cursor/mcp.json`.
- Use the **full path to `node`** (find it with `which node`); desktop apps often can't find it otherwise.

**Another computer:** copy the `TrackU-mcp` folder over, then run `npm install` and `node login.mjs` there.

**Not supported yet:** ChatGPT, claude.ai in a browser and the Claude phone app. Those need a **hosted** MCP server with its own sign-in; this one runs only on your computer.

### Tools

| Tool | Does |
|---|---|
| `tracku_overview` | Who's signed in; statuses, tags, folders; open, overdue and due-today counts |
| `list_tasks` | Search and filter by text, status, tag, due (overdue / today / week / none); optionally include done tasks and routines |
| `get_task` | Full task: description, subtasks, tags, comments, recent activity |
| `create_task` | Title, status, priority, deadline, tags (new tags are created), description, subtasks |
| `update_task` | Change any field; add or remove tags; add or tick subtasks |
| `complete_task` | Mark done (stops the timer) |
| `delete_task` / `restore_task` | Delete like the app (can be undone) / bring it back |
| `add_comment` | Comment on a task |
| `list_notes` / `get_note` | Search notes / read one as Markdown |
| `create_note` / `update_note` | Write Markdown (headings, lists, checklists, links), which becomes real formatting; replace, append or prepend |
| `trash_note` / `restore_note` | Trash (kept 30 days) / restore |
| `create_folder` | New note folder or subfolder |

**Safety rules built into the server:**
- It signs in as you, so it only sees your data.
- **Vault notes are never touched.**
- Routines can't be completed through it, so streaks stay right; complete them in the app.
- Moving a task into or out of In progress handles the timer exactly as the apps do.

---

## 6. How it works (architecture)

```
 Website (React)        iPhone app (SwiftUI)        TrackU MCP (Node)
        \                      |                          /
         \______  Supabase: Postgres + Auth + Realtime  _/
                   + Edge Function "send-reminders" (every minute)
                   + Vercel function /api/title (link titles)
```

### Website

- **Writes:**
  - Changes appear immediately (optimistic) and are undone with a message if the save fails.
  - Every write goes through `withSessionRetry` (`src/lib/supabase.js`): if the token expired while the app was in the background, it refreshes the session and retries once.
- **Tasks:**
  - Board, Today and Calendar keep tasks in local state and listen to **Supabase Realtime**.
  - Bursts of changes are batched into one refetch (`src/lib/realtimeBatch.js`, 120ms).
  - `isNewer` stops an older copy from overwriting a newer one.
- **Notes, statuses and folders:** use **React Query** (cached for 30s, refetched on focus and reconnect) plus realtime.
- **Clocks:**
  - `useTick` is one shared minute clock for all timers.
  - `useToday` rolls the date over at midnight.
  - `useOnResume` resyncs when the app comes back to the foreground.
- **Motion:**
  - Shared spring presets in `src/lib/motion.js`. `motion` loads lazily.
  - **Reduce motion** is an app setting that adds the `.reduce-motion` class.
- **Gestures:** `SwipeCard` handles row swipes, the axis lock, hold and right-click menus. `useSheet` handles drag-to-close sheets.
- **Loading:** pages, the task window and the command palette load on demand and are prefetched while idle.
- **Fonts and colours:** Geist Variable; accent colours in `tailwind.config.js`.

### iPhone app

- **`Store`** (`@Observable`) is the single source of truth:
  - It keeps a local JSON cache and an outbox of pending changes (`PendingOp`).
  - Each list is its own property, so a change to one list only redraws the screens that use it.
  - After an edit, only the change is sent (`schedulePush`, 600ms debounce). A full sync (send, then fetch everything) runs on launch, on foreground, on reconnect, on refresh and in background refresh.
- **`Recurrence.swift`** copies the website's `lib/recurrence.js` and `lib/routineLog.js`.
- **`Notifier`** copies the website's `send-reminders` rules for on-phone alerts.
- **`NoteEditor`** hosts `editor.html` (the website's Tiptap setup) in a WKWebView and talks to it over a `tracku` message bridge.

### Rules the database enforces (don't duplicate them in app code)

- `tasks.status` and `tasks.status_id` are kept in sync by a trigger, whichever one you write.
- `completed_at` is set and cleared by a trigger when a task enters or leaves a completed status.
- **Task activity** (`task_activity`) is written only by triggers: created, status, priority, title, deadline, archived/restored, comment edits and deletes.
- Notes: pinning, moving, trashing and restoring don't change "Last edited".

---

## 7. Database

Supabase Postgres. **Row Level Security is on for every table**: a signed-in user reaches only rows where `user_id = auth.uid()`.

| Table | Holds |
|---|---|
| `tasks` | Title, status + `status_id`, priority (urgent/high/medium/low/none), deadline, description (`notes`, HTML), position, archived (deleted), timer (`timer_started_at`, `time_spent_seconds`), colour, recurrence (`is_recurring`, `recurrence_type`, `recurrence_config`, `recurring_reminder_minutes`, `last_due_at`, `last_completed_at`, `streak_count`), `completed_at` |
| `task_statuses` | Your statuses: name, type (backlog/unstarted/started/completed/canceled), colour, position, `legacy` key |
| `tags`, `task_tags` | Tags and which tasks have them |
| `subtasks` | Checklist items on a task |
| `task_comments` | Comments (with `edited_at`) |
| `task_activity` | Change history (trigger-written) |
| `time_logs` | Each timer session |
| `recurring_history` | One row per routine occurrence: done/missed + note |
| `note_folders` | Nested folders (emoji, colour, position) |
| `notes` | Title, content (Tiptap JSON), `plain_text`, pinned, folder, `deleted_at` (Trash); `kind` doc / entry / secret (Vault) |
| `user_settings` | `ntfy_topic`, `theme`, `timezone` |
| `notification_log` | Which reminders were sent (so none is sent twice) |

### Migrations (`migrations/`, run once each, in date order)

| File | Does |
|---|---|
| `SCHEMA.sql` | Base tables |
| `2026-11-27-phase1.sql` | `completed_at` + trigger, `last_due_at`, recurrence fixes |
| `2026-11-27-phase3-reminders.sql` | Time zone, `notification_log`, every-minute reminder cron |
| `2026-11-27-phase6-notes.sql` | Folders, notes, note tags |
| `2026-11-27-phase6-notes-edited.sql` | Pin, move and trash don't change "Last edited" |
| `2026-11-30-tasks-v2.sql` | Custom statuses + sync trigger, comments, activity log |
| `2026-11-30-tasks-v2-trim.sql` | New accounts get 4 built-in statuses |
| `2026-11-30-v2-fixes.sql` | Priority 'none'; comment edits and deletes are logged |

Each migration runs in one transaction and is safe to re-run. **The live database can differ from `SCHEMA.sql`**, so write new SQL guarded (`IF EXISTS` / `IF NOT EXISTS`), in a transaction, and safe to re-run.

---

## 8. Reminders

### Server reminders (website, any device)

The `send-reminders` Edge Function runs **every minute** (pg_cron job `tracku-reminders`) and sends through **[ntfy](https://ntfy.sh)** to the topic set in Settings.

- **One-time tasks:**
  - "Due in Xh Ym" when the deadline is within 2 hours.
  - "Overdue" at the deadline.
  - Then hourly "Still overdue", up to 10.
- **Routines with a reminder time:**
  - 3h, 2h and 1h before.
  - "Due now" at the time.
  - Then hourly, up to 10.
- **Quiet hours 22:00–07:00** in your time zone:
  - Only a routine's "Due now" is sent.
  - Anything that went overdue overnight is sent at 07:00.
- **Never twice:** each reminder is claimed first, with a task flag or a `notification_log` row.
- `npm run check:reminders` checks that the function's copy of the recurrence maths matches `src/lib/recurrence.js`.

To get them: install the **ntfy** app on your phone, subscribe to a hard-to-guess topic, and enter that topic in **Settings → Notifications**.

### On-phone reminders (iPhone app)

- The same rules and wording, scheduled locally by the app.
- Switches for each type live in the app's Settings.
- No server push is needed.

---

## 9. Setup from scratch

### Website

1. Clone and install:

   ```bash
   git clone git@github.com:Udit-Rohilla/TrackU.git
   cd TrackU
   npm install
   ```

2. Create a Supabase project, then a `.env` file in the project root (values are in Supabase → Project Settings → API):

   ```env
   VITE_SUPABASE_URL=https://<project>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon key>
   ```

3. In the Supabase SQL editor, run `SCHEMA.sql`, then every file in `migrations/` in date order.
   - For `phase3-reminders.sql`: first deploy the `send-reminders` Edge Function, then replace `__PROJECT_URL__` and `__ANON_KEY__` near the bottom of the file.
   - The Edge Function needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
4. Under Authentication, turn on Email (and Google if you want it), and add your site URL to the allowed redirect URLs.
5. Run `npm run dev` and open http://localhost:5173.

| Command | Does |
|---|---|
| `npm run dev` | Local dev server |
| `npm run build` | Production build to `dist/` |
| `npm run preview` | Serve the build |
| `npm run lint` | ESLint |
| `npm run check:reminders` | Check the reminder maths matches |

### iPhone app

1. Install Xcode and `brew install xcodegen`.
2. The Supabase URL and anon key are in `TrackU/Config.swift`. Change them if you use your own project.
3. Add `tracku://login-callback` to Supabase's allowed redirect URLs (for Google sign-in and email links).
4. Build it as described in [The iPhone app](#building-it).

### MCP

See [TrackU MCP](#5-trackU-mcp-let-claude-manage-your-tasks-and-notes). The project URL and anon key are in `TrackU-mcp/lib.mjs`.

---

## 10. Deploying

- **Website:** push to `main` on GitHub and Vercel builds and deploys it.
  - Environment variables are set in the Vercel dashboard.
  - `vercel.json` sends every path to the app, so links like `/notes` work on reload.
  - `api/title.js` is deployed as a serverless function automatically.
- **Database:** run new SQL files from `migrations/` in Supabase **before** deploying code that needs them.
- **Reminders:** deploy the function from `supabase/functions/send-reminders`.
- **iPhone app:**
  - Your phone: Xcode, or the auto-refresh job.
  - Others: TestFlight (paid account).

---

## 11. Project structure

```
TrackU/                      ← website (this repo)
├── api/title.js             Vercel function: page title for pasted links
├── migrations/              SQL, run once each in date order
├── scripts/check-reminders.mjs
├── supabase/functions/send-reminders/   every-minute reminder sender
├── SCHEMA.sql               base tables
├── docs/design/             design notes: PROGRESS, DESIGN, MOTION, DECISIONS
└── src/
    ├── App.jsx, main.jsx    routes, sign-in gate, React Query, fonts
    ├── pages/               AppShell (nav), Board, Today, Calendar, Notes, Recurring, Dashboard (Stats), Settings, Auth, ResetPassword
    ├── components/
    │   ├── board/           columns, cards, timers, task menu
    │   ├── calendar/        week/month views, day list, swipe pager
    │   ├── notes/           editor, link card, folder dialog
    │   ├── tasks/           task window, description editor, activity, routine history
    │   ├── today/           week strip, today's routines
    │   ├── settings/        statuses, password form
    │   ├── ui/              SwipeCard, Popover, BottomSheet, Toast, Pressable, dialogs
    │   ├── CommandPalette.jsx
    │   └── MobileTabBar.jsx
    ├── hooks/               useTaskActions, useNotes, useStatuses, useRecurring, useCalendarData, useSheet, useTick, useToday, useOnResume, useMediaQuery
    └── lib/                 supabase client, recurrence, routineLog, statuses, motion, realtimeBatch, linkPaste, notifications, time, weekStart

TrackU-iOS/                  ← iPhone app
├── project.yml              xcodegen project (run `xcodegen` after changing it)
├── TrackU/
│   ├── App.swift            app entry, tab bar, sheets, toasts, background refresh
│   ├── Store.swift          data, cache, outbox, sync
│   ├── StoreActions.swift   task actions, haptics, toasts
│   ├── Models.swift         rows from Supabase
│   ├── Recurrence.swift     routine maths (copy of the website's)
│   ├── RoutineActions.swift, RoutineViews.swift
│   ├── TaskViews.swift, TaskDetail.swift, ActivityView.swift
│   ├── CalendarView.swift, StatsView.swift, SettingsView.swift
│   ├── NotesView.swift, NoteEditor.swift, Editor/editor.html (built)
│   ├── Notifier.swift       on-phone reminders
│   └── Config.swift         Supabase URL, anon key, website URL
├── editor/                  source for editor.html (main.js, index.html, build.sh)
└── scripts/sync-refresh-copy.sh

TrackU-mcp/                  ← MCP server for Claude
├── server.mjs               the tools
├── lib.mjs                  Supabase client + saved sign-in
├── md.mjs                   Markdown ⇄ note format
└── login.mjs                sign in / status / sign out
```

---

## 12. Rules for changing the code

- **Keep the website and the iPhone app in step.** If you change a rule (recurrence, reminders, sorting, what Done shows), change it in both. The matching code:

  | Website | iPhone app |
  |---|---|
  | `lib/recurrence.js` + `lib/routineLog.js` | `Recurrence.swift` |
  | `send-reminders` | `Notifier.swift` |
  | `NoteEditor.jsx` Tiptap setup | `editor/main.js` |

- **Don't write what the database already does:** status sync, `completed_at` and the activity log are triggers.
- **New database columns:** add a guarded, re-runnable SQL file in `migrations/`, then update the iPhone app's `Models.swift` and the MCP if they use the column.
- **Check before shipping:**
  - Website: `npx vite build` and `npx eslint .`, then try it on a real phone.
  - iPhone: build Release and install.
  - Editor change: `bash editor/build.sh` first.
  - After any iPhone change: `scripts/sync-refresh-copy.sh`.
- **Testing on a real account:** only touch tasks and notes you created for the test, e.g. tagged `test`.
- **Design notes:** `docs/design/` (PROGRESS, DESIGN, MOTION, DECISIONS).

---

## 13. Troubleshooting

| Problem | Fix |
|---|---|
| Home-screen app keeps signing out | Sessions refresh on resume; make sure the site URL is in Supabase's redirect URLs |
| No ntfy reminders | Check the topic in Settings → Send test; check the `tracku-reminders` cron job and the function logs in Supabase |
| iPhone app won't open ("no longer available") | The 7-day signing ran out: plug in and press Run, or run the refresh job |
| Refresh job failed | Read `~/Library/Application Support/TrackU-refresh/refresh.log`. Usually the phone was locked, asleep or on another Wi-Fi |
| Notes editor blank or not typing on iPhone | Rebuild the bundle with `bash editor/build.sh`, then rebuild the app |
| MCP says "Not signed in" | `cd TrackU-mcp && node login.mjs` |
| MCP tools don't show in Claude | Start a new session; check with `claude mcp list` |
| Pasted link stays as a URL / no title | The page blocks title fetching, or `/api/title` isn't deployed |

---

## Author

Udit Rohilla · [GitHub](https://github.com/Udit-Rohilla) · [LinkedIn](https://linkedin.com/in/udit-rohilla)

## License

MIT
