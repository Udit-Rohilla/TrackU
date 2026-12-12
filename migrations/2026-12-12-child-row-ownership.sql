-- Enforce that task children and task-tag links belong to the same signed-in
-- owner as their parent rows. Safe to re-run; policy replacement is atomic.
BEGIN;

DROP POLICY IF EXISTS "task_tags: user owns rows" ON public.task_tags;
CREATE POLICY "task_tags: user owns rows" ON public.task_tags FOR ALL
  USING (
    EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_tags.task_id AND t.user_id = auth.uid())
    AND EXISTS (SELECT 1 FROM public.tags g WHERE g.id = task_tags.tag_id AND g.user_id = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_tags.task_id AND t.user_id = auth.uid())
    AND EXISTS (SELECT 1 FROM public.tags g WHERE g.id = task_tags.tag_id AND g.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "subtasks: user owns rows" ON public.subtasks;
CREATE POLICY "subtasks: user owns rows" ON public.subtasks FOR ALL
  USING (auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.tasks t WHERE t.id = subtasks.task_id AND t.user_id = auth.uid()
  ))
  WITH CHECK (auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.tasks t WHERE t.id = subtasks.task_id AND t.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "time_logs: user owns rows" ON public.time_logs;
CREATE POLICY "time_logs: user owns rows" ON public.time_logs FOR ALL
  USING (auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.tasks t WHERE t.id = time_logs.task_id AND t.user_id = auth.uid()
  ))
  WITH CHECK (auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.tasks t WHERE t.id = time_logs.task_id AND t.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "recurring_history: user owns rows" ON public.recurring_history;
CREATE POLICY "recurring_history: user owns rows" ON public.recurring_history FOR ALL
  USING (auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.tasks t WHERE t.id = recurring_history.task_id AND t.user_id = auth.uid()
  ))
  WITH CHECK (auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.tasks t WHERE t.id = recurring_history.task_id AND t.user_id = auth.uid()
  ));

COMMIT;
