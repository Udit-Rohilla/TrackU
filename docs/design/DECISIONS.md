# Decisions

## Approved (earlier, carried over)
- Font: Geist Variable (self-hosted). Accent: purple. Libraries: motion, React Query, Tiptap, dnd-kit.
- Tools installed for this overhaul: Impeccable, Emil Kowalski skills (11), Playwright MCP — project-scoped.

- D1 Roadmap and phase order — approved 29 Nov.
- D2 Phase 0 foundations — approved 29 Nov (built on branch design/overhaul).
- D3 Concepts on the Board screen, Geist vs Inter vs a display face — approved 29 Nov (as proposed).

- D6 Visual direction: **A · Ledger** (Geist, ink, dense rows, colour only for meaning) — approved 29 Nov. Done tasks: muted + filled check, **no strikethrough**.

## Pending (awaiting Udit)
- D7 Commit Phase 0 + prototypes — on hold until Udit says so.
- D8 Hi-fi Board prototype — superseded by v2 request (Linear-like cards, inline status/priority).
- D9–D11 approved 29 Nov ("approve all"), plus: empty statuses are hidden on the Board.
- D9 Custom statuses with a type (Backlog / Not started / Started / Completed / Canceled); app logic keys off type. Needs `task_statuses` table + `tasks.status_id`, keeping `tasks.status` synced for the reminder server. Prototype: prototypes/board-v2.html.
- D10 Priority: 5 levels (No priority, Urgent, High, Medium, Low) with bar icons.
- D11 Description (rich text, reuse Tiptap on `tasks.notes`), comments (`task_comments`), activity log (`task_activity`, written by a DB trigger) in the task detail.
- D12 Board look: Linear-like cards (v2) vs Ledger rows (approved A). Recommendation: cards on Board, Ledger rows in Today/lists.
- D4 Mobile navigation model (5 tabs + More vs current 7).
- D5 Whether dark mode is in scope for the first slice.

## Rejected
- B · Paper, C · Signal as directions; the A + deadline-warmth edge hybrid (29 Nov).
- Strikethrough on done tasks (29 Nov).

## 7 Dec 2026 — Motion v2 (ChatGPT-iOS feel)
Blur + fade instead of plain fades or slides for pages, menus and backdrops; springs with a small bounce for menus and the tab pill. Cards lose borders for soft fills. Last opened tab is restored on launch. Approved by Udit after the motion-v2 demo.

- 2026-12-08: Notes parity with the iPhone app: fuller toolbar (undo/redo, strike, numbered, indent, quote, divider), Copy all text + Share, smart title paste, chip drag-reorder (localStorage), folder Move up/down, phone New note button bottom-right above the tab bar (header + is desktop-only). Approved by Udit ("add them in the web as well").

## 10 Dec 2026 · Notes table paste
- Preserve native table rows, header cells and inline marks when pasting Claude responses. Scroll wide tables within the note. Use the existing ProseMirror table plugin in both clients. Avoid editing a new table in an older client.
