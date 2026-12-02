import { useState } from 'preact/hooks';

import type { Day, WeekStart } from '../../domain/types';
import { Button } from '../../ui/Button';
import { Chips } from '../../ui/Chips';
import { Field } from '../../ui/Field';
import { type ChipId, DEFAULT_CHIP, dueChips } from '../../tasks/chips';
import { checkText, TASK_TITLE_MAX, TaskInvalid } from '../../tasks/save-task';
import type { Scope } from '../../tasks/types';

export interface QuickAddProps {
  scope: Scope;
  today: Day;
  weekStart: WeekStart;
  /** Adds the task; resolves with true when it was queued, false when it could not be (the page says so). */
  onAdd(task: { title: string; due_day: Day | null }): Promise<boolean>;
}

/** The inline add: a title, the date chips, Enter adds. The date starts from the scope (اليوم → today,
 *  القادمة → tomorrow, بلا موعد → none). An empty title is said in a neutral line, nothing is sent. */
export function QuickAdd({ scope, today, weekStart, onAdd }: QuickAddProps) {
  const [title, setTitle] = useState('');
  const [chip, setChip] = useState<ChipId>(DEFAULT_CHIP[scope]);
  const [said, setSaid] = useState<string | undefined>();
  const chips = dueChips(today, weekStart);

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    try {
      const text = checkText(title, null).title;
      // what was typed stays when nothing was saved
      if (await onAdd({ title: text, due_day: chips.find((c) => c.id === chip)?.due ?? null })) {
        setTitle('');
        setSaid(undefined);
      }
    } catch (error: unknown) {
      if (!(error instanceof TaskInvalid)) throw error;
      setSaid(error.message);
    }
  };

  return (
    <form class="task-quick" onSubmit={(event) => void submit(event)} noValidate>
      <div class="task-quick-row">
        <Field
          label="إضافة سريعة"
          placeholder="مهمة جديدة: عنوان قصير"
          value={title}
          maxLength={TASK_TITLE_MAX}
          autoComplete="off"
          hint={said}
          onInput={(value) => {
            setTitle(value);
            if (said !== undefined) setSaid(undefined);
          }}
        />
        <Button type="submit" class="task-quick-add">
          إضافة
        </Button>
      </div>
      <Chips
        label="موعد المهمة المضافة"
        options={chips.map((c) => ({ value: c.id, label: c.label }))}
        selected={[chip]}
        onChange={(next) => setChip(next.find((id) => id !== chip) ?? chip)}
      />
    </form>
  );
}
