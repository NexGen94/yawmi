// The words of «هذا الأسبوع»: one place, neutral, no address by gender. Dates are Gregorian (D-159)
// and every number goes through `fmt`, so the digits setting holds.

import { fmt } from '../lib/format';
import type { Day } from '../domain/types';
import { amount } from '../habits/amount';
import { periodsText } from '../habits/periods-text';
import { weekdayName, yearOf } from '../pages/calendar/words';
import type { CellState, HabitFigure } from './model';

export const TITLE = 'هذا الأسبوع';
export const NAV_LABEL = 'التنقل بين الأسابيع';
export const PREV = 'الأسبوع السابق';
export const NEXT = 'الأسبوع التالي';
export const BACK = 'هذا الأسبوع';
export const STRIP = 'أيام الأسبوع';
export const TODAY = 'اليوم';
export const HINT = 'يبدأ الأسبوع ويوم الراحة وفق إعداد التقويم.';
export const HINT_LINK = 'إعداد التقويم';
export const HINT_CLOSE = 'إخفاء التلميح';
export const SUMMARY = 'ملخص الأسبوع';

/** «الجمعة يوم راحة» for the rest days in force this week (a change inside the week names both days). */
export const restLine = (names: readonly string[]): string => `${names.join(' و')} يوم راحة`;

/** «العادات 74%» over the week's due habits, or nothing when none is due. */
export const habitsShare = (done: number, due: number): string | null =>
  due === 0 ? null : `العادات ${fmt.ltr(fmt.pct(done / due))}`;

export const TASKS = 'مهام الأسبوع';
export const TASKS_EMPTY = 'لا مهام لهذا الأسبوع بعد.';
export const DAY_EMPTY = 'لا مهام';
export const LATE = 'متأخرة';
export const ADD_LABEL = 'مهمة جديدة لهذا الأسبوع';
export const ADD_PLACEHOLDER = 'عنوان قصير';
export const ADD_DAY = 'يوم المهمة';
export const ADD = 'إضافة';
/** «تراجع» after a tick: puts the task back as it was. */
export const UNDO = 'تراجع';
/** «تراجع» after the task changed since the tick: nothing is set back. */
export const UNDO_STALE = 'لم يُتراجع عن شيء: تغيّرت حالة المهمة منذ ذلك.';
/** The «+» of a day in the strip: picks it as the day of the add. */
export const pickDay = (title: string): string => `إضافة مهمة: ${title}`;
export const WAITING = 'بانتظار الإرسال';

export const HABITS = 'العادات';
export const HABITS_TABLE = 'العادات في أيام الأسبوع';
export const HABITS_EMPTY = 'لا عادات مجدولة في هذا الأسبوع.';
export const HABIT_COLUMN = 'العادة';
export const FIGURE_COLUMN = 'المنجز من الهدف';
export const REST_DAY = 'يوم راحة';

export const GOALS = 'الأهداف';
export const GOALS_EMPTY = 'لا أهداف جارية.';
export const GOALS_LINK = 'إلى الأهداف';
export const NO_MILESTONE = 'لا محطة مستحقة هذا الأسبوع';
export const OTHER_MILESTONES = 'محطات أخرى';
export const MILESTONE_DONE = 'أُنجزت';
export const GOAL_LATE = 'تجاوز موعده';

/** What a cell of the habit grid stands for: a word, never colour alone. */
export const CELL_WORD: Readonly<Record<CellState, string>> = {
  done: 'منجزة',
  scheduled: 'مجدولة',
  unlogged: 'لم تُسجَّل',
  rest: 'يوم راحة',
  off: 'غير مجدولة',
};

/** «الثلاثاء 10 نوفمبر». */
export const dayTitle = (day: Day): string => `${weekdayName(day)} ${fmt.dayShort(day)}`;

/** «8 نوفمبر – 14 نوفمبر 2026», the year once when both ends share it. */
export function periodLabel(first: Day, last: Day): string {
  const a = yearOf(first) === yearOf(last) ? fmt.dayShort(first) : `${fmt.dayShort(first)} ${yearOf(first)}`;
  return `${a} – ${fmt.dayShort(last)} ${yearOf(last)}`;
}

/** «العادات 1 من 2», or «لا عادات» with none due. */
export const habitsLine = (done: number, due: number): string =>
  due === 0 ? 'لا عادات' : `العادات ${fmt.num(done)} من ${fmt.num(due)}`;

/** «المهام 0 من 1», or «لا مهام» with none due. */
export const tasksLine = (done: number, due: number): string =>
  due === 0 ? 'لا مهام' : `المهام ${fmt.num(done)} من ${fmt.num(due)}`;

export const added = (day: Day, title: string): string => `أُضيفت إلى ${dayTitle(day)}: ${title}`;
export const ticked = (done: boolean, title: string): string => (done ? `أُنجزت: ${title}` : `أُعيدت إلى المفتوحة: ${title}`);

/** A habit's figure for the week: «90 من 150 دقيقة · بقي 60 دقيقة», «3 من 6 أيام · بقي 3 أيام», and
 *  «تم الهدف» when nothing is left. A monthly habit's figure is its month's (`PERIOD_WORD`). */
export function figureText(f: HabitFigure): string {
  const unitOf = (n: number, position: 'plain' | 'after' = 'plain'): string =>
    f.unit === 'day' ? periodsText(n, 'day', position) : amount(n, f.unit, position);
  const head = `${fmt.num(f.done)} من ${unitOf(f.target, 'after')}`;
  const tail = f.remaining === 0 ? 'تم الهدف' : `بقي ${unitOf(f.remaining)}`;
  return `${head} · ${tail}${f.period === 'month' ? ' · هذا الشهر' : ''}`;
}
