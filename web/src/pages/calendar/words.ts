// The words of the calendar page. Neutral: what is there, in the words of the day («لم تُسجَّل», never
// «فائتة»), no blame, no urgency, no address. Every number goes through `fmt`, so the digits setting
// applies; dates are Gregorian alone (D-159), from `fmt`, nothing hand-written.

import { dayOfMonthOf, toOrdinal, weekdayOf } from '../../domain/days';
import type { Day } from '../../domain/types';
import { fmt, type Noun } from '../../lib/format';
import type { CalendarItem } from './data';
import { type DaySummary, type HabitState, habitState, type Mark } from './model';

export const TITLE = 'التقويم';
export const EMPTY_PERIOD = 'لا شيء في هذه الفترة. الأيام الفارغة طبيعية.';
export const EMPTY_DAY = 'لا شيء في هذا اليوم.';
/** The month cell's count of the items it does not name (V3-06 review, as the prototype). */
export const moreWord = (n: number): string => `+${fmt.num(n)} أخرى`;
/** The empty day's actions, and the first-run hint of the page (closed once, kept closed on the device). */
export const NEW_EVENT = 'موعد جديد';
export const NEW_TASK = 'مهمة جديدة';
export const HINT = 'اختيار يوم يعرض ما فيه في اللوحة، و«جديد» يضيف موعداً أو مهمة. ويمكن الضغط على موعد في الخانة لتعديله.';
export const HINT_CLOSE = 'إخفاء التلميح';
export const EMPTY_AGENDA_DAY = 'لا شيء';
export const NOTHING = 'لا شيء';
export const SAVED_COPY = 'نسخة محفوظة';
export const BUSY = 'جارٍ تحديث هذه الفترة';
/** The weekly rest day in force on a day (V3-06), said on its cell and in the day panel. */
export const REST_WORD = 'يوم راحة';
export const ALL_DAY = 'طوال اليوم';
export const REST_TODAY = 'يوم راحة لهذا اليوم';
export const REST_UNDONE = 'أُلغي يوم الراحة';
/** The day could not be read again before the rest (offline, or the server did not answer): nothing is
 *  queued, since the page's own reading may be old (V3-06 review round 2). */
export const REST_UNREAD = 'لم يُسجَّل يوم الراحة: تعذّر التأكد من سجلات اليوم الآن، فقد يكون الاتصال منقطعاً. يمكن المحاولة بعد عودته.';
/** «تراجع» could not take the rest back: it was sent, or another tab may be sending it (this tab cannot
 *  know which), so it is said as a maybe (V3-06 review round 2). */
export const REST_SENT = 'تعذّر التراجع: ربما أُرسل يوم الراحة بالفعل، فبقي كما هو. يمكن تسجيل العادة اليوم فيستبدله.';
/** Another tab was sending while «تراجع» was pressed: nothing was taken back, nor is it known to be sent;
 *  «تراجع» stays offered (V3-06 cleanup round). */
export const REST_BUSY = 'جارٍ الإرسال، فلم يُلغَ يوم الراحة بعد. يمكن المحاولة بعد لحظة.';
/** «تراجع» took the rest back from some habits and found the others' logs gone (sent). */
export const REST_PARTIAL = 'أُلغي يوم الراحة لبعض العادات، وربما أُرسل لغيرها فبقي. يمكن تسجيلها اليوم فيستبدله.';

export const WEEKDAYS: readonly string[] = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
export const WEEKDAYS_SHORT: readonly string[] = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];

export const VIEW_OPTIONS = [
  { value: 'week', label: 'أسبوع' },
  { value: 'month', label: 'شهر' },
  { value: 'agenda', label: 'أجندة' },
] as const;

/** The name of a mark, as the legend and the lists say it. */
export const MARK_WORD: Readonly<Record<Mark, string>> = {
  done: 'منجزة',
  scheduled: 'مجدولة',
  unlogged: 'لم تُسجَّل',
  rest: 'يوم راحة',
  appointment: 'موعد',
  task: 'مهمة',
  milestone: 'محطة',
  session: 'جلسة',
  journal: 'يومية',
};

/** The label of the steps (previous, next) of a view. */
export const STEP: Readonly<Record<'week' | 'month' | 'agenda', { prev: string; next: string }>> = {
  week: { prev: 'الأسبوع السابق', next: 'الأسبوع التالي' },
  month: { prev: 'الشهر السابق', next: 'الشهر التالي' },
  agenda: { prev: 'الأيام السابقة', next: 'الأيام التالية' },
};

export const SESSION_WORD: Readonly<Record<'focus' | 'breath' | 'meditation', string>> = {
  focus: 'التركيز',
  breath: 'التنفّس',
  meditation: 'التأمل',
};

export const weekdayName = (day: Day): string => WEEKDAYS[weekdayOf(toOrdinal(day))] ?? '';

/** The day of the month as a number in the current digits. */
export const dayNumber = (day: Day): string => fmt.num(dayOfMonthOf(toOrdinal(day)));

/** «نوفمبر»: the month of a day by name (from `fmt.dayShort`, so the name comes from Intl). */
export const monthName = (day: Day): string => fmt.dayShort(day).replace(/^\S+\s+/, '');

/** The year in the current digits, without a thousands separator. */
export const yearOf = (day: Day): string => fmt.num(Number(day.slice(0, 4)), { useGrouping: false });

// ---------- counted phrases ----------

/** «عادة منجزة», «عادتان منجزتان», «3 عادات منجزة»: the noun counted, then its adjective in the form that
 *  agrees (the dual has its own). */
function phrase(n: number, word: Noun, adjective: readonly [string, string]): string {
  return `${fmt.count(n, word)} ${n === 2 ? adjective[1] : adjective[0]}`;
}

const DONE: readonly [string, string] = ['منجزة', 'منجزتان'];
const SCHEDULED: readonly [string, string] = ['مجدولة', 'مجدولتان'];
const UNLOGGED: readonly [string, string] = ['لم تُسجَّل', 'لم تُسجَّلا'];
const RESTING: readonly [string, string] = ['في راحة', 'في راحة'];
const DUE: readonly [string, string] = ['مستحقة', 'مستحقتان'];
const LATE: readonly [string, string] = ['متأخرة', 'متأخرتان'];

/** «موعد واحد», «موعدان», «3 مواعيد», «11 موعداً». */
export function appointmentsWord(n: number): string {
  if (n === 1) return 'موعد واحد';
  if (n === 2) return 'موعدان';
  const count = fmt.num(n);
  return n % 100 >= 3 && n % 100 <= 10 ? `${count} مواعيد` : `${count} موعداً`;
}

/** The time of an appointment for its row: «9:00 – 10:00», «من 23:00» (it ends on a later day),
 *  «حتى 01:30» (it began on an earlier one), «طوال اليوم». */
export function appointmentTime(item: CalendarItem): string {
  if (item.start === null) return 'طوال اليوم';
  if (item.start === '00:00' && item.end !== null) return `حتى ${item.end}`;
  return item.end === null ? `من ${item.start}` : `${item.start} – ${item.end}`;
}

/** The one sentence of a day: what is there, counted, in a fixed order. «لا شيء في هذا اليوم» for a
 *  day with nothing. */
export function daySentence(s: DaySummary): string {
  const bits: string[] = [];
  if (s.habits.done > 0) bits.push(phrase(s.habits.done, 'habit', DONE));
  if (s.habits.scheduled > 0) bits.push(phrase(s.habits.scheduled, 'habit', SCHEDULED));
  if (s.habits.unlogged > 0) bits.push(phrase(s.habits.unlogged, 'habit', UNLOGGED));
  if (s.habits.rest > 0) bits.push(phrase(s.habits.rest, 'habit', RESTING));
  // the same word as the row of the task («متأخرة» before today, «مستحقة» from today on; see `statusWord`)
  if (s.tasks.open > 0) bits.push(phrase(s.tasks.open, 'task', s.tasks.late > 0 ? LATE : DUE));
  if (s.tasks.done > 0) bits.push(phrase(s.tasks.done, 'task', DONE));
  if (s.appointments > 0) bits.push(appointmentsWord(s.appointments));
  if (s.milestones > 0) bits.push(fmt.count(s.milestones, 'milestone'));
  if (s.sessions > 0) bits.push(fmt.count(s.sessions, 'session'));
  if (s.journal > 0) bits.push('يومية مكتوبة');
  return bits.length > 0 ? bits.join('، ') : 'لا شيء في هذا اليوم';
}

/** The habits of a day alone, for the agenda's one line (the other kinds are listed one by one). */
export function habitsSentence(s: DaySummary): string {
  return daySentence({ ...s, tasks: { open: 0, done: 0, late: 0 }, appointments: 0, milestones: 0, sessions: 0, journal: 0 });
}

/** How many items a day holds, for a cell's name: «بند واحد», «بندان», «3 بنود», or «لا شيء». */
export const countWord = (n: number): string => (n === 0 ? NOTHING : fmt.count(n, 'item'));

// ---------- one item ----------

const HABIT_STATE_WORD: Record<HabitState, string> = { done: 'منجزة', rest: 'يوم راحة', unlogged: 'لم تُسجَّل', scheduled: 'مجدولة' };

/** The status of an item in words (never by colour alone). */
export function statusWord(item: CalendarItem, today: Day): string {
  switch (item.kind) {
    case 'habit':
      return HABIT_STATE_WORD[habitState(item.status, item.day, today)];
    case 'task':
    case 'milestone':
      return item.status === 'done' ? 'منجزة' : item.day < today ? 'متأخرة' : 'مستحقة';
    case 'focus':
      return item.status === 'running' ? 'جارية' : 'تمّت';
    case 'breath':
    case 'meditation':
      return item.status === 'stopped' ? 'توقّفت' : 'تمّت';
    case 'journal':
      return 'مكتوبة';
    case 'appointment':
      return appointmentTime(item);
  }
}

/** The mark that stands for an item in a list. */
export function markOf(item: CalendarItem, today: Day): Mark {
  switch (item.kind) {
    case 'habit':
      return habitState(item.status, item.day, today);
    case 'task':
      return 'task';
    case 'milestone':
      return 'milestone';
    case 'journal':
      return 'journal';
    case 'appointment':
      return 'appointment';
    default:
      return 'session';
  }
}

/** The second line of a row: the status, and the minutes of a session. */
export function detailOf(item: CalendarItem, today: Day): string {
  const status = statusWord(item, today);
  return item.minutes !== null ? `${status} · ${fmt.count(item.minutes, 'minute')}` : status;
}

/** The page an item leads to, when it has one: its habit, its goal, the tasks, the sessions. */
export function hrefOf(item: CalendarItem): string | null {
  switch (item.kind) {
    case 'habit':
      return item.source_ref === null ? '/habits' : `/habits/${encodeURIComponent(item.source_ref)}`;
    case 'task':
      return '/tasks';
    case 'milestone':
      return item.goal_ref === null ? '/goals' : `/goals/${encodeURIComponent(item.goal_ref)}`;
    case 'focus':
      return '/focus';
    case 'breath':
    case 'meditation':
      return '/breath';
    case 'journal':
    case 'appointment':
      return null;
  }
}
