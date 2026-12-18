/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import { emptyForm, type HabitForm } from '../../habits/form';
import { FAILED_MESSAGE, OFFLINE_MESSAGE, saveHabit, TIMEOUT_MESSAGE } from '../../habits/save';
import { START_SMALL } from '../../habits/EmptyStart';
import { formFromTemplate, HABIT_TEMPLATES, type HabitTemplate } from '../../habits/templates';
import { userToday } from '../../lib/calendar';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import './first.css';

/** The areas of the first step, each with the templates that belong to it (the templates themselves are W1's). */
export const AREAS: readonly { id: string; title: string; templates: readonly string[] }[] = [
  { id: 'body', title: 'الصحة والحركة', templates: ['water', 'walk', 'stretch', 'move', 'workout'] },
  { id: 'rest', title: 'النوم والراحة', templates: ['sleep', 'screens', 'breathe'] },
  { id: 'learn', title: 'التعلّم', templates: ['read', 'learn'] },
  { id: 'order', title: 'التنظيم', templates: ['bed', 'plan', 'tidy', 'journal'] },
  { id: 'people', title: 'العلاقات', templates: ['reach'] },
];

/** The free wording, as a choice of the second step. */
const FREE = 'free';
const ALL_DAYS = 0b1111111;

function templatesOf(area: string | null): readonly HabitTemplate[] {
  const ids = AREAS.find((a) => a.id === area)?.templates;
  return ids === undefined ? HABIT_TEMPLATES : HABIT_TEMPLATES.filter((t) => ids.includes(t.id));
}

/** The choice the second step starts on: the smallest template when the area holds it, else the area's first. */
function firstChoice(area: string | null): string {
  const list = templatesOf(area);
  return list.some((t) => t.id === START_SMALL) ? START_SMALL : (list[0]?.id ?? START_SMALL);
}

/** The minutes of one go, said as the editor's library says them. */
const minutesWord = (t: HabitTemplate): string => (t.minutes <= 1 ? 'لمسة واحدة' : `${t.minutes} دقائق أو أقل`);

/** `/habits/first` «العادة الأولى» (V3-08): a habit in three steps (the area, one small step, a reminder if wanted),
 *  each with «تخطّي». It is saved by the editor's own save (the same checks, the same request), then its page opens.
 *  Nothing is saved before the last step. */
export default function FirstHabitPage() {
  const location = useLocation();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [area, setArea] = useState<string | null>(null);
  const [choice, setChoice] = useState<string>(START_SMALL);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const timeId = useId();
  const first = useRef(true);

  // Each new step takes the focus to its heading, so a screen reader hears where it is (not on the first render).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  const toStep2 = (picked: string | null): void => {
    setArea(picked);
    setChoice((current) => (templatesOf(picked).some((t) => t.id === current) || current === FREE ? current : firstChoice(picked)));
    setError('');
    setStep(2);
  };

  const toStep3 = (skip: boolean): void => {
    if (skip) {
      setChoice(START_SMALL);
    } else if (choice === FREE && title.trim() === '') {
      setError('اسم العادة مطلوب، أو خطوة من القائمة.');
      return;
    }
    setError('');
    setStep(3);
  };

  const formOf = (withReminder: boolean): HabitForm => {
    const today = userToday();
    const base = choice === FREE ? { ...emptyForm(today), title_ar: title.trim() } : (formFromTemplate(choice, today) ?? emptyForm(today));
    return { ...base, reminders: withReminder && time !== '' ? [{ time, days_mask: ALL_DAYS }] : [] };
  };

  const create = async (withReminder: boolean): Promise<void> => {
    setSaving(true);
    setError('');
    const result = await saveHabit(formOf(withReminder));
    setSaving(false);
    if (result.ok) {
      location.route(`/habits/${encodeURIComponent(result.habit.code)}`);
      return;
    }
    if (result.kind === 'offline') setError(OFFLINE_MESSAGE);
    else if (result.kind === 'timeout') setError(TIMEOUT_MESSAGE);
    else if (result.kind === 'validation') setError(Object.values(result.errors ?? {})[0] ?? FAILED_MESSAGE);
    else setError(FAILED_MESSAGE);
  };

  const stepTitle = step === 1 ? 'المجال' : step === 2 ? 'خطوة صغيرة' : 'تذكير';
  const list = templatesOf(area);
  return (
    <div class="first-page">
      <div class="habits-head">
        <h1>العادة الأولى</h1>
      </div>
      <Card class="first-card">
        <p class="first-count">{`الخطوة ${step} من 3`}</p>
        <h2 class="card-title first-step-title" tabIndex={-1} ref={heading}>
          {stepTitle}
        </h2>
        {step === 1 && (
          <>
            <p class="first-note">جانب البداية، ويمكن تغييره لاحقاً.</p>
            <div class="first-options" role="radiogroup" aria-label="المجال">
              {AREAS.map((a) => (
                <label key={a.id} class="first-option">
                  <input type="radio" name="first-area" value={a.id} checked={area === a.id} onChange={() => setArea(a.id)} />
                  <span>{a.title}</span>
                </label>
              ))}
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <p class="first-note">خطوة تأخذ دقائق قليلة، فالبداية الصغيرة تبقى.</p>
            <div class="first-options" role="radiogroup" aria-label="خطوة صغيرة">
              {list.map((t) => (
                <label key={t.id} class="first-option">
                  <input type="radio" name="first-step" value={t.id} checked={choice === t.id} onChange={() => setChoice(t.id)} />
                  <span>{t.title_ar}</span>
                  <span class="first-option-note">{minutesWord(t)}</span>
                </label>
              ))}
              <label class="first-option">
                <input type="radio" name="first-step" value={FREE} checked={choice === FREE} onChange={() => setChoice(FREE)} />
                <span>صياغة حرة</span>
              </label>
            </div>
            {choice === FREE && (
              <div class="field">
                <label class="field-label" htmlFor={titleId}>
                  اسم العادة
                </label>
                <input
                  class="field-input"
                  id={titleId}
                  type="text"
                  maxLength={120}
                  value={title}
                  aria-invalid={error ? 'true' : undefined}
                  onInput={(event) => setTitle(event.currentTarget.value)}
                />
              </div>
            )}
          </>
        )}
        {step === 3 && (
          <>
            <p class="first-note">تذكير كل يوم في وقت محدد، أو بلا تذكير.</p>
            <div class="field">
              <label class="field-label" htmlFor={timeId}>
                وقت التذكير
              </label>
              <input class="field-input first-time" id={timeId} type="time" value={time} onInput={(event) => setTime(event.currentTarget.value)} />
            </div>
          </>
        )}
        {error && (
          <p class="field-error" role="alert">
            {error}
          </p>
        )}
        <div class="first-actions">
          {step === 1 && (
            <>
              <Button variant="primary" onClick={() => toStep2(area)}>
                التالي
              </Button>
              <Button onClick={() => toStep2(null)}>تخطّي</Button>
            </>
          )}
          {step === 2 && (
            <>
              <Button variant="primary" onClick={() => toStep3(false)}>
                التالي
              </Button>
              <Button onClick={() => toStep3(true)}>تخطّي</Button>
              <Button onClick={() => setStep(1)}>السابق</Button>
            </>
          )}
          {step === 3 && (
            <>
              <Button variant="primary" disabled={saving} onClick={() => void create(true)}>
                إنشاء العادة
              </Button>
              <Button disabled={saving} onClick={() => void create(false)}>
                تخطّي
              </Button>
              <Button disabled={saving} onClick={() => setStep(2)}>
                السابق
              </Button>
            </>
          )}
        </div>
      </Card>
      <p class="first-note">
        <a class="link-inline first-editor-link" href="/habits/new">
          المحرر الكامل
        </a>
      </p>
    </div>
  );
}
