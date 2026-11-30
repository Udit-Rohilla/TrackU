# Engineering review — Tasks v2 (30 Nov 2026)
Reviewer: independent Claude subagent (Sonnet), read-only, static (diff + new files; did not run app or SQL).

| # | Sev | Finding | Status |
|---|---|---|---|
| 1 | High | Drag between two Started statuses reset a running timer (time lost) | Fixed — timer carries on (BoardPage drag) |
| 2 | High | status_id-only writes skipped completed_at (phase1 trigger is `UPDATE OF status`) | Fixed — sync trigger sets/clears completed_at; tested |
| 3 | High | Changing a status's type left its tasks inconsistent (wrong legacy text, timers) | Fixed — type locked while the status has tasks |
| 4 | Med | Moving tasks off a deleted status left timers running | Fixed — trigger banks time + writes time_logs; tested (40 min) |
| 5 | Med | Hold/resume from a custom Started status returned to built-in "In progress" | Fixed — hold button only on built-in In progress / On hold |
| 6 | Med | Hidden empty columns couldn't receive drops | Fixed — all statuses render while dragging |
| 7 | Med | Backfill wrote a fake "moved" activity row per task | Fixed — first link not logged; tested (0 rows) |
| 8 | Med | ensure_task_statuses trusted its uid arg; concurrent seeding could duplicate | Fixed — own uid only + advisory lock; tested |
| 9 | Low | priority 'none' rendered "undefined"/unstyled in Calendar | Fixed (WeekView, DayPanel) |
| 10 | Low | Search matched HTML tags in rich descriptions | Fixed — tags stripped (Board, Today, Recurring) |
| – | Note | Canceled maps to legacy 'done' → Dashboard counts canceled as completed | Open — needs Udit's call |
Second review cycle: not run (fixes verified by SQL tests + browser re-check).
