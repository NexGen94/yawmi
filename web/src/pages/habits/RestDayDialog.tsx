import { useEffect, useId, useState } from 'preact/hooks';

import { fromOrdinal, toOrdinal } from '../../domain/days';
import { REST_BACK_DAYS, REST_REASON_WORD, type RestChoice, restDaysOf } from '../../habits/rest-day';
import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';

export interface RestDayDialogProps {
  open: boolean;
  /** How many habits become rest today. */
  count: number;
  /** Called with the choice when `range` is given and it is not «today, one day, no reason»; else with nothing
   *  (the rest of today, as before). */
  onConfirm(choice?: RestChoice): void;
  onClose(): void;
  /** V3-08: a rest from a day of the last week, with a reason and a length. Left out, the dialog is today's only. */
  range?: {
    today: string;
    /** How many habit-days a choice covers (the page knows the habits and their logs). */
    preview(choice: RestChoice): number;
  };
}

const habitsWord = (n: number): string => (n === 1 ? 'عادة واحدة' : fmt.countAfter(n, 'habit'));

const LENGTHS: readonly { days: number; label: string }[] = [
  { days: 1, label: 'يوم واحد' },
  { days: 3, label: '3 أيام' },
  { days: 7, label: 'أسبوع' },
  // «أسبوعان» (§3.6) waits for the server: a start at most 7 days back leaves 8 days it keeps, never 14.
];

const isToday = (choice: RestChoice, today: string): boolean => choice.start === today && choice.days === 1 && choice.reason === null;

/** «يوم راحة»: one gentle, free, unlimited choice. No reason is needed and nothing is owed. With `range`, the rest can
 *  start on a day of the last week, run several days and carry a reason; days ahead of today are not kept (the server
 *  keeps none), and a day that holds a log is left as it is. */
export function RestDayDialog({ open, count, onConfirm, onClose, range }: RestDayDialogProps) {
  const today = range?.today ?? '';
  const [choice, setChoice] = useState<RestChoice>({ start: today, days: 1, reason: null });
  const startId = useId();
  useEffect(() => {
    if (open) setChoice({ start: today, days: 1, reason: null });
  }, [open, today]);

  const plain = range === undefined || isToday(choice, today);
  const shown = plain ? count : range.preview(choice);
  const keepable = range === undefined ? 1 : toOrdinal(today) - toOrdinal(choice.start) + 1;
  const starts = range === undefined ? [] : Array.from({ length: REST_BACK_DAYS + 1 }, (_, i) => fromOrdinal(toOrdinal(today) - i));
  const kept = range === undefined ? [] : restDaysOf(choice, today);

  return (
    <Dialog
      open={open}
      title="يوم راحة"
      onClose={onClose}
      actions={
        <>
          <Button variant="primary" disabled={shown === 0} onClick={() => onConfirm(plain ? undefined : choice)}>
            تأكيد يوم الراحة
          </Button>
          <Button onClick={onClose}>لاحقاً</Button>
        </>
      }
    >
      <p class="rest-lead">لا يُحتسب شيء، والسلسلة محفوظة.</p>
      {range && (
        <div class="rest-range">
          <div class="field">
            <label class="field-label" htmlFor={startId}>
              من يوم
            </label>
            <select
              class="field-input"
              id={startId}
              value={choice.start}
              onChange={(event) => {
                const start = event.currentTarget.value;
                const room = toOrdinal(today) - toOrdinal(start) + 1;
                setChoice((c) => ({ ...c, start, days: c.days > room ? 1 : c.days }));
              }}
            >
              {starts.map((d) => (
                <option key={d} value={d}>
                  {d === today ? `اليوم، ${fmt.day(d)}` : fmt.day(d)}
                </option>
              ))}
            </select>
          </div>
          <fieldset class="rest-choices">
            <legend class="field-label">المدة</legend>
            {LENGTHS.map((l) => (
              <label key={l.days} class="rest-choice">
                <input
                  type="radio"
                  name="rest-length"
                  checked={choice.days === l.days}
                  disabled={l.days > keepable}
                  onChange={() => setChoice((c) => ({ ...c, days: l.days }))}
                />
                <span>{l.label}</span>
              </label>
            ))}
          </fieldset>
          <fieldset class="rest-choices">
            <legend class="field-label">السبب (اختياري)</legend>
            <label class="rest-choice">
              <input type="radio" name="rest-reason" checked={choice.reason === null} onChange={() => setChoice((c) => ({ ...c, reason: null }))} />
              <span>بلا سبب</span>
            </label>
            {(Object.keys(REST_REASON_WORD) as NonNullable<RestChoice['reason']>[]).map((r) => (
              <label key={r} class="rest-choice">
                <input type="radio" name="rest-reason" checked={choice.reason === r} onChange={() => setChoice((c) => ({ ...c, reason: r }))} />
                <span>{REST_REASON_WORD[r]}</span>
              </label>
            ))}
          </fieldset>
          <p class="rest-note">الأيام القادمة لا تُحفظ مسبقاً: تبدأ الراحة من يوم مضى حتى 7 أيام، وتنتهي اليوم على الأكثر.</p>
        </div>
      )}
      {plain ? (
        count > 0 ? (
          <p>{`يصير اليوم «يوم راحة» في ${habitsWord(count)}: المجدولة اليوم ولم يُسجَّل فيها شيء.`}</p>
        ) : (
          <p>لا عادة مجدولة اليوم بلا تسجيل.</p>
        )
      ) : shown > 0 ? (
        <p>{`يصير «يوم راحة» من ${fmt.day(kept[0] ?? today)} إلى ${fmt.day(kept[kept.length - 1] ?? today)}: ${fmt.num(shown)} من أيام العادات المجدولة بلا تسجيل.`}</p>
      ) : (
        <p>لا يوم مجدول بلا تسجيل في هذه المدة.</p>
      )}
      <p class="rest-note">العادات التي سُجّل فيها شيء اليوم تبقى كما هي. يمكن التراجع من الإشعار ما دام التسجيل غير مُرسل، وتسجيل العادة لاحقاً اليوم يستبدل يوم الراحة.</p>
    </Dialog>
  );
}
