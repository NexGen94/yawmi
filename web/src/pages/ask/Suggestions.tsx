import type { AskRange } from '../../ai/conversation';
import type { components } from '../../api/schema';
import { toOrdinal } from '../../domain/days';
import type { Day } from '../../domain/types';
import { useGoals } from '../../goals/data';
import { useHabitsToday } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { useToday } from '../../lib/use-today';
import { useTasks } from '../../tasks/useTasks';

type MilestoneFull = components['schemas']['MilestoneFull'];

/** How far ahead the answer reads milestones: the server's `MILESTONE_AHEAD_DAYS` (api/yawmi/ai/grounding.py). */
const MILESTONE_AHEAD_DAYS = 14;

/** The milestones the answer reads as late: open, and due before today (the server's own rule), the oldest first. */
export function lateMilestones(milestones: readonly MilestoneFull[], today: Day): MilestoneFull[] {
  return milestones
    .filter((m) => !m.done && m.due_date !== null && m.due_date < today)
    .sort((a, b) => (a.due_date as string).localeCompare(b.due_date as string) || a.page_id.localeCompare(b.page_id));
}

/** The nearest open milestone from today up to the window the answer reads ahead, or null. */
export function nearestMilestone(milestones: readonly MilestoneFull[], today: Day): MilestoneFull | null {
  const end = toOrdinal(today) + MILESTONE_AHEAD_DAYS;
  const ahead = milestones
    .filter((m) => !m.done && m.due_date !== null && m.due_date >= today && toOrdinal(m.due_date as Day) <= end)
    .sort((a, b) => (a.due_date as string).localeCompare(b.due_date as string) || a.page_id.localeCompare(b.page_id));
  return ahead[0] ?? null;
}

interface Suggestion {
  /** The fixed question sent: the line under it is drawn here and never sent. */
  question: string;
  /** Sent with this range rather than the chosen one (the week card is about the last seven days). */
  range?: AskRange;
  title: string;
  detail: string;
}

export interface SuggestionsProps {
  disabled: boolean;
  onAsk(question: string, range?: AskRange): void;
}

/** The suggestions of the empty assistant (V3-10A). Their lines read what the answer reads (the habits, the
 *  milestones and the goals; the answer never reads the task list), from the copy on this device when the network
 *  is gone. Two first steps instead for an account that has nothing yet: no task, no habit, no goal, each one known.
 *  Each sends a fixed question; what the line says stays on this device. */
export function Suggestions({ disabled, onAsk }: SuggestionsProps) {
  const today = useToday();
  const tasks = useTasks();
  const habits = useHabitsToday();
  const goals = useGoals();

  const g = goals.data;
  const nothing =
    tasks.state === 'ready' &&
    tasks.items.every((t) => t.archived) &&
    habits.loaded &&
    habits.allItems.length === 0 &&
    g !== undefined &&
    g.outcomes.length === 0 &&
    g.milestones.length === 0 &&
    g.cards.length === 0;

  let list: Suggestion[];
  if (nothing) {
    list = [
      { question: 'ما العادة الصغيرة المناسبة للبداية؟', title: 'اقتراح أول عادة صغيرة', detail: 'عادة واحدة تبدأ بها المتابعة' },
      { question: 'كيف يُرتَّب أول يوم في يومي؟', title: 'ترتيب أول يوم', detail: 'خطوات قليلة ووقت لكل منها' },
    ];
  } else {
    // A log ticked on this device and not sent yet is in the count, but the answer reads only what reached the server.
    const unsent = habits.allItems.some((i) => i.unsent === true) ? '، منها ما لم يُرسل بعد' : '';
    const late = g === undefined ? null : lateMilestones(g.milestones, today);
    const first = late?.[0];
    const near = g === undefined ? null : nearestMilestone(g.milestones, today);
    list = [
      {
        question: 'ما الترتيب المقترح لليوم؟',
        title: 'تخطيط اليوم',
        detail: habits.loaded && habits.due > 0 ? `عادات اليوم: ${fmt.num(habits.done)} من ${fmt.num(habits.due)} منجزة${unsent}` : 'ترتيب اليوم بحسب العادات والمحطات',
      },
      {
        question: 'ما المتأخر الآن؟',
        title: 'ما المتأخر الآن؟',
        detail:
          late === null
            ? 'المحطات التي فات موعدها'
            : first === undefined
              ? 'لا محطات متأخرة'
              : late.length === 1
                ? `المتأخر: ${fmt.count(1, 'milestone')} واحدة، ${first.title}`
                : `المتأخر: ${fmt.count(late.length, 'milestone')}، أولها ${first.title}`,
      },
      {
        question: 'كيف كان هذا الأسبوع؟',
        range: '7d',
        title: 'مراجعة هذا الأسبوع',
        detail: `العادات واليوميات والمزاج في آخر ${fmt.count(7, 'day')}`,
      },
      {
        question: 'أي هدف يحتاج انتباهاً؟',
        title: 'أي هدف يحتاج انتباهاً؟',
        detail: near ? `أقرب محطة: ${near.title}، ${fmt.dayShort(near.due_date as string)}` : 'الأهداف ومحطاتها القريبة',
      },
    ];
  }

  return (
    <ul class="ask-suggest" aria-label="مقترحات من بيانات اليوم">
      {list.map((s) => (
        <li key={s.question}>
          <button type="button" class="ask-suggest-item" disabled={disabled} onClick={() => onAsk(s.question, s.range)}>
            <span class="ask-suggest-title">{s.title}</span>
            <span class="ask-suggest-detail">{s.detail}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
