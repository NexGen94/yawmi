import { fmt } from '../../lib/format';
import { useToday } from '../../lib/use-today';
import { bucketTasks } from '../../tasks/buckets';
import { useTasks } from '../../tasks/useTasks';

/** A week in milliseconds: what «آخر 7 أيام» of done tasks counts. */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** A count of tasks in a line of its own: «مهمة واحدة», «مهمتان», «3 مهام», and «لا شيء» for none. */
const tasksN = (n: number): string => (n === 0 ? 'لا شيء' : n === 1 ? 'مهمة واحدة' : fmt.count(n, 'task'));

interface Suggestion {
  /** The fixed question sent with the range: the line under it is drawn here and never sent. */
  question: string;
  title: string;
  detail: string;
}

export interface SuggestionsProps {
  disabled: boolean;
  onAsk(question: string): void;
}

/** The suggestions of the empty assistant (V3-10A): four questions with a line read from the live tasks, or two first
 *  steps for an account with no task yet. Each sends a fixed question; what the line says stays on this device. */
export function Suggestions({ disabled, onAsk }: SuggestionsProps) {
  const today = useToday();
  const tasks = useTasks();
  const known = tasks.state === 'ready';
  const live = tasks.items.filter((t) => !t.archived);
  const b = bucketTasks(live, today);
  const now = Date.now();
  const doneWeek = b.done.filter((t) => t.done_at !== null && now - Date.parse(t.done_at) < WEEK_MS).length;

  let list: Suggestion[];
  if (known && live.length === 0) {
    list = [
      { question: 'ما العادة الصغيرة المناسبة للبداية؟', title: 'اقتراح أول عادة صغيرة', detail: 'عادة واحدة تبدأ بها المتابعة' },
      { question: 'كيف يُرتَّب أول يوم في يومي؟', title: 'ترتيب أول يوم', detail: 'مهام قليلة ووقت لكل منها' },
    ];
  } else {
    const late = b.overdue[0];
    list = [
      {
        question: 'ما الترتيب المقترح لمهام اليوم؟',
        title: 'تخطيط اليوم',
        detail: known ? `المفتوح اليوم: ${tasksN(b.today.length)}` : 'ترتيب مهام اليوم بحسب الوقت',
      },
      {
        question: 'ما المتأخر الآن؟',
        title: 'ما المتأخر الآن؟',
        detail: !known
          ? 'المهام والمحطات التي فات موعدها'
          : late
            ? b.overdue.length === 1
              ? `المتأخر: ${tasksN(1)}، ${late.title}`
              : `المتأخر: ${tasksN(b.overdue.length)}، أولها ${late.title}`
            : 'لا مهام متأخرة',
      },
      {
        question: 'كيف كان هذا الأسبوع؟',
        title: 'مراجعة هذا الأسبوع',
        detail: known ? `المنجز في آخر ${fmt.count(7, 'day')}: ${tasksN(doneWeek)}` : `ما أُنجز وما تأخر في آخر ${fmt.count(7, 'day')}`,
      },
      { question: 'أي هدف يحتاج انتباهاً؟', title: 'أي هدف يحتاج انتباهاً؟', detail: 'الأهداف ومحطاتها القريبة' },
    ];
  }

  return (
    <ul class="ask-suggest" aria-label="مقترحات من بيانات اليوم">
      {list.map((s) => (
        <li key={s.question}>
          <button type="button" class="ask-suggest-item" disabled={disabled} onClick={() => onAsk(s.question)}>
            <span class="ask-suggest-title">{s.title}</span>
            <span class="ask-suggest-detail">{s.detail}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
