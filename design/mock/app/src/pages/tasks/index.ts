/* The tasks group's public pieces, for other groups (the goal page «تحت هذا الهدف», home):
   - TaskRow({ task, onOpen?, onBeforeToggle?, hideGoal?, showToToday? }): one task in the habit row's
     rhythm; the check toggles it through taskActions (toast + «تراجع»); `onOpen(id)` makes the title a
     button that opens the form; `hideGoal` drops the goal chip (on the goal's own page).
   - TaskFormLayer({ open, taskId?, defaults?: { due?, goalRef?, title? }, onClose, lockGoal?, onSaved? }):
     the create/edit form, a sheet at 390 and a dialog at 768/1440; `taskId` edits (with «حذف المهمة»),
     no `taskId` creates; `lockGoal` fixes the goal from `defaults.goalRef`.
   - TodayTasksCard(): home's «مهام اليوم» (renders nothing when no task is due today).
   - useLateItems() (the late items with the overdue tasks joined as the «task» kind) / LateTaskRow /
     LateTaskLi: the home late list's task rows. */
export { TaskRow, type TaskRowProps } from './TaskRow'
export { TaskFormLayer, type TaskFormLayerProps } from './TaskForm'
export { TodayTasksCard, LateTaskRow, LateTaskLi, useLateItems } from './HomeTasks'
export { dueWord, doneWord, estimateShort, estimateLong } from './tk-format'
