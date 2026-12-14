import { useEffect, useState } from 'preact/hooks';

import { scopeTicket } from '../../data/cache';
import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { onPersonChange } from '../../sync/scope';
import { useTasks } from '../../tasks/useTasks';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { chosenItems, freshRitual, planItems, type PlanItem, readRitual, type RitualState, saveRitual } from './ritual';

export interface PlanStepProps {
  day: Day;
  /** Puts the chosen tasks into the free priority slots; resolves how many went in. */
  onAdopt(items: readonly PlanItem[]): number;
}

/** The planning step of the morning (V2-P5, 2ج): one choice. The late tasks first, then those due today
 *  (chosen until the person changes it), and «بدء اليوم», which fills the free priority slots and folds the
 *  step to one line. Nothing shows when the day has no open task, or the tasks cannot be read (the tasks
 *  page says why). */
export function PlanStep({ day, onAdopt }: PlanStepProps) {
  const tasks = useTasks();
  const [ritual, setRitual] = useState<RitualState>(() => freshRitual(day));

  useEffect(() => {
    let live = true;
    void readRitual(day).then((saved) => {
      if (live && saved !== null) setRitual(saved);
    });
    // The step is the person's: a change of person in this tab forgets it on screen.
    const off = onPersonChange(() => setRitual(freshRitual(day)));
    return () => {
      live = false;
      off();
    };
  }, [day]);

  const items = planItems(tasks.items, day);
  if (items.length === 0 && !ritual.started) return null;
  const chosen = chosenItems(ritual.picked, items);

  const keep = (next: RitualState): void => {
    setRitual(next);
    void saveRitual(next, scopeTicket());
  };
  const toggle = (item: PlanItem): void => {
    const base = ritual.picked ?? chosen.map((i) => i.task.id);
    const on = base.includes(item.task.id);
    keep({ ...ritual, picked: on ? base.filter((id) => id !== item.task.id) : [...base, item.task.id] });
  };
  const start = (): void => keep({ ...ritual, started: true, adopted: onAdopt(chosen) });

  if (ritual.started) {
    const moved = ritual.adopted > 0 ? ` · انتقل إلى الأولويات: ${fmt.num(ritual.adopted)}` : '';
    return (
      <section class="day-section day-plan day-plan-folded" aria-labelledby="m-plan">
        <div class="day-plan-fold">
          <h3 id="m-plan" class="day-h">
            بدأ اليوم
          </h3>
          <p class="day-note" role="status">
            {chosen.length > 0 ? `${fmt.num(chosen.length)} مختارة${moved}` : 'بلا مهام مختارة'}
          </p>
        </div>
        <Button onClick={() => keep({ ...ritual, started: false })}>تعديل الاختيار</Button>
      </section>
    );
  }

  const group = (title: string, list: PlanItem[]) =>
    list.length === 0 ? null : (
      <fieldset class="day-plan-group">
        <legend class="day-plan-legend">{title}</legend>
        <ul class="day-plan-list">
          {list.map((item) => (
            <li key={item.task.id}>
              <label class="day-plan-row">
                <input type="checkbox" checked={chosen.includes(item)} onChange={() => toggle(item)} />
                <span class="day-plan-title" dir="auto">
                  {item.task.title}
                </span>
                {item.late && item.task.due_day && <Badge tone="late">{`متأخرة · ${fmt.day(item.task.due_day)}`}</Badge>}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    );

  return (
    <section class="day-section day-plan" aria-labelledby="m-plan">
      <h3 id="m-plan" class="day-h">
        مهام اليوم
      </h3>
      <p class="day-sub">المتأخرة أولاً، ثم المستحقة اليوم. المختار يملأ خانات الأولويات الفارغة.</p>
      {group('متأخرة', items.filter((i) => i.late))}
      {group('مستحقة اليوم', items.filter((i) => !i.late))}
      <div class="day-plan-foot">
        <p class="day-note" role="status">{`المختار: ${fmt.num(chosen.length)}`}</p>
        <Button variant="primary" disabled={chosen.length === 0} onClick={start}>
          بدء اليوم
        </Button>
      </div>
    </section>
  );
}
