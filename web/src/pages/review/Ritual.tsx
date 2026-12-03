import type { ComponentChildren } from 'preact';
import { type Dispatch, type StateUpdater, useEffect, useId, useRef, useState } from 'preact/hooks';

import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { currentUser } from '../../sync/scope';
import { EMPTY_RITUAL, hasAnswer, readRitual, RITUAL_MAX, type RitualAnswers, type RitualField, writeRitual } from '../../review/ritual';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';

/** A small drawn mark before a question: decorative, so the name of the field is its words alone. */
function Mark({ children }: { children: ComponentChildren }) {
  return (
    <svg class="review-ritual-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const STROKE = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;

const QUESTIONS: readonly { field: RitualField; label: string; hint: string; mark: ComponentChildren }[] = [
  { field: 'worked', label: 'ما الذي نجح؟', hint: 'ولو كان صغيراً.', mark: <path d="M3 8.5l3.2 3.2L13 5" {...STROKE} /> },
  // wind, not a warning sign: a week that stumbled is not an alarm
  { field: 'stumbled', label: 'ما الذي تعثّر؟', hint: 'وصف لما حدث، بلا بحث عن مسؤول.', mark: <path d="M2 6h7.5a2 2 0 1 0-2-2M2 9.5h10a2 2 0 1 1-2 2M2 13h4" {...STROKE} /> },
  { field: 'next', label: 'ما الخطوة الصغيرة القادمة؟', hint: 'خطوة واحدة تكفي.', mark: <path d="M3 8h9M8.5 4l4 4-4 4" {...STROKE} /> },
];

type Status = 'none' | 'saved' | 'failed';

export interface RitualDraft {
  answers: RitualAnswers;
  setAnswers: Dispatch<StateUpdater<RitualAnswers>>;
  status: Status;
  setStatus: Dispatch<StateUpdater<Status>>;
}

/** The words of the week being typed. The week tab holds them above its loading frame, so the
 *  tab going back to loading (the plan read again, the connection back) does not drop them. */
export function useRitualDraft(start: Day): RitualDraft {
  const [answers, setAnswers] = useState<RitualAnswers>(() => readRitual(start) ?? EMPTY_RITUAL);
  const [status, setStatus] = useState<Status>(() => (readRitual(start) === undefined ? 'none' : 'saved'));

  // another week (the week turned over, or the week start changed): that week's own words. Not at the
  // first render, which already read them: an effect then would wipe what was typed in the meantime.
  const shown = useRef(start);
  useEffect(() => {
    if (shown.current === start) return;
    shown.current = start;
    const kept = readRitual(start);
    setAnswers(kept ?? EMPTY_RITUAL);
    setStatus(kept === undefined ? 'none' : 'saved');
  }, [start]);

  return { answers, setAnswers, status, setStatus };
}

export interface RitualProps {
  /** The first and last day of the week, from the person's own week start. */
  start: Day;
  end: Day;
  draft: RitualDraft;
}

/** «طقس الأسبوع» (م9): three optional questions about the week, kept on this device only (see
 *  `review/ritual.ts`). Nothing is sent: not to the server, and never to the AI. Saving needs one
 *  answer and a signed-in person, and the page says which is missing. */
export function Ritual({ start, end, draft }: RitualProps) {
  const id = useId();
  const { answers, setAnswers, status, setStatus } = draft;

  const signedIn = currentUser() !== null;
  const filled = hasAnswer(answers);
  const reason = !signedIn ? 'الحفظ على هذا الجهاز يحتاج تسجيل الدخول' : !filled ? 'يلزم جواب واحد على الأقل للحفظ' : null;

  const change = (field: RitualField, value: string): void => {
    setAnswers((prev) => ({ ...prev, [field]: value.slice(0, RITUAL_MAX) }));
    setStatus('none');
  };
  const save = (): void => {
    if (reason !== null) return;
    setStatus(writeRitual(start, answers) ? 'saved' : 'failed');
  };

  return (
    <Card title="طقس الأسبوع">
      <div class="review-ritual">
        <p class="review-range">
          <span>{`الفترة: من ${fmt.dayShort(start)} إلى ${fmt.dayShort(end)}`}</span>{' '}
          <span class="review-hijri" dir="auto">{`${fmt.hijri(start)} – ${fmt.hijri(end)}`}</span>
        </p>
        <p class="review-ritual-note">الكتابة اختيارية. تُحفظ الإجابات على هذا الجهاز فقط، وتُمحى عند تسجيل الخروج.</p>
        {QUESTIONS.map(({ field, label, hint, mark }) => {
          const fieldId = `${id}-${field}`;
          const value = answers[field];
          const counted = value.length >= RITUAL_MAX * 0.8;
          return (
            <div class="field" key={field}>
              <label class="field-label review-ritual-label" for={fieldId}>
                <Mark>{mark}</Mark>
                {label}
              </label>
              <textarea
                id={fieldId}
                class="field-input field-textarea"
                rows={3}
                maxLength={RITUAL_MAX}
                value={value}
                aria-describedby={counted ? `${fieldId}-hint ${fieldId}-count` : `${fieldId}-hint`}
                onInput={(event) => change(field, event.currentTarget.value)}
              />
              <p id={`${fieldId}-hint`} class="field-hint">
                {hint}
              </p>
              {counted && (
                <p id={`${fieldId}-count`} class="field-count">
                  {fmt.num(value.length)} / {fmt.num(RITUAL_MAX)}
                </p>
              )}
            </div>
          );
        })}
        <div class="review-ritual-save">
          <Button disabled={reason !== null} aria-describedby={reason === null ? undefined : `${id}-reason`} onClick={save}>
            حفظ المراجعة
          </Button>
          {reason !== null && (
            <p id={`${id}-reason`} class="review-ritual-status">
              {reason}
            </p>
          )}
          {status === 'saved' && reason === null && (
            <p class="review-ritual-status" role="status">
              حُفظت على هذا الجهاز.
            </p>
          )}
          {status === 'failed' && (
            <p class="review-ritual-status" role="alert">
              تعذّر الحفظ على هذا الجهاز. قد تكون مساحة التخزين ممتلئة أو محجوبة.
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
