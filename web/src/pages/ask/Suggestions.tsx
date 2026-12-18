import type { AskRange } from '../../ai/conversation';
import type { components } from '../../api/schema';
import { fromOrdinal, toOrdinal } from '../../domain/days';
import type { Day } from '../../domain/types';
import { cyclePosition } from '../../goals/cycle';
import { useGoals } from '../../goals/data';
import { useHabitsToday } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { useToday } from '../../lib/use-today';
import { useTasks } from '../../tasks/useTasks';

type MilestoneFull = components['schemas']['MilestoneFull'];
type GoalsOut = components['schemas']['GoalsOut'];

/** The server's selection of milestones for an answer (api/yawmi/ai/grounding.py, `_milestones`): how far ahead it
 *  reads, and how many it sends. */
const MILESTONE_AHEAD_DAYS = 14;
const MAX_MILESTONES = 12;
/** `RANGE_DAYS` of the server: the span of 7d and 30d ends today. */
const RANGE_DAYS = { '7d': 7, '30d': 30 } as const;

/** Python's order of strings (code points), not the locale's: the ties break the way the server breaks them. */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The first day of the span the answer reads for `range` (`span_for`): the current cycle's start for «الدورة كلها»,
 *  else 30 days when no cycle holds today. */
export function spanStart(range: AskRange, today: Day, goals: GoalsOut | undefined): Day {
  if (range === 'cycle') {
    const position = goals === undefined ? undefined : cyclePosition(goals, today);
    if (position !== undefined) return position.cycle.start_date;
  }
  return fromOrdinal(toOrdinal(today) - (RANGE_DAYS[range === 'cycle' ? '30d' : range] - 1));
}

/** The milestones the answer is sent, as the server picks them: open ones already late, and any due from the span's
 *  start to today + 14 (done ones too); of those the 12 nearest to today (ties: the earlier date, then the id), given
 *  in date order as the server sends them. */
export function answerMilestones(milestones: readonly MilestoneFull[], today: Day, first: Day): MilestoneFull[] {
  const now = toOrdinal(today);
  const last = now + MILESTONE_AHEAD_DAYS;
  const start = toOrdinal(first);
  return milestones
    .filter((m): m is MilestoneFull & { due_date: Day } => m.due_date !== null)
    .filter((m) => {
      const due = toOrdinal(m.due_date);
      return (!m.done && due < now) || (start <= due && due <= last);
    })
    .sort((a, b) => Math.abs(toOrdinal(a.due_date) - now) - Math.abs(toOrdinal(b.due_date) - now) || cmp(a.due_date, b.due_date) || cmp(a.page_id, b.page_id))
    .slice(0, MAX_MILESTONES)
    .sort((a, b) => cmp(a.due_date, b.due_date) || cmp(a.page_id, b.page_id));
}

/** The milestones the answer reads as late: open, and due before today (the server's own rule), the oldest first. */
export function lateMilestones(milestones: readonly MilestoneFull[], today: Day): MilestoneFull[] {
  return milestones
    .filter((m) => !m.done && m.due_date !== null && m.due_date < today)
    .sort((a, b) => cmp(a.due_date as string, b.due_date as string) || cmp(a.page_id, b.page_id));
}

/** The nearest open milestone from today up to the window the answer reads ahead, or null. */
export function nearestMilestone(milestones: readonly MilestoneFull[], today: Day): MilestoneFull | null {
  const end = toOrdinal(today) + MILESTONE_AHEAD_DAYS;
  const ahead = milestones
    .filter((m) => !m.done && m.due_date !== null && m.due_date >= today && toOrdinal(m.due_date as Day) <= end)
    .sort((a, b) => cmp(a.due_date as string, b.due_date as string) || cmp(a.page_id, b.page_id));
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
  /** The chosen range: the milestones the answer is sent depend on its span. */
  range: AskRange;
  onAsk(question: string, range?: AskRange): void;
}

/** The suggestions of the empty assistant (V3-10A). Their lines read what the answer reads (the habits, the
 *  milestones and the goals; the answer never reads the task list), from the copy on this device when the network
 *  is gone. Two first steps instead for an account that has nothing yet: no task, no habit, no goal, each one known.
 *  Each sends a fixed question; what the line says stays on this device. */
export function Suggestions({ disabled, range, onAsk }: SuggestionsProps) {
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
    // Only milestones the answer is sent are named or counted (review round 2): the server sends 12 at most.
    const sent = g === undefined ? null : answerMilestones(g.milestones, today, spanStart(range, today, g));
    const late = sent === null ? null : lateMilestones(sent, today);
    const lateAll = g === undefined ? 0 : lateMilestones(g.milestones, today).length;
    const lateAnywhere = lateAll > 0;
    // some late ones are not sent (review round 3): the ones sent are neither the count nor the first of all of them
    const lateOutside = late !== null && lateAll > late.length;
    const first = late?.[0];
    const near = sent === null ? null : nearestMilestone(sent, today);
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
              ? lateAnywhere
                ? 'المحطات التي فات موعدها'
                : 'لا محطات متأخرة'
              : lateOutside
                ? `من المتأخر: ${first.title}`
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
