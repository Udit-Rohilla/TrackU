-- Read-only preflight for 2026-12-12-child-row-ownership.sql.
-- Returns only aggregate counts; run before the migration to identify legacy
-- owner mismatches. Existing malformed children remain visible to neither
-- owner after the policy is applied and should be repaired by an admin.
SELECT 'task_tags: task/tag owner mismatch' AS check_name, count(*) AS row_count
FROM public.task_tags j
JOIN public.tasks t ON t.id = j.task_id
JOIN public.tags g ON g.id = j.tag_id
WHERE t.user_id <> g.user_id
UNION ALL
SELECT 'subtasks: child/task owner mismatch', count(*)
FROM public.subtasks c JOIN public.tasks t ON t.id = c.task_id
WHERE c.user_id <> t.user_id
UNION ALL
SELECT 'time_logs: child/task owner mismatch', count(*)
FROM public.time_logs c JOIN public.tasks t ON t.id = c.task_id
WHERE c.user_id <> t.user_id
UNION ALL
SELECT 'recurring_history: child/task owner mismatch', count(*)
FROM public.recurring_history c JOIN public.tasks t ON t.id = c.task_id
WHERE c.user_id <> t.user_id;
