import { useId, useRef, useState } from 'preact/hooks';

import type { Day, WeekStart } from '../../domain/types';
import { Button } from '../../ui/Button';
import { Chips } from '../../ui/Chips';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import { NotesThreadMount } from '../../notes-thread';
import { type ChipId, dueChips } from '../../tasks/chips';
import type { GoalChoice } from '../../tasks/goals';
import { checkText, TASK_NOTE_MAX, TASK_TITLE_MAX, TaskInvalid } from '../../tasks/save-task';
import type { TaskItem } from '../../tasks/types';
import { SAVE_FAILED } from '../../tasks/words';
import { AlertSelect } from '../calendar/AlertSelect';
import { alertFields, alertMinutes, alertOptions, isTime } from '../calendar/alerts';

export interface TaskFormValues {
  title: string;
  due_day: Day | null;
  goal_ref: string | null;
  note: string | null;
  /** `HH:MM` or none; none without a day (V2-P10). */
  due_time: string | null;
  alert_minutes: number[];
}

export interface TaskFormProps {
  /** The task being edited; none for a new one. */
  task?: TaskItem;
  today: Day;
  weekStart: WeekStart;
  /** What a new task starts with (the date of the scope, the goal of the filter). */
  defaults: { due_day: Day | null; goal_ref: string | null };
  /** The goals that exist, and the title of one the task has that the list does not (a milestone). */
  goals: readonly GoalChoice[];
  goalTitleOf(ref: string): string | null;
  onSave(values: TaskFormValues): Promise<void>;
  onArchive(): Promise<void>;
  onClose(): void;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The day a date field holds: a day, none (empty), or `false` while the text is not a day yet. */
function dayOf(text: string): Day | null | false {
  if (text === '') return null;
  if (!ISO.test(text)) return false;
  const [y, m, d] = text.split('-').map(Number) as [number, number, number];
  const real = new Date(Date.UTC(y, m - 1, d));
  return real.getUTCFullYear() === y && real.getUTCMonth() === m - 1 && real.getUTCDate() === d ? text : false;
}

/** «مهمة جديدة» and «تعديل المهمة»: a bottom sheet under 600px and a dialog above (the shared Dialog), with
 *  title, day (chips and a date field), the time and two alerts once there is a day, goal, note. One primary: «حفظ المهمة». */
export function TaskForm({ task, today, weekStart, defaults, goals, goalTitleOf, onSave, onArchive, onClose }: TaskFormProps) {
  const formId = useId();
  const goalId = useId();
  const titleBox = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(task?.title ?? '');
  const [dateText, setDateText] = useState(task ? (task.due_day ?? '') : (defaults.due_day ?? ''));
  const [goal, setGoal] = useState<string>(task ? (task.goal_ref ?? '') : (defaults.goal_ref ?? ''));
  const [note, setNote] = useState(task?.note ?? '');
  const [timeText, setTimeText] = useState(task?.due_time ?? '');
  const [firstAlert, setFirstAlert] = useState(() => alertFields(task?.alert_minutes)[0]);
  const [secondAlert, setSecondAlert] = useState(() => alertFields(task?.alert_minutes)[1]);
  const [said, setSaid] = useState<string | undefined>();
  // the write itself failed (the outbox could not be written): the form stays, with what was typed
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  // a new note typed in the thread and not added: saving or closing warns once, then goes ahead (V2-P7)
  const draft = useRef('');
  const [warned, setWarned] = useState(false);
  const holdForDraft = (): boolean => {
    if (draft.current.trim() === '' || warned) return false;
    setWarned(true);
    return true;
  };
  const close = (): void => {
    if (!holdForDraft()) onClose();
  };

  const chips = dueChips(today, weekStart);
  const due = dayOf(dateText);
  const chipOn = due === false ? undefined : chips.find((c) => c.due === due)?.id;
  const known = goals.some((g) => g.ref === goal);
  const extra = goal !== '' && !known ? (goalTitleOf(goal) ?? 'هدف غير معروف') : null;

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (busy || holdForDraft()) return;
    setLost(false);
    if (due === false) {
      setSaid('التاريخ غير مكتمل: الصيغة سنة-شهر-يوم، مثل 2026-12-08.');
      return;
    }
    if (timeText !== '' && !isTime(timeText)) {
      setSaid('الوقت غير مكتمل: الصيغة ساعة:دقيقة، مثل 09:30.');
      return;
    }
    try {
      const text = checkText(title, note);
      setBusy(true);
      // a time and alerts belong to a day: a task without one keeps neither
      const schedule = due === null ? { due_time: null, alert_minutes: [] } : { due_time: timeText === '' ? null : timeText, alert_minutes: alertMinutes(firstAlert, secondAlert) };
      await onSave({ ...text, due_day: due, goal_ref: goal === '' ? null : goal, ...schedule });
    } catch (error: unknown) {
      if (error instanceof TaskInvalid) {
        setSaid(error.message);
        titleBox.current?.querySelector('input')?.focus();
      } else {
        setLost(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const archive = async (): Promise<void> => {
    if (busy) return;
    setLost(false);
    setBusy(true);
    try {
      await onArchive();
    } catch {
      setLost(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={task ? 'تعديل المهمة' : 'مهمة جديدة'}
      onClose={close}
      actions={
        <>
          <Button variant="primary" type="submit" form={formId} disabled={busy}>
            حفظ المهمة
          </Button>
          <Button onClick={close}>إلغاء</Button>
          {task && (
            <Button class="task-archive" onClick={() => void archive()} disabled={busy}>
              أرشفة المهمة
            </Button>
          )}
        </>
      }
    >
      <form id={formId} class="task-form" onSubmit={(event) => void submit(event)} noValidate>
        <div ref={titleBox}>
          <Field
            label="العنوان"
            value={title}
            maxLength={TASK_TITLE_MAX}
            required
            autoComplete="off"
            hint={said ?? 'ما يتكرر يُضاف عادة، لا مهمة.'}
            onInput={(value) => {
              setTitle(value);
              setSaid(undefined);
            }}
          />
        </div>
        <div class="task-fieldset">
          <Chips
            label="الموعد"
            options={chips.map((c) => ({ value: c.id, label: c.label }))}
            selected={chipOn === undefined ? [] : [chipOn]}
            onChange={(next) => {
              const id = next.find((v) => v !== chipOn) ?? chipOn;
              const chip = chips.find((c) => c.id === (id as ChipId | undefined));
              if (chip) setDateText(chip.due ?? '');
            }}
          />
          <Field
            label="يوم محدد"
            type="date"
            value={dateText}
            onInput={(value) => {
              setDateText(value);
              setSaid(undefined);
            }}
          />
        </div>
        {due !== null && due !== false && (
          <div class="task-fieldset">
            <Field label="الوقت (اختياري)" type="time" value={timeText} onInput={(value) => (setTimeText(value), setSaid(undefined))} />
            <AlertSelect label="التنبيه" value={firstAlert} options={alertOptions(timeText !== '')} onChange={setFirstAlert} />
            <AlertSelect label="التنبيه الثاني" value={secondAlert} options={alertOptions(timeText !== '')} onChange={setSecondAlert} />
          </div>
        )}
        <div class="field">
          <label class="field-label" for={goalId}>
            الهدف (اختياري)
          </label>
          <select class="field-input task-goal-select" id={goalId} value={goal} onChange={(event) => setGoal(event.currentTarget.value)}>
            <option value="">بلا هدف</option>
            {extra !== null && <option value={goal}>{extra}</option>}
            {goals.map((g) => (
              <option key={g.ref} value={g.ref}>
                {g.title}
              </option>
            ))}
          </select>
        </div>
        <Field label="ملاحظة المهمة (اختيارية)" multiline value={note} maxLength={TASK_NOTE_MAX} onInput={setNote} />
        {lost && (
          <p class="field-hint" role="alert">
            {SAVE_FAILED}
          </p>
        )}
      </form>
      {warned && (
        <p class="field-hint" role="alert">
          في الملاحظات نص لم يُضَف إلى السلسلة بعد: «إضافة الملاحظة» تضيفه، والضغط ثانيةً يمضي دونه.
        </p>
      )}
      {task && (
        <NotesThreadMount
          kind="task"
          item={task.id}
          onDraft={(text) => {
            draft.current = text;
            setWarned(false);
          }}
        />
      )}
    </Dialog>
  );
}
