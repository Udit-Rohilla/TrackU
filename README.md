# TrackU

A personal productivity app for tasks, recurring routines, calendar planning and notes. It works as an installable iPhone app (PWA) and on desktop, and is built to feel native: spring animations, swipe gestures, long-press menus and instant updates.

## Live Demo

[https://tracku-app.vercel.app/](https://tracku-app.vercel.app/)

Alternate URL:
[https://track-u-kappa.vercel.app/](https://track-u-kappa.vercel.app/)


## Overview

TrackU brings Kanban task management, recurring routines, calendar planning, notes and server-sent reminders into one app. It uses React and Supabase, with Row Level Security on every table, so each user can only ever reach their own data.

The project focuses heavily on:

* An Apple-like feel: shared spring presets, gestures, press feedback, Reduce Motion support
* Optimistic updates that roll back with a clear message when a write fails
* Reliability on a home-screen PWA (session refresh on resume, write retries, refetch on resume and at midnight)
* Clean, reusable component and hook architecture
* Safe, re-runnable database migrations
* Real-world deployment on Vercel and Supabase

## Features

### Board (Kanban)

* Columns: Not Started, In Progress, Done
* Drag and drop between columns: cards lift and tilt, and neighbours make room
* Priority, deadline, tags (drag to reorder), subtasks and notes on each task
* Built-in time tracking: moving a task to In Progress starts a timer, which logs time when stopped
* Sort and filter menus; the Done column shows the last 7 days
* On phones, swipe sideways between columns or use the segmented column switcher
* Hold a card, then release, for a menu: Move to, Priority, Delete (with Undo)

### Today

* Today's tasks, overdue items and recurring routines in one list
* Swipe right to mark done; swipe left to delete, with Undo
* Long-press for the same quick-action menu

### Recurring Routines

* Daily, weekly, monthly and yearly schedules
* Mark done early or late; each occurrence is tracked correctly
* Recurring items show on the Calendar and Today

### Calendar

* Month and week views, with a day panel for details
* Swipe left or right on phones to change week or month
* Filters by status, priority and tag

### Notes

* Nested folders (Work › Clients › Acme), each with an emoji and colour; create, rename, move, delete
* Smart views: All, Pinned, Recent, Trash (kept 30 days)
* Rich-text docs editor (Tiptap): headings, checklists, bullets, links, code blocks, markdown shortcuts (`#`, `[ ]`, `-`, ```` ``` ````)
* Autosave while you type, with a status of Saved, Saving… or Not saved
* Swipe a note right to pin it, or left to move it to Trash; hold for Move to folder and more
* Desktop: three panes (folders · list · editor). iPhone: folders → list → note as pushed screens with spring transitions
* Search notes by title and text

### Reminders (push notifications)

* Sent by the server every minute, even when TrackU is closed on every device
* Delivered through [ntfy](https://ntfy.sh): set your topic in Settings
* Due-soon, overdue and hourly follow-ups; recurring reminders 3h, 2h and 1h before the routine is due
* Quiet hours (22:00–07:00 in your time zone); never sent twice

### Command Palette

* `⌘K` / `Ctrl K` from anywhere
* Search tasks, jump to any page, create a task or a note, switch theme

### Dashboard and Settings

* Done today, overdue count, time tracked and streaks
* Light, dark or follow the system theme
* Notification settings and sign out

### Authentication and Security

* Supabase Auth (email/password and Google)
* Row Level Security: every table allows a user to reach only their own rows
* Sessions refresh automatically when the PWA comes back to the foreground

## Tech Stack

### Frontend

* React 19
* Vite
* Tailwind CSS
* React Router
* TanStack React Query
* motion (spring animations and gestures)
* dnd-kit (drag and drop)
* Tiptap (rich-text editor)
* date-fns, lucide-react

### Backend and Services

* Supabase (Postgres, Auth, Realtime, Edge Functions, pg_cron)
* ntfy (push notifications)

### Deployment

* Vercel (frontend, SPA rewrite in `vercel.json`)
* Supabase (database + `send-reminders` Edge Function)

## Project Structure

```bash
├── migrations/              # SQL to run once in Supabase, in date order
├── scripts/                 # check-reminders.mjs (keeps server + app recurrence logic in sync)
├── supabase/functions/
│   └── send-reminders/      # Edge Function that sends push reminders
├── SCHEMA.sql               # base schema (tasks, tags, task_tags, …)
└── src/
    ├── components/
    │   ├── board/           # Kanban columns, cards, timers, task menu
    │   ├── calendar/        # month / week views, day panel, swipe pager
    │   ├── notes/           # Tiptap editor, folder dialog
    │   ├── recurring/
    │   ├── tasks/           # task window
    │   ├── ui/              # Pressable, Popover, BottomSheet, SwipeCard, Toast
    │   └── CommandPalette.jsx
    ├── hooks/               # useTaskActions, useNotes, useSheet, useToday, …
    ├── lib/                 # supabase client, motion presets, recurrence, notifications
    ├── pages/               # Board, Today, Calendar, Notes, Recurring, Dashboard, Settings
    ├── App.jsx
    └── main.jsx
```

## Architecture Highlights

### Optimistic, Resilient Writes

Changes show up immediately. Every write goes through `withSessionRetry`: if it fails (often an expired token after the PWA was in the background), the session is refreshed and the write is retried once. If it still fails, the change rolls back and a toast explains what happened. Destructive actions offer Undo.

### Data Layer

React Query handles caching, de-duplication and background refetch. Supabase Realtime changes are batched into a single refetch.

### Motion System

Shared spring presets (`src/lib/motion.js`) drive sheets, popovers, page pushes and press feedback, so the whole app moves as one system. motion is loaded lazily (`LazyMotion`), and Reduce Motion is respected everywhere.

### Gestures

`SwipeCard` provides iOS-style row swipes: an axis lock keeps vertical scrolling free, and a long swipe past the edge rubber-bands. It also handles long-press and right-click menus. `useSheet` gives bottom sheets drag-to-dismiss with flick velocity.

### Code Splitting

The Notes page and the Tiptap editor load only when Notes is opened.

### Server-Side Reminders

A Supabase cron job calls the `send-reminders` Edge Function every minute. A `notification_log` table guarantees that each reminder is sent at most once.

## Environment Variables

Create a `.env` file in the project root:

```env
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

Both are under Supabase → Project Settings → API.

## Installation and Local Setup

### Clone the Repository

```bash
git clone git@github.com:Udit-Rohilla/TrackU.git
```

### Navigate Into the Project

```bash
cd TrackU
```

### Install Dependencies

```bash
npm install
```

### Set Up the Database

In the Supabase SQL Editor, run these in order:

1. `SCHEMA.sql`: the base tables (tasks, tags, task_tags, subtasks, user settings…)
2. `migrations/2026-11-27-phase1.sql`: completion tracking (`completed_at`) and recurrence fixes
3. `migrations/2026-11-27-phase3-reminders.sql`: server reminders. Deploy the `send-reminders` Edge Function first (Dashboard → Edge Functions), then replace `__PROJECT_URL__` and `__ANON_KEY__` near the bottom of the file.
4. `migrations/2026-11-27-phase6-notes.sql`: Notes (folders, notes, tags). A read-only check query is at the bottom of the file.

Each migration runs in one transaction and is safe to re-run.

### Start Development Server

```bash
npm run dev
```

The application will run locally on:

```bash
http://localhost:5173
```

### Other Scripts

```bash
npm run build            # production build
npm run lint             # ESLint
npm run check:reminders  # verify the Edge Function's recurrence copy matches src/lib/recurrence.js
```

### Install on iPhone

Open the site in Safari → Share → Add to Home Screen. It then runs full-screen like a native app.

## Production Deployment

TrackU is deployed using Vercel.

### Production Workflow

* Push code to GitHub (`main`)
* Vercel builds and deploys automatically
* Environment variables are managed in the Vercel dashboard
* `vercel.json` rewrites every path to the app, so deep links like `/notes` work on reload
* Database changes ship as SQL files in `migrations/`, run once in Supabase before the deploy that needs them


## Future Improvements

Planned enhancements include:

* Notes lists with typed fields: Watchlist, Wishlist and Reading list templates, with gallery and board views
* Encrypted Vault for passwords and confidential notes: encrypted on your device, unlocked with Face ID / Touch ID
* Images in notes (private storage), plus export to Markdown, CSV and JSON
* Note search in ⌘K; link notes to tasks
* Offline support
* Real-time collaboration and shared workspaces
* Advanced analytics

## Engineering Focus

This project was built with strong emphasis on:

* Native-feeling interactions on the web
* Data correctness: recurrence maths, time zones, de-duplication, rollback
* Security by default (RLS on every table; vault planned with end-to-end encryption)
* Performance: memoised cards, isolated timers, batched realtime, lazy-loaded pages
* Production-oriented engineering and safe migrations
* Reusable component and hook systems

## Why This Project Stands Out

TrackU is not a basic CRUD project or tutorial clone. The platform demonstrates:

* Complex multi-feature workflows (Kanban, recurrence, calendar, notes, reminders)
* Gesture-driven, physically animated UI
* A server-side scheduler with exactly-once delivery
* Rich-text editing with autosave and conflict-safe writes
* Real-world deployment across Vercel and Supabase

## Author

Udit Rohilla

* GitHub: [https://github.com/Udit-Rohilla](https://github.com/Udit-Rohilla)
* LinkedIn: [https://linkedin.com/in/udit-rohilla](https://linkedin.com/in/udit-rohilla)

## License

This project is licensed under the MIT License.
