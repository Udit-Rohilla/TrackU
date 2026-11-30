# TrackU — project rules

- Before design work, read `docs/design/PROGRESS.md`, then DESIGN.md / MOTION.md / DECISIONS.md as relevant. Update PROGRESS.md and DECISIONS.md before ending a session.
- Medium or major changes (visual identity, components, layout/navigation, mobile patterns, new animations/gestures, dependencies, features, deploys) need Udit's explicit approval first. Minor fixes and already-approved patterns don't.
- Ask before every commit and every push. Never deploy or touch production data without asking.
- Live DB differs from SCHEMA.sql: write SQL guarded, transactional, re-runnable; Udit runs it himself.
- Design skills: `impeccable` (visual/anti-slop), Emil Kowalski skills (motion), Playwright MCP (visual QA). Load per task, not all at once.
- Verify with `npx vite build`, `npx eslint .` (14 pre-existing errors), and a browser check; never claim device behaviour from emulation.
- Testing on Udit's real account: never touch his existing tasks or notes. Write-tests only on items tagged "Testing" that you created; read-only checks otherwise.
